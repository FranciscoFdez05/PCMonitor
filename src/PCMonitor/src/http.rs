//! The small part of HTTP/1.1 that the page needs, over plain TCP or TLS.

use std::borrow::Cow;
use std::io::{self, Read, Write};
use std::net::{IpAddr, TcpStream};
use std::time::{Duration, Instant};

use rustls::{ServerConnection, StreamOwned};

const MAXIMUM_HEAD_BYTES: usize = 16 * 1024;
const MAXIMUM_BODY_BYTES: usize = 4096;
const IDLE_TIMEOUT: Duration = Duration::from_secs(20);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);

pub enum Transport {
    Plain(TcpStream),
    Secure(Box<StreamOwned<ServerConnection, TcpStream>>),
}

impl Transport {
    fn socket(&self) -> &TcpStream {
        match self {
            Transport::Plain(socket) => socket,
            Transport::Secure(stream) => &stream.sock,
        }
    }

    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(socket) => socket.read(buffer),
            Transport::Secure(stream) => stream.read(buffer),
        }
    }

    fn write_all(&mut self, content: &[u8]) -> io::Result<()> {
        match self {
            Transport::Plain(socket) => socket.write_all(content),
            Transport::Secure(stream) => {
                stream.write_all(content)?;
                stream.flush()
            }
        }
    }
}

/// Agrees the encryption within a fixed time, however slowly the other side sends its part.
pub fn shake_hands(mut session: ServerConnection, mut socket: TcpStream) -> io::Result<StreamOwned<ServerConnection, TcpStream>> {
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    socket.set_write_timeout(Some(WRITE_TIMEOUT))?;
    while session.is_handshaking() {
        while session.wants_write() {
            session.write_tls(&mut socket)?;
        }
        if !session.is_handshaking() {
            break;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        socket.set_read_timeout(Some(remaining))?;
        if session.read_tls(&mut socket)? == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if let Err(error) = session.process_new_packets() {
            // Tells the other side why, if it still listens.
            let _ = session.write_tls(&mut socket);
            return Err(io::Error::other(error));
        }
    }
    Ok(StreamOwned::new(session, socket))
}

pub struct Request {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub peer: IpAddr,
    pub is_secure: bool,
    keeps_alive: bool,
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value.as_str())
    }

    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case("cookie"))
            .flat_map(|(_, value)| value.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .find_map(|(key, value)| (key == name).then_some(value))
    }

    pub fn is_post(&self) -> bool {
        self.method == "POST"
    }

    pub fn scheme(&self) -> &'static str {
        if self.is_secure { "https" } else { "http" }
    }
}

pub struct Response {
    pub status: u16,
    headers: Vec<(&'static str, Cow<'static, str>)>,
    body: Cow<'static, [u8]>,
}

impl Response {
    pub fn new(status: u16) -> Self {
        Self { status, headers: Vec::new(), body: Cow::Borrowed(&[]) }
    }

    pub fn json(status: u16, value: &serde_json::Value) -> Self {
        Self::new(status).body("application/json; charset=utf-8", value.to_string().into_bytes())
    }

    pub fn header(mut self, name: &'static str, value: impl Into<Cow<'static, str>>) -> Self {
        self.headers.push((name, value.into()));
        self
    }

    pub fn body(mut self, mime: &'static str, body: impl Into<Cow<'static, [u8]>>) -> Self {
        self.body = body.into();
        self.header("Content-Type", mime)
    }
}

/// Reasons to stop reading from a connection.
pub enum ReadError {
    Closed,
    /// The request is not acceptable: answer with this status and hang up.
    Rejected(u16),
}

impl From<io::Error> for ReadError {
    fn from(_: io::Error) -> Self {
        ReadError::Closed
    }
}

pub struct Connection {
    transport: Transport,
    peer: IpAddr,
    pending: Vec<u8>,
}

impl Connection {
    pub fn new(transport: Transport, peer: IpAddr) -> io::Result<Self> {
        let socket = transport.socket();
        socket.set_nodelay(true)?;
        socket.set_write_timeout(Some(WRITE_TIMEOUT))?;
        Ok(Self { transport, peer, pending: Vec::new() })
    }

    pub fn read_request(&mut self) -> Result<Request, ReadError> {
        self.transport.socket().set_read_timeout(Some(IDLE_TIMEOUT))?;
        if self.pending.is_empty() {
            self.fill()?;
        }

        self.transport.socket().set_read_timeout(Some(REQUEST_TIMEOUT))?;
        let deadline = Instant::now() + REQUEST_TIMEOUT;
        let head_end = loop {
            if let Some(position) = self.pending.windows(4).position(|window| window == b"\r\n\r\n") {
                break position;
            }
            if self.pending.len() > MAXIMUM_HEAD_BYTES {
                return Err(ReadError::Rejected(431));
            }
            self.fill_before(deadline)?;
        };

        let (mut request, length) = parse_head(&self.pending[..head_end], self.peer, matches!(self.transport, Transport::Secure(_)))
            .map_err(ReadError::Rejected)?;
        let body_start = head_end + 4;
        while self.pending.len() < body_start + length {
            self.fill_before(deadline)?;
        }

        request.body = self.pending[body_start..body_start + length].to_vec();
        self.pending.drain(..body_start + length);
        if self.pending.is_empty() {
            self.pending = Vec::new();
        }
        Ok(request)
    }

    fn fill_before(&mut self, deadline: Instant) -> Result<(), ReadError> {
        if Instant::now() > deadline {
            return Err(ReadError::Rejected(408));
        }
        self.fill()
    }

    fn fill(&mut self) -> Result<(), ReadError> {
        let mut chunk = [0; 2048];
        match self.transport.read(&mut chunk)? {
            0 => Err(ReadError::Closed),
            count => {
                self.pending.extend_from_slice(&chunk[..count]);
                Ok(())
            }
        }
    }

    /// Sends the answer and says whether the connection can take another request.
    pub fn respond(&mut self, request: Option<&Request>, response: Response, may_continue: bool) -> io::Result<bool> {
        let keeps_alive = may_continue && request.is_some_and(|request| request.keeps_alive);
        let mut content = self.start_head(&response);
        if !matches!(response.status, 204 | 304) {
            content.push_str(&format!("Content-Length: {}\r\n", response.body.len()));
        }
        content.push_str(if keeps_alive { "\r\n" } else { "Connection: close\r\n\r\n" });
        let has_body = request.is_none_or(|request| request.method != "HEAD");
        let mut content = content.into_bytes();
        if has_body && response.body.len() <= 8 * 1024 {
            content.extend_from_slice(&response.body);
            self.transport.write_all(&content)?;
        } else {
            self.transport.write_all(&content)?;
            if has_body {
                self.transport.write_all(&response.body)?;
            }
        }
        Ok(keeps_alive)
    }

    /// Starts an answer without a known end. It finishes when the connection closes.
    pub fn start_stream(&mut self, response: Response) -> io::Result<()> {
        let mut head = self.start_head(&response);
        head.push_str("Connection: close\r\n\r\n");
        self.transport.write_all(head.as_bytes())
    }

    pub fn send(&mut self, content: &[u8]) -> io::Result<()> {
        self.transport.write_all(content)
    }

    fn start_head(&self, response: &Response) -> String {
        let mut head = format!("HTTP/1.1 {} {}\r\n", response.status, reason(response.status));
        for (name, value) in &response.headers {
            head.push_str(name);
            head.push_str(": ");
            head.push_str(value);
            head.push_str("\r\n");
        }
        head
    }

    /// Looks, without waiting, for the other side having hung up during a stream.
    pub fn is_closed(&mut self) -> bool {
        if self.transport.socket().set_nonblocking(true).is_err() {
            return true;
        }
        let mut chunk = [0; 512];
        let is_closed = match self.transport.read(&mut chunk) {
            Ok(count) => count == 0,
            Err(error) => error.kind() != io::ErrorKind::WouldBlock,
        };
        is_closed || self.transport.socket().set_nonblocking(false).is_err()
    }
}

fn parse_head(head: &[u8], peer: IpAddr, is_secure: bool) -> Result<(Request, usize), u16> {
    let text = std::str::from_utf8(head).map_err(|_| 400u16)?;
    let mut lines = text.split("\r\n");
    let mut parts = lines.next().unwrap_or("").split(' ');
    let (Some(method), Some(target), Some(version), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
        return Err(400);
    };
    if !matches!(version, "HTTP/1.1" | "HTTP/1.0") || !target.starts_with('/') || method.is_empty() {
        return Err(400);
    }

    let mut headers: Vec<(String, String)> = Vec::new();
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(400u16)?;
        // A name with spaces is how one request is smuggled inside another.
        if name.is_empty() || name.contains(|character: char| character.is_whitespace() || character.is_control()) {
            return Err(400);
        }
        let value = value.trim();
        if value.contains(|character: char| character.is_control() && character != '\t') {
            return Err(400);
        }
        headers.push((name.to_owned(), value.to_owned()));
    }

    let count = |name: &str| headers.iter().filter(|(key, _)| key.eq_ignore_ascii_case(name)).count();
    if count("host") != 1 || count("content-length") > 1 {
        return Err(400);
    }
    if count("transfer-encoding") > 0 {
        return Err(411);
    }

    let path = target.split('?').next().unwrap_or(target).to_owned();
    let mut request =
        Request { method: method.to_owned(), path, headers, body: Vec::new(), peer, is_secure, keeps_alive: version == "HTTP/1.1" };
    if request.header("connection").is_some_and(|value| value.to_ascii_lowercase().contains("close")) {
        request.keeps_alive = false;
    }
    let length = match request.header("content-length") {
        None => 0,
        Some(value) if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()) => value.parse().unwrap_or(usize::MAX),
        Some(_) => return Err(400),
    };
    if length > MAXIMUM_BODY_BYTES {
        return Err(413);
    }
    Ok((request, length))
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        204 => "No Content",
        304 => "Not Modified",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Content Too Large",
        415 => "Unsupported Media Type",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        _ => "Internal Server Error",
    }
}
