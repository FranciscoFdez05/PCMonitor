//! Decides the answer to each request.

use std::io;
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::json;

use crate::http::{Connection, Request, Response};
use crate::network::detect_local_networks;
use crate::power::PowerAction;
use crate::security::{SESSION_SECONDS, Sessions, is_token_valid};
use crate::server::Server;
use crate::{assets, machine_name};

const CONTENT_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; \
    manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// How often an idle stream checks that the page is still there.
const STREAM_CHECK: Duration = Duration::from_secs(2);

#[derive(Deserialize)]
struct LoginRequest {
    token: Option<String>,
}

#[derive(Deserialize)]
struct NetworksRequest {
    networks: Option<Vec<Option<String>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionRequest {
    port: i64,
    https_port: i64,
    https_enabled: bool,
}

/// Returns nothing when the answer was a stream, which has already ended.
pub fn handle(server: &Arc<Server>, request: &Request, connection: &mut Connection, is_closing: &AtomicBool) -> io::Result<Option<Response>> {
    let response = if !is_allowed_host(request) || (request.is_post() && !is_same_origin(request)) {
        Response::new(403)
    } else if request.path.starts_with("/api/") {
        let answer = match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/api/connection") => {
                let config = server.config();
                Response::json(200, &json!({ "httpsPort": config.https_enabled.then_some(config.https_port) }))
            }
            ("POST", "/api/login") => log_in(server, request),
            ("GET", "/api/stream") => match authorize(server, request) {
                Ok(_) => {
                    let head = secure(Response::new(200).header("Content-Type", "text/event-stream").header("Cache-Control", "no-store"));
                    stream(server, request, connection, is_closing, head)?;
                    return Ok(None);
                }
                Err(rejection) => rejection,
            },
            _ => handle_private(server, request),
        };
        answer.header("Cache-Control", "no-store")
    } else if !matches!(request.method.as_str(), "GET" | "HEAD") {
        Response::new(405)
    } else if request.path == "/certificate" {
        Response::new(200)
            .body("application/x-x509-ca-cert", server.certificates.authority_bytes().to_vec())
            .header("Content-Disposition", "attachment; filename=PCMonitor.cer")
    } else {
        assets::serve(request).unwrap_or_else(|| Response::new(404))
    };
    Ok(Some(secure(response)))
}

fn secure(response: Response) -> Response {
    response
        .header("Content-Security-Policy", CONTENT_POLICY)
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .header("Cross-Origin-Resource-Policy", "same-origin")
}

type Handler = fn(&Arc<Server>, &Request, &str) -> Response;

fn handle_private(server: &Arc<Server>, request: &Request) -> Response {
    let handler: Handler = match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/api/session") => |server, _, session| session_answer(server, session),
        ("POST", "/api/logout") => |_, request, _| Response::new(204).header("Set-Cookie", cookie(request, "", 0)),
        ("POST", "/api/power/sleep") => |server, request, _| run_power(server, request, PowerAction::Sleep),
        ("POST", "/api/power/shutdown") => |server, request, _| run_power(server, request, PowerAction::ShutDown),
        ("POST", "/api/power/signout") => |server, request, _| run_power(server, request, PowerAction::SignOut),
        ("GET", "/api/settings") => |server, request, _| settings_answer(server, request),
        ("POST", "/api/settings/networks") => |server, request, _| save_networks(server, request),
        ("POST", "/api/settings/connection") => |server, request, _| save_connection(server, request),
        _ => return Response::new(404),
    };
    match authorize(server, request) {
        Ok(session) => handler(server, request, session),
        Err(rejection) => rejection,
    }
}

// A foreign domain name pointing here means DNS rebinding. Plain addresses cannot be used for that.
fn is_allowed_host(request: &Request) -> bool {
    let host = request.header("host").unwrap_or("");
    let name = match host.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|byte| byte.is_ascii_digit()) => name,
        _ => host,
    };
    let machine = machine_name();
    name.eq_ignore_ascii_case("localhost")
        || name.eq_ignore_ascii_case(machine)
        || name.eq_ignore_ascii_case(&format!("{machine}.local"))
        || name.parse::<Ipv4Addr>().is_ok()
}

fn is_same_origin(request: &Request) -> bool {
    let expected = format!("{}://{}", request.scheme(), request.header("host").unwrap_or(""));
    request.header("origin").is_some_and(|origin| origin.eq_ignore_ascii_case(&expected))
}

fn authorize<'a>(server: &Server, request: &'a Request) -> Result<&'a str, Response> {
    let session = request
        .cookie(Sessions::cookie_name(request.is_secure))
        .filter(|session| server.sessions.is_valid(session))
        .ok_or_else(|| Response::new(401))?;
    if request.is_post() && !server.sessions.is_csrf_token_valid(session, request.header("x-csrf-token")) {
        audit(server, request, &request.path, "rejected: csrf");
        return Err(Response::new(403));
    }
    Ok(session)
}

fn audit(server: &Server, request: &Request, action: &str, result: &str) {
    server.audit.write(action, result, &format!("{} {}", request.peer, request.scheme()));
}

fn read_json<T: DeserializeOwned>(request: &Request) -> Result<T, Response> {
    let mime = request.header("content-type").and_then(|value| value.split(';').next()).unwrap_or("").trim();
    if !mime.eq_ignore_ascii_case("application/json") {
        return Err(Response::new(415));
    }
    serde_json::from_slice(&request.body).map_err(|_| Response::new(400))
}

fn cookie(request: &Request, value: &str, seconds: u64) -> String {
    let name = Sessions::cookie_name(request.is_secure);
    let secure = if request.is_secure { "; secure" } else { "" };
    format!("{name}={value}; max-age={seconds}; path=/{secure}; samesite=strict; httponly")
}

fn log_in(server: &Server, request: &Request) -> Response {
    let login: LoginRequest = match read_json(request) {
        Ok(login) => login,
        Err(rejection) => return rejection,
    };
    if server.throttle.is_blocked(request.peer) {
        return Response::new(429);
    }
    let is_valid = login.token.is_some_and(|token| is_token_valid(&token, &server.config().token_hash));
    if !is_valid {
        server.throttle.add_failure(request.peer);
        audit(server, request, "Login", "rejected: wrong token");
        return Response::new(401);
    }

    server.throttle.reset(request.peer);
    let session = server.sessions.create();
    audit(server, request, "Login", "accepted");
    session_answer(server, &session).header("Set-Cookie", cookie(request, &session, SESSION_SECONDS))
}

fn session_answer(server: &Server, session: &str) -> Response {
    Response::json(200, &json!({ "csrfToken": server.sessions.csrf_token(session) }))
}

fn run_power(server: &Server, request: &Request, action: PowerAction) -> Response {
    let is_accepted = server.power.try_schedule(action, &server.audit);
    audit(server, request, &format!("{action:?}"), if is_accepted { "requested" } else { "rejected: busy" });
    Response::new(if is_accepted { 202 } else { 409 })
}

fn settings_answer(server: &Server, request: &Request) -> Response {
    let config = server.config().clone();
    let networks = server.access.networks();
    let local_networks = detect_local_networks();
    let available: Vec<_> = local_networks
        .iter()
        .filter(|network| !networks.contains(&network.range))
        .map(|network| json!({ "name": network.name, "network": network.range.to_string() }))
        .collect();
    // Addresses that a phone in an allowed network can really reach.
    let addresses: Vec<_> =
        local_networks.iter().filter(|network| network.has_gateway).map(|network| network.address.to_string()).collect();
    Response::json(
        200,
        &json!({
            "networks": networks.iter().map(ToString::to_string).collect::<Vec<_>>(),
            "available": available,
            "addresses": addresses,
            "port": config.port,
            "httpsPort": config.https_port,
            "httpsEnabled": config.https_enabled,
            "clientAddress": request.peer.to_string(),
        }),
    )
}

fn save_networks(server: &Arc<Server>, request: &Request) -> Response {
    let body: NetworksRequest = match read_json(request) {
        Ok(body) => body,
        Err(rejection) => return rejection,
    };
    let values = body.networks.unwrap_or_else(|| vec![None]);
    match server.access.replace(values.iter().map(Option::as_deref), Some(request.peer)) {
        Ok(()) => {
            server.update_firewall();
            let names: Vec<_> = server.access.networks().iter().map(ToString::to_string).collect();
            audit(server, request, "Networks", &format!("saved: {}", names.join(" ")));
            settings_answer(server, request)
        }
        Err(error) => reject_change(server, request, "Networks", &format!("{error:?}")),
    }
}

fn save_connection(server: &Arc<Server>, request: &Request) -> Response {
    let body: ConnectionRequest = match read_json(request) {
        Ok(body) => body,
        Err(rejection) => return rejection,
    };
    // Zero is refused as a port, like any number that does not fit.
    let port = body.port.try_into().unwrap_or(0);
    let https_port = body.https_port.try_into().unwrap_or(0);
    match server.change_ports(port, https_port, body.https_enabled, request.is_secure) {
        Ok(()) => {
            let https = if body.https_enabled { https_port.to_string() } else { "off".into() };
            audit(server, request, "Connection", &format!("saved: http={port} https={https}"));
            settings_answer(server, request)
        }
        Err(error) => reject_change(server, request, "Connection", &format!("{error:?}")),
    }
}

fn reject_change(server: &Server, request: &Request, action: &str, error: &str) -> Response {
    audit(server, request, action, &format!("rejected: {error}"));
    Response::json(400, &json!({ "error": error }))
}

fn stream(server: &Server, request: &Request, connection: &mut Connection, is_closing: &AtomicBool, head: Response) -> io::Result<()> {
    connection.start_stream(head)?;
    let mut subscription = server.sensors.subscribe();
    while let Some(events) = subscription.next(STREAM_CHECK) {
        // The network may have been removed from the settings while this page was open.
        if is_closing.load(Ordering::SeqCst) || !server.access.is_allowed(request.peer) || connection.is_closed() {
            break;
        }
        for event in events {
            connection.send(&event)?;
        }
    }
    Ok(())
}
