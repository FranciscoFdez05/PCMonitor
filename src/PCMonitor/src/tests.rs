//! The real server on free ports of this PC, with fake sensors and power.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use std::{env, fs, io};

use rustls::pki_types::{CertificateDer, ServerName};
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};
use serde_json::{Value, json};

use crate::config::AppConfig;
use crate::power::PowerAction;
use crate::security::is_token_valid;
use crate::sensors::{HubOptions, Reading, SensorError, SensorHub, SensorSource};
use crate::server::{EndpointError, Server};

pub struct TestDirectory {
    pub path: PathBuf,
}

impl TestDirectory {
    pub fn new() -> Self {
        let name = format!("pcmonitor-tests-{:x}", u64::from_le_bytes(crate::security::random_bytes()));
        let path = env::temp_dir().join(name);
        fs::create_dir(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[derive(Default)]
struct SensorProbe {
    starts: AtomicUsize,
    closes: AtomicUsize,
    reads: AtomicUsize,
    next_error: Mutex<Option<SensorError>>,
}

struct FakeSensors {
    probe: Arc<SensorProbe>,
    has_sent_layout: bool,
}

impl SensorSource for FakeSensors {
    fn read(&mut self, with_history: bool) -> Result<Reading, SensorError> {
        if let Some(error) = self.probe.next_error.lock().unwrap().take() {
            return Err(error);
        }
        self.probe.reads.fetch_add(1, Ordering::SeqCst);
        let layout = (!self.has_sent_layout).then(|| b"{\"components\":[]}".to_vec());
        self.has_sent_layout = true;
        Ok(Reading { history: with_history.then(|| b"{}".to_vec()), layout, tick: b"{\"status\":\"ok\"}".to_vec() })
    }
}

impl Drop for FakeSensors {
    fn drop(&mut self) {
        self.probe.closes.fetch_add(1, Ordering::SeqCst);
    }
}

struct TestServer {
    server: Arc<Server>,
    sensors: Arc<SensorHub>,
    sensor_thread: Option<JoinHandle<()>>,
    probe: Arc<SensorProbe>,
    actions: Arc<Mutex<Vec<PowerAction>>>,
    token: String,
    directory: TestDirectory,
}

struct Answer {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Answer {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

struct Session {
    cookie: String,
    csrf: String,
}

impl TestServer {
    fn start() -> Self {
        let directory = TestDirectory::new();
        let (config, token) = AppConfig::create(0, 0);
        let probe = Arc::new(SensorProbe::default());
        let source_probe = probe.clone();
        let (sensors, sensor_thread) = SensorHub::start(
            Box::new(move || {
                source_probe.starts.fetch_add(1, Ordering::SeqCst);
                Ok(Box::new(FakeSensors { probe: source_probe.clone(), has_sent_layout: false }))
            }),
            HubOptions { interval: Duration::from_millis(50), linger: Duration::from_millis(300) },
        );
        let actions = Arc::new(Mutex::new(Vec::new()));
        let performed = actions.clone();
        let controller = Box::new(move |action| {
            performed.lock().unwrap().push(action);
            Ok(())
        });
        let server = Server::start(config, directory.path.clone(), false, controller, sensors.clone()).unwrap();
        Self { server, sensors, sensor_thread: Some(sensor_thread), probe, actions, token, directory }
    }

    fn port(&self) -> u16 {
        self.server.ports().0.unwrap()
    }

    /// Origin and content type included, as a browser would do.
    fn post(&self, path: &str, session: Option<&Session>, body: Value) -> Answer {
        post(self.port(), path, session, &body)
    }

    fn get(&self, path: &str, headers: &[(&str, &str)]) -> Answer {
        send(self.port(), "GET", path, headers, b"")
    }

    fn open_session(&self) -> Session {
        let answer = self.post("/api/login", None, json!({ "token": self.token }));
        assert_eq!(200, answer.status);
        let cookie = answer.header("set-cookie").unwrap().split(';').next().unwrap().to_owned();
        Session { cookie, csrf: answer.json()["csrfToken"].as_str().unwrap().to_owned() }
    }

    fn open_stream(&self, session: &Session) -> BufReader<TcpStream> {
        let mut stream = connect(self.port());
        write!(stream, "GET /api/stream HTTP/1.1\r\nHost: localhost\r\nCookie: {}\r\n\r\n", session.cookie).unwrap();
        BufReader::new(stream)
    }

    fn audit_text(&self) -> String {
        fs::read_to_string(self.directory.path.join("actions.log")).unwrap_or_default()
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        self.server.stop();
        self.sensors.stop();
        let _ = self.sensor_thread.take().unwrap().join();
    }
}

fn connect(port: u16) -> TcpStream {
    let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    stream
}

fn post(port: u16, path: &str, session: Option<&Session>, body: &Value) -> Answer {
    let origin = format!("http://127.0.0.1:{port}");
    let mut headers = vec![("Origin", origin.as_str()), ("Content-Type", "application/json")];
    if let Some(session) = session {
        headers.extend([("Cookie", session.cookie.as_str()), ("X-CSRF-Token", session.csrf.as_str())]);
    }
    send(port, "POST", path, &headers, body.to_string().as_bytes())
}

fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Answer {
    exchange(&mut connect(port), port, method, path, headers, body)
}

fn exchange(stream: &mut (impl Read + Write), port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Answer {
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nContent-Length: {}\r\n", body.len());
    if !headers.iter().any(|(name, _)| *name == "Host") {
        request.push_str(&format!("Host: 127.0.0.1:{port}\r\n"));
    }
    for (name, value) in headers {
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    request.push_str("\r\n");
    stream.write_all(&[request.as_bytes(), body].concat()).unwrap();
    let mut content = Vec::new();
    // Cut off at the end over TLS: the length below tells whether something is missing.
    let _ = stream.read_to_end(&mut content);
    parse_answer(&content)
}

fn parse_answer(content: &[u8]) -> Answer {
    let end = content.windows(4).position(|window| window == b"\r\n\r\n").expect("no answer");
    let head = std::str::from_utf8(&content[..end]).unwrap();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers = lines.map(|line| line.split_once(": ").unwrap()).map(|(name, value)| (name.into(), value.into())).collect();
    let answer = Answer { status, headers, body: content[end + 4..].to_vec() };
    if let Some(length) = answer.header("content-length") {
        assert_eq!(length.parse::<usize>().unwrap(), answer.body.len());
    }
    answer
}

fn wait_until(condition: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while !condition() {
        assert!(Instant::now() < deadline, "it did not happen in time");
        thread::sleep(Duration::from_millis(20));
    }
}

fn read_events(lines: &mut impl BufRead, count: usize) -> Vec<String> {
    let mut events = Vec::new();
    while events.len() < count {
        let mut line = String::new();
        assert_ne!(0, lines.read_line(&mut line).unwrap(), "the stream ended");
        if let Some(name) = line.strip_prefix("event: ") {
            events.push(name.trim_end().to_owned());
        }
    }
    events
}

fn find_free_port() -> u16 {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port()
}

fn is_open(port: u16) -> bool {
    TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(300)).is_ok()
}

#[test]
fn requires_session() {
    let server = TestServer::start();
    let forged = Session { cookie: "pcmonitor=a.9999999999.b".into(), csrf: "x".into() };
    for path in ["/api/session", "/api/stream", "/api/settings"] {
        assert_eq!(401, server.get(path, &[("Cookie", &forged.cookie)]).status, "{path}");
    }
    for path in [
        "/api/settings/networks",
        "/api/settings/connection",
        "/api/logout",
        "/api/power/sleep",
        "/api/power/shutdown",
        "/api/power/signout",
    ] {
        let body = json!({ "networks": ["10.0.0.0/8"], "port": 50000, "httpsPort": 50001, "httpsEnabled": true });
        assert_eq!(401, server.post(path, Some(&forged), body).status, "{path}");
    }
    assert_eq!(0, server.probe.starts.load(Ordering::SeqCst));
}

#[test]
fn logs_in_with_the_token_typed_by_hand() {
    let server = TestServer::start();
    let typed = format!(" {} ", server.token.to_lowercase().replace('-', " "));
    let answer = server.post("/api/login", None, json!({ "token": typed }));
    assert_eq!(200, answer.status);
    let cookie = answer.header("set-cookie").unwrap();
    assert!(cookie.contains("httponly") && cookie.contains("samesite=strict") && !cookie.contains("secure"));
    assert!(server.audit_text().contains("Login\taccepted\tfrom=127.0.0.1 http"));
}

#[test]
fn blocks_repeated_wrong_tokens() {
    let server = TestServer::start();
    for _ in 0..5 {
        assert_eq!(401, server.post("/api/login", None, json!({ "token": "wrong" })).status);
    }
    assert_eq!(429, server.post("/api/login", None, json!({ "token": server.token })).status);
    assert!(!server.audit_text().contains(&server.token));
}

#[test]
fn runs_each_power_action_once_and_logs_it() {
    for (path, action) in [
        ("/api/power/sleep", PowerAction::Sleep),
        ("/api/power/shutdown", PowerAction::ShutDown),
        ("/api/power/signout", PowerAction::SignOut),
    ] {
        let server = TestServer::start();
        let session = server.open_session();
        assert_eq!(202, server.post(path, Some(&session), json!({})).status);
        assert_eq!(409, server.post(path, Some(&session), json!({})).status);
        wait_until(|| server.audit_text().contains("done"));
        assert_eq!(vec![action], *server.actions.lock().unwrap());
        assert!(server.audit_text().contains(&format!("{action:?}\trequested")));
    }
}

#[test]
fn rejects_forged_power_requests() {
    let server = TestServer::start();
    let session = server.open_session();
    let origin = format!("http://127.0.0.1:{}", server.port());
    let path = "/api/power/shutdown";
    for (origin, csrf) in
        [(Some(origin.as_str()), None), (Some(&origin), Some("wrong")), (Some("https://evil.example"), Some(&session.csrf)), (Some("null"), Some(&session.csrf)), (None, Some(&session.csrf))]
    {
        let mut headers = vec![("Cookie", session.cookie.as_str())];
        headers.extend(origin.map(|origin| ("Origin", origin)));
        headers.extend(csrf.map(|csrf| ("X-CSRF-Token", csrf)));
        assert_eq!(403, send(server.port(), "POST", path, &headers, b"").status);
    }
    assert_eq!(404, server.get(path, &[("Cookie", &session.cookie)]).status);
    thread::sleep(Duration::from_millis(1200));
    assert!(server.actions.lock().unwrap().is_empty());
}

#[test]
fn checks_host_name() {
    let server = TestServer::start();
    for (host, expected) in [
        ("evil.example", 403),
        ("192.168.1.1.evil.example", 403),
        ("[::1]:47800", 403),
        ("192.168.1.20:47800", 200),
        ("localhost", 200),
        (crate::machine_name(), 200),
    ] {
        assert_eq!(expected, server.get("/", &[("Host", host)]).status, "{host}");
    }
}

#[test]
fn streams_and_closes_the_sensors_without_pages() {
    let server = TestServer::start();
    let session = server.open_session();
    thread::sleep(Duration::from_millis(200));
    assert_eq!(0, server.probe.starts.load(Ordering::SeqCst));

    let mut first = server.open_stream(&session);
    assert_eq!(vec!["history", "layout", "tick", "tick"], read_events(&mut first, 4));
    // A second page shares the readings and gets its own history and layout.
    let mut second = server.open_stream(&session);
    assert_eq!(vec!["history", "layout", "tick"], read_events(&mut second, 3));
    assert_eq!(1, server.probe.starts.load(Ordering::SeqCst));
    drop((first, second));

    wait_until(|| server.sensors.client_count() == 0);
    wait_until(|| server.probe.closes.load(Ordering::SeqCst) == 1);
    let reads = server.probe.reads.load(Ordering::SeqCst);
    thread::sleep(Duration::from_millis(300));
    assert_eq!(reads, server.probe.reads.load(Ordering::SeqCst));

    // It starts again for the next page.
    assert_eq!(vec!["history", "layout", "tick"], read_events(&mut server.open_stream(&session), 3));
}

#[test]
fn restarts_lost_sensors_without_disturbing_the_page() {
    let server = TestServer::start();
    let session = server.open_session();
    let mut stream = server.open_stream(&session);
    read_events(&mut stream, 3);
    *server.probe.next_error.lock().unwrap() = Some(SensorError::Reading("device lost".into()));
    wait_until(|| server.probe.next_error.lock().unwrap().is_none());
    assert_eq!(1, server.probe.starts.load(Ordering::SeqCst));
    *server.probe.next_error.lock().unwrap() = Some(SensorError::Lost("crashed".into()));
    wait_until(|| server.probe.starts.load(Ordering::SeqCst) == 2);
    // The layout is the same, so the page is not built again.
    let reads = server.probe.reads.load(Ordering::SeqCst);
    wait_until(|| server.probe.reads.load(Ordering::SeqCst) > reads + 2);
    assert!(read_events(&mut stream, 4).iter().all(|event| event == "tick"));
}

#[test]
fn saves_networks_only_with_csrf_token() {
    let server = TestServer::start();
    let session = server.open_session();
    let path = "/api/settings/networks";
    let forged = Session { cookie: session.cookie.clone(), csrf: String::new() };
    assert_eq!(403, server.post(path, Some(&forged), json!({ "networks": ["10.0.0.0/8"] })).status);
    for (networks, error) in [(json!(["8.8.8.0/24"]), "NotPrivate"), (json!([null]), "Invalid"), (json!(null), "Invalid")] {
        let rejected = server.post(path, Some(&session), json!({ "networks": networks }));
        assert_eq!((400, error), (rejected.status, rejected.json()["error"].as_str().unwrap()));
    }
    let saved = server.post(path, Some(&session), json!({ "networks": ["172.16.1.0/24"] }));
    assert_eq!((200, json!(["172.16.1.0/24"])), (saved.status, saved.json()["networks"].clone()));
    assert!(server.audit_text().contains("saved: 172.16.1.0/24"));
}

#[test]
fn moves_ports_and_toggles_https_without_restarting() {
    let server = TestServer::start();
    let session = server.open_session();
    let (old_port, port, https_port) = (server.port(), find_free_port(), find_free_port());
    let change = |from: u16, https_enabled: bool| {
        let body = json!({ "port": port, "httpsPort": https_port, "httpsEnabled": https_enabled });
        post(from, "/api/settings/connection", Some(&session), &body).status
    };

    // An open page must not hold the old port.
    let mut stream = server.open_stream(&session);
    read_events(&mut stream, 3);
    let started_at = Instant::now();
    assert_eq!(200, change(old_port, true));
    wait_until(|| is_open(port));
    assert!(started_at.elapsed() < Duration::from_millis(2500));
    wait_until(|| is_open(https_port) && !is_open(old_port));
    io::copy(&mut stream, &mut io::sink()).unwrap();

    // The session is still valid on the new port.
    assert_eq!(200, change(port, false));
    wait_until(|| !is_open(https_port));
    assert_eq!(Value::Null, send(port, "GET", "/api/connection", &[], b"").json()["httpsPort"]);
    assert_eq!(200, change(port, true));
    wait_until(|| is_open(https_port));

    let saved = AppConfig::load(&server.directory.path).unwrap().unwrap();
    assert_eq!((port, https_port, true), (saved.port, saved.https_port, saved.https_enabled));
    assert!(is_token_valid(&server.token, &saved.token_hash));
}

#[test]
fn rejects_ports_that_would_lock_the_user_out() {
    let server = TestServer::start();
    let busy = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let busy_port = busy.local_addr().unwrap().port();
    let (port, https_port) = (find_free_port(), find_free_port());
    for (port, https_port, https_enabled, is_secure, expected) in [
        (80, https_port, true, false, EndpointError::InvalidPort),
        (6000, https_port, true, false, EndpointError::InvalidPort),
        (port, port, true, false, EndpointError::SamePort),
        (busy_port, https_port, true, false, EndpointError::PortInUse),
        (port, busy_port, true, false, EndpointError::PortInUse),
        (port, https_port, false, true, EndpointError::CurrentProtocol),
    ] {
        assert_eq!(Err(expected), server.server.change_ports(port, https_port, https_enabled, is_secure));
    }
    let session = server.open_session();
    let body = json!({ "port": port, "httpsPort": 70000, "httpsEnabled": true });
    assert_eq!("InvalidPort", server.post("/api/settings/connection", Some(&session), body).json()["error"]);
    assert!(AppConfig::load(&server.directory.path).unwrap().is_none());
}

#[test]
fn serves_https_trusted_through_the_downloaded_certificate() {
    let server = TestServer::start();
    let port = server.server.ports().1.unwrap();
    let mut roots = RootCertStore::empty();
    roots.add(CertificateDer::from(server.get("/certificate", &[]).body)).unwrap();
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let connect_as = |name: &str| {
        let session = ClientConnection::new(Arc::new(config.clone()), ServerName::try_from(name.to_owned()).unwrap()).unwrap();
        StreamOwned::new(session, connect(port))
    };

    let origin = format!("https://127.0.0.1:{port}");
    let body = json!({ "token": server.token }).to_string();
    let headers = [("Origin", origin.as_str()), ("Content-Type", "application/json")];
    let answer = exchange(&mut connect_as("127.0.0.1"), port, "POST", "/api/login", &headers, body.as_bytes());
    assert_eq!(200, answer.status);
    let cookie = answer.header("set-cookie").unwrap();
    assert!(cookie.starts_with("__Host-pcmonitor=") && cookie.contains("; secure"));

    // A large file crosses many TLS records.
    let library = exchange(&mut connect_as("localhost"), port, "GET", "/vendor/three-r188/three.core.js", &[], b"");
    assert!(library.body.len() > 1_000_000);
    assert!(connect_as("evil.example").write_all(b"x").is_err());
}

#[test]
fn serves_compressed_files_and_remembers_them() {
    let server = TestServer::start();
    for (accepted, encoding) in [("gzip, deflate, br", Some("br")), ("gzip, deflate", Some("gzip")), ("br;q=0", None), ("", None)] {
        let answer = server.get("/", &[("Accept-Encoding", accepted)]);
        assert_eq!((200, encoding), (answer.status, answer.header("content-encoding")));
        let tag = answer.header("etag").unwrap().to_owned();
        let repeated = server.get("/", &[("Accept-Encoding", accepted), ("If-None-Match", &tag)]);
        assert_eq!((304, 0), (repeated.status, repeated.body.len()));
    }
    let library = server.get("/vendor/three-r188/three.module.js", &[]);
    assert!(library.header("cache-control").unwrap().contains("immutable"));
    assert!(library.header("content-security-policy").is_some());
    assert_eq!(404, server.get("/../Cargo.toml", &[]).status);
    assert_eq!(404, server.get("/api/other", &[]).status);
}

#[test]
fn rejects_malformed_requests() {
    let server = TestServer::start();
    let raw = |content: &[u8]| {
        let mut stream = connect(server.port());
        stream.write_all(content).unwrap();
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer);
        parse_answer(&answer).status
    };
    assert_eq!(400, raw(b"GET /\r\n\r\n"));
    assert_eq!(400, raw(b"GET / HTTP/1.1\r\n\r\n"));
    assert_eq!(400, raw(b"GET / HTTP/1.1\r\nHost: localhost\r\nHost: evil\r\n\r\n"));
    assert_eq!(400, raw(b"GET / HTTP/1.1\r\nHost: localhost\r\nBad : x\r\n\r\n"));
    assert_eq!(411, raw(b"POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n"));
    assert_eq!(413, raw(b"POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 5000\r\n\r\n"));
    assert_eq!(400, raw(b"POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: -1\r\n\r\n"));
}

#[test]
fn keeps_the_connection_between_requests() {
    let server = TestServer::start();
    let mut stream = connect(server.port());
    stream.write_all(b"GET /api/connection HTTP/1.1\r\nHost: localhost\r\n\r\nGET /icons/logo.svg HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").unwrap();
    let mut content = String::new();
    stream.read_to_string(&mut content).unwrap();
    assert_eq!(2, content.matches("HTTP/1.1 200 OK").count());
}

#[test]
fn one_device_cannot_take_every_connection() {
    let server = TestServer::start();
    let mut open: Vec<_> = (0..24).map(|_| connect(server.port())).collect();
    let is_refused = || {
        let mut stream = connect(server.port());
        let _ = stream.write_all(b"GET /icons/logo.svg HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer);
        answer.is_empty()
    };
    assert!(is_refused());
    open.truncate(20);
    wait_until(|| !is_refused());
}

#[test]
fn a_slow_handshake_is_cut_off() {
    let server = TestServer::start();
    let mut stream = connect(server.server.ports().1.unwrap());
    stream.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
    let started_at = Instant::now();
    // The start of a long TLS message that never ends, one byte at a time.
    let mut bytes = [0x16, 3, 1, 0x40, 0, 1, 0, 0x3f, 0xfc].into_iter().chain(std::iter::repeat(3));
    loop {
        if stream.write_all(&[bytes.next().unwrap()]).is_err() {
            break;
        }
        match stream.read(&mut [0; 16]) {
            Ok(0) => break,
            Err(error) if !matches!(error.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => break,
            _ => assert!(started_at.elapsed() < Duration::from_secs(14), "still open"),
        }
    }
    assert!(started_at.elapsed() > Duration::from_secs(8));
}
