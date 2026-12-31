//! Opens the ports, accepts connections and moves the ports when the settings change.

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::os::windows::io::{AsRawSocket, FromRawSocket, OwnedSocket, RawSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use rustls::{ServerConfig, ServerConnection};
use windows::Win32::Networking::WinSock::{
    AF_INET, IN_ADDR, IN_ADDR_0, INVALID_SOCKET, SO_EXCLUSIVEADDRUSE, SOCK_STREAM, SOCKADDR, SOCKADDR_IN, SOCKET, SOL_SOCKET, bind,
    setsockopt, socket,
};

use crate::certificate::CertificateProvider;
use crate::config::AppConfig;
use crate::http::{Connection, ReadError, Response, Transport};
use crate::network::NetworkAccess;
use crate::power::{PowerController, PowerService};
use crate::security::{AuditLog, LoginThrottle, Sessions};
use crate::sensors::SensorHub;
use crate::{api, firewall, http, log};

const MINIMUM_PORT: u16 = 1024;
// Browsers refuse to open these, so choosing one would leave the page out of reach.
const BROWSER_BLOCKED_PORTS: [u16; 19] =
    [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080];
const MAXIMUM_CONNECTIONS: usize = 64;
// A browser opens about six. One device alone cannot leave the others out.
const MAXIMUM_CONNECTIONS_PER_DEVICE: usize = 24;
// Reserved, not used: Windows only assigns the part that is touched.
const CONNECTION_STACK_BYTES: usize = 512 * 1024;
// Leaves time to answer the request that asked for the change before closing its port.
const APPLY_DELAY: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EndpointError {
    InvalidPort,
    SamePort,
    PortInUse,
    CurrentProtocol,
    NotSaved,
}

struct Listener {
    port: u16,
    is_closing: Arc<AtomicBool>,
}

impl Listener {
    fn close(&self) {
        self.is_closing.store(true, Ordering::SeqCst);
        // Wakes the thread that waits for connections.
        let _ = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, self.port).into(), Duration::from_secs(1));
    }
}

#[derive(Default)]
struct Listeners {
    http: Option<Listener>,
    https: Option<Listener>,
}

pub struct Server {
    pub sessions: Sessions,
    pub throttle: LoginThrottle,
    pub audit: Arc<AuditLog>,
    pub access: NetworkAccess,
    pub certificates: Arc<CertificateProvider>,
    pub power: Arc<PowerService>,
    pub sensors: Arc<SensorHub>,
    directory: PathBuf,
    // Only the installed service is visible from the network.
    is_public: bool,
    config: Mutex<AppConfig>,
    listeners: Mutex<Listeners>,
    tls: Arc<ServerConfig>,
    connections: Mutex<HashMap<IpAddr, usize>>,
}

impl Server {
    pub fn start(
        config: AppConfig,
        directory: PathBuf,
        is_public: bool,
        controller: PowerController,
        sensors: Arc<SensorHub>,
    ) -> Result<Arc<Self>, Box<dyn std::error::Error + Send + Sync>> {
        let certificates = Arc::new(CertificateProvider::new(&directory)?);
        // Much smaller than the alternative, and there is nothing here worth recording to break in decades.
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let mut tls = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_cert_resolver(certificates.clone());
        tls.session_storage = rustls::server::ServerSessionMemoryCache::new(32);
        tls.alpn_protocols = vec![b"http/1.1".to_vec()];
        let server = Arc::new(Self {
            sessions: Sessions::new(&config.session_key)?,
            throttle: LoginThrottle::default(),
            audit: Arc::new(AuditLog::new(directory.clone())),
            access: NetworkAccess::new(&directory),
            certificates,
            power: PowerService::new(controller),
            sensors,
            directory,
            is_public,
            config: Mutex::new(config.clone()),
            listeners: Mutex::default(),
            tls: Arc::new(tls),
            connections: Mutex::default(),
        });
        server.update_firewall();
        let mut listeners = server.listeners.lock().unwrap();
        listeners.http = Some(server.listen(config.port, false)?);
        if config.https_enabled {
            // Without HTTPS the page still works, and from it the port can be changed.
            match server.listen(config.https_port, true) {
                Ok(listener) => listeners.https = Some(listener),
                Err(error) => log::error(&format!("Could not open the HTTPS port {}: {error}", config.https_port)),
            }
        }
        drop(listeners);
        Ok(server)
    }

    pub fn stop(&self) {
        let mut listeners = self.listeners.lock().unwrap();
        for listener in [listeners.http.take(), listeners.https.take()].into_iter().flatten() {
            listener.close();
        }
    }

    pub fn config(&self) -> MutexGuard<'_, AppConfig> {
        self.config.lock().unwrap()
    }

    #[cfg(test)]
    pub fn ports(&self) -> (Option<u16>, Option<u16>) {
        let listeners = self.listeners.lock().unwrap();
        (listeners.http.as_ref().map(|listener| listener.port), listeners.https.as_ref().map(|listener| listener.port))
    }

    fn address(&self) -> Ipv4Addr {
        if self.is_public { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST }
    }

    /// Brings the rule up to date with the networks and the ports.
    pub fn update_firewall(&self) {
        if self.is_public {
            // One change at a time, always with the latest values.
            static UPDATE: Mutex<()> = Mutex::new(());
            let _guard = UPDATE.lock().unwrap();
            let config = self.config().clone();
            firewall::update(&self.access.networks(), &config);
            #[cfg(not(feature = "portable"))]
            update_shortcut(config.port);
        }
    }

    fn listen(self: &Arc<Self>, port: u16, is_secure: bool) -> io::Result<Listener> {
        let socket = TcpListener::bind((self.address(), port))?;
        let port = socket.local_addr()?.port();
        let is_closing = Arc::new(AtomicBool::new(false));
        let (server, closing) = (self.clone(), is_closing.clone());
        thread::Builder::new().stack_size(64 * 1024).spawn(move || server.accept(&socket, is_secure, &closing))?;
        Ok(Listener { port, is_closing })
    }

    fn accept(self: Arc<Self>, listener: &TcpListener, is_secure: bool, is_closing: &Arc<AtomicBool>) {
        loop {
            let accepted = listener.accept();
            if is_closing.load(Ordering::SeqCst) {
                return;
            }
            let Ok((socket, peer)) = accepted else {
                // Running out of resources must not become a busy loop.
                thread::sleep(Duration::from_millis(100));
                continue;
            };
            // Refused before reading a single byte, TLS included.
            if !self.access.is_allowed(peer.ip()) {
                continue;
            }
            let Some(guard) = ConnectionGuard::open(&self, peer.ip()) else {
                continue;
            };
            let closing = is_closing.clone();
            let _ = thread::Builder::new().stack_size(CONNECTION_STACK_BYTES).spawn(move || {
                let _ = guard.server.serve(socket, peer.ip(), is_secure, &closing);
            });
        }
    }

    fn serve(self: &Arc<Self>, socket: TcpStream, peer: IpAddr, is_secure: bool, is_closing: &AtomicBool) -> io::Result<()> {
        let transport = if is_secure {
            let session = ServerConnection::new(self.tls.clone()).map_err(io::Error::other)?;
            Transport::Secure(Box::new(http::shake_hands(session, socket)?))
        } else {
            Transport::Plain(socket)
        };
        let mut connection = Connection::new(transport, peer)?;
        loop {
            let request = match connection.read_request() {
                Ok(request) => request,
                Err(ReadError::Closed) => return Ok(()),
                Err(ReadError::Rejected(status)) => {
                    connection.respond(None, Response::new(status), false)?;
                    return Ok(());
                }
            };
            // The network may have been removed after this connection was opened.
            if !self.access.is_allowed(peer) {
                return Ok(());
            }
            let Some(response) = api::handle(self, &request, &mut connection, is_closing)? else {
                return Ok(());
            };
            if !connection.respond(Some(&request), response, !is_closing.load(Ordering::SeqCst))? {
                return Ok(());
            }
        }
    }

    pub fn change_ports(self: &Arc<Self>, port: u16, https_port: u16, https_enabled: bool, is_request_secure: bool) -> Result<(), EndpointError> {
        let mut config = self.config();
        let is_usable = |port: u16| port >= MINIMUM_PORT && !BROWSER_BLOCKED_PORTS.contains(&port);
        if !is_usable(port) || !is_usable(https_port) {
            return Err(EndpointError::InvalidPort);
        }
        if port == https_port {
            return Err(EndpointError::SamePort);
        }
        // Turning off the protocol in use would cut this device off.
        if is_request_secure && !https_enabled {
            return Err(EndpointError::CurrentProtocol);
        }
        let opens_https = https_enabled && (https_port != config.https_port || !config.https_enabled);
        if (port != config.port && !is_free(self.address(), port)) || (opens_https && !is_free(self.address(), https_port)) {
            return Err(EndpointError::PortInUse);
        }

        let next = AppConfig { port, https_port, https_enabled, ..config.clone() };
        if next != *config {
            next.save(&self.directory).map_err(|error| {
                log::error(&format!("Could not save the ports: {error}"));
                EndpointError::NotSaved
            })?;
            *config = next;
            let server = self.clone();
            thread::spawn(move || {
                thread::sleep(APPLY_DELAY);
                server.apply_ports();
            });
        }
        Ok(())
    }

    fn apply_ports(self: &Arc<Self>) {
        // The firewall goes first, so the new port is reachable as soon as it opens.
        self.update_firewall();
        let mut listeners = self.listeners.lock().unwrap();
        let config = self.config().clone();
        self.move_listener(&mut listeners.http, Some(config.port), false);
        self.move_listener(&mut listeners.https, config.https_enabled.then_some(config.https_port), true);
        drop(listeners);
        self.sensors.wake();
    }

    fn move_listener(self: &Arc<Self>, current: &mut Option<Listener>, port: Option<u16>, is_secure: bool) {
        if current.as_ref().map(|listener| listener.port) == port {
            return;
        }
        let next = match port.map(|port| self.listen(port, is_secure)).transpose() {
            Ok(next) => next,
            Err(error) => {
                // Better reachable on the old port than nowhere.
                log::error(&format!("Could not open the port {}: {error}", port.unwrap_or_default()));
                return;
            }
        };
        if let Some(previous) = std::mem::replace(current, next) {
            previous.close();
        }
    }
}

/// Counts a connection while it lives.
struct ConnectionGuard {
    server: Arc<Server>,
    peer: IpAddr,
}

impl ConnectionGuard {
    fn open(server: &Arc<Server>, peer: IpAddr) -> Option<Self> {
        let mut connections = server.connections.lock().unwrap_or_else(PoisonError::into_inner);
        let own = connections.get(&peer).copied().unwrap_or(0);
        if own >= MAXIMUM_CONNECTIONS_PER_DEVICE || connections.values().sum::<usize>() >= MAXIMUM_CONNECTIONS {
            return None;
        }
        connections.insert(peer, own + 1);
        Some(Self { server: server.clone(), peer })
    }
}

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        let mut connections = self.server.connections.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(count) = connections.get_mut(&self.peer) {
            *count -= 1;
            if *count == 0 {
                connections.remove(&self.peer);
            }
        }
    }
}

/// The Start menu opens this file, so it has to follow the port.
#[cfg(not(feature = "portable"))]
fn update_shortcut(port: u16) {
    let content = format!("[InternetShortcut]\r\nURL=http://localhost:{port}/\r\n");
    let result = std::env::current_exe().and_then(|program| {
        let path = program.with_file_name("PCMonitor.url");
        // Only the installer creates it.
        if std::fs::read_to_string(&path).is_ok_and(|current| current != content) { std::fs::write(path, content) } else { Ok(()) }
    });
    if let Err(error) = result {
        log::error(&format!("Could not update the shortcut: {error}"));
    }
}

/// Also detects a port taken on another address of this PC, and the ranges that Windows reserves for Hyper-V and similar.
pub fn is_free(address: Ipv4Addr, port: u16) -> bool {
    // The standard library cannot ask for exclusive use. Its own socket makes sure that Windows sockets are started.
    let Ok(_started) = std::net::UdpSocket::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))) else {
        return false;
    };
    // SAFETY: the socket is owned right after its creation, and the address lives during the call.
    unsafe {
        let Ok(raw) = socket(AF_INET.0.into(), SOCK_STREAM, 0) else {
            return false;
        };
        if raw == INVALID_SOCKET {
            return false;
        }
        let owned = OwnedSocket::from_raw_socket(raw.0 as RawSocket);
        let handle = SOCKET(owned.as_raw_socket() as usize);
        let name = SOCKADDR_IN {
            sin_family: AF_INET,
            sin_port: port.to_be(),
            sin_addr: IN_ADDR { S_un: IN_ADDR_0 { S_addr: address.to_bits().to_be() } },
            ..Default::default()
        };
        setsockopt(handle, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, Some(&1i32.to_ne_bytes())) == 0
            && bind(handle, (&raw const name).cast::<SOCKADDR>(), size_of::<SOCKADDR_IN>() as i32) == 0
    }
}
