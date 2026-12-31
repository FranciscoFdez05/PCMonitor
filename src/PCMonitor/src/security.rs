//! Access token, signed sessions, sign-in limits and the action log.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::prelude::*;
use ring::rand::{SecureRandom, SystemRandom};
use ring::{digest, hmac};

use crate::log;

const TOKEN_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
pub const SESSION_SECONDS: u64 = 90 * 24 * 60 * 60;
const MAXIMUM_FAILURES: u32 = 5;
const BLOCK_TIME: Duration = Duration::from_secs(60);
const MAXIMUM_LOG_BYTES: u64 = 1024 * 1024;

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    SystemRandom::new().fill(&mut bytes).expect("Windows has no random numbers");
    bytes
}

/// 120 random bits written as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX, without characters that look alike,
/// so the token can be typed on a phone.
pub fn generate_token() -> String {
    let mut token = String::new();
    for (index, byte) in random_bytes::<24>().into_iter().enumerate() {
        if index > 0 && index % 4 == 0 {
            token.push('-');
        }
        // 256 is a multiple of 32, so every symbol is equally likely.
        token.push(TOKEN_ALPHABET[usize::from(byte % 32)] as char);
    }
    token
}

/// The token is random and long, so a plain hash is enough: there is nothing to guess with a dictionary.
pub fn hash_token(token: &str) -> String {
    let normalized: String = token
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|character| match character.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect();
    BASE64_STANDARD.encode(digest::digest(&digest::SHA256, normalized.as_bytes()))
}

pub fn is_token_valid(token: &str, expected_hash: &str) -> bool {
    fixed_equals(&hash_token(token), expected_hash)
}

// Takes the same time wherever the first difference is.
fn fixed_equals(left: &str, right: &str) -> bool {
    left.len() == right.len()
        && std::hint::black_box(left.bytes().zip(right.bytes()).fold(0, |difference, (a, b)| difference | (a ^ b))) == 0
}

/// Signed session cookies. Nothing is stored on the server, so they survive a service restart
/// and stop working when a new token (and key) is generated.
pub struct Sessions {
    key: hmac::Key,
}

impl Sessions {
    pub fn new(session_key: &str) -> Result<Self, base64::DecodeError> {
        Ok(Self { key: hmac::Key::new(hmac::HMAC_SHA256, &BASE64_STANDARD.decode(session_key)?) })
    }

    // Browsers only keep a "Secure" cookie over HTTPS, so each protocol has its own.
    pub fn cookie_name(is_secure: bool) -> &'static str {
        if is_secure { "__Host-pcmonitor" } else { "pcmonitor" }
    }

    pub fn create(&self) -> String {
        self.create_until(unix_time() + SESSION_SECONDS)
    }

    fn create_until(&self, expires_at: u64) -> String {
        let payload = format!("{}.{expires_at}", BASE64_URL_SAFE_NO_PAD.encode(random_bytes::<16>()));
        let signature = self.sign("session", &payload);
        format!("{payload}.{signature}")
    }

    pub fn is_valid(&self, session: &str) -> bool {
        let Some((payload, signature)) = session.rsplit_once('.') else {
            return false;
        };
        fixed_equals(signature, &self.sign("session", payload))
            && payload
                .split_once('.')
                .and_then(|(_, expiry)| expiry.parse::<u64>().ok())
                .is_some_and(|expires_at| expires_at > unix_time())
    }

    pub fn csrf_token(&self, session: &str) -> String {
        self.sign("csrf", session)
    }

    pub fn is_csrf_token_valid(&self, session: &str, token: Option<&str>) -> bool {
        token.is_some_and(|token| fixed_equals(token, &self.csrf_token(session)))
    }

    fn sign(&self, purpose: &str, payload: &str) -> String {
        BASE64_URL_SAFE_NO_PAD.encode(hmac::sign(&self.key, format!("{purpose}:{payload}").as_bytes()))
    }
}

fn unix_time() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs())
}

/// Blocks sign-in from one address for a while after several wrong tokens.
#[derive(Default)]
pub struct LoginThrottle {
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
}

impl LoginThrottle {
    pub fn is_blocked(&self, address: IpAddr) -> bool {
        let failures = self.failures.lock().unwrap();
        failures.get(&address).is_some_and(|(count, expires_at)| *count >= MAXIMUM_FAILURES && Instant::now() < *expires_at)
    }

    pub fn add_failure(&self, address: IpAddr) {
        let mut failures = self.failures.lock().unwrap();
        let now = Instant::now();
        failures.retain(|_, (_, expires_at)| *expires_at > now);
        let entry = failures.entry(address).or_insert((0, now));
        *entry = (entry.0 + 1, now + BLOCK_TIME);
    }

    pub fn reset(&self, address: IpAddr) {
        self.failures.lock().unwrap().remove(&address);
    }
}

/// Plain text record of sign-ins and power actions.
pub struct AuditLog {
    directory: PathBuf,
    lock: Mutex<()>,
}

impl AuditLog {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory, lock: Mutex::new(()) }
    }

    pub fn write(&self, action: &str, result: &str, source: &str) {
        let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
        let (hours, minutes, _) = now.offset().as_hms();
        let sign = if now.offset().is_negative() { '-' } else { '+' };
        let line = format!(
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02} {sign}{:02}:{:02}\t{action}\t{result}\tfrom={source}\r\n",
            now.year(),
            u8::from(now.month()),
            now.day(),
            now.hour(),
            now.minute(),
            now.second(),
            hours.abs(),
            minutes.abs()
        );
        log::info(line.trim_end());
        if let Err(error) = self.append(&line) {
            log::error(&format!("Could not write the action log: {error}"));
        }
    }

    fn append(&self, line: &str) -> std::io::Result<()> {
        let _guard = self.lock.lock().unwrap();
        fs::create_dir_all(&self.directory)?;
        let path = self.directory.join("actions.log");
        if fs::metadata(&path).is_ok_and(|file| file.len() > MAXIMUM_LOG_BYTES) {
            fs::rename(&path, self.directory.join("actions.log.old"))?;
        }
        fs::OpenOptions::new().create(true).append(true).open(path)?.write_all(line.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_can_be_typed_by_hand() {
        let token = generate_token();
        assert_eq!(29, token.len());
        let hash = hash_token(&token);
        assert!(is_token_valid(&format!(" {} ", token.to_lowercase().replace('-', " ")), &hash));
        assert!(!is_token_valid("wrong", &hash));
        assert_eq!(hash_token("0110"), hash_token("oIl0"));
    }

    // Values taken from the first version, written in .NET: an update must not sign anybody out.
    #[test]
    fn hashes_are_compatible() {
        assert_eq!("msIZfZJYJXsa6EY+QhTkzQpXi8FRfyQVkouRvkKD/Eg=", hash_token("ABCD-EFGH"));
    }

    #[test]
    fn sessions_expire_and_cannot_be_forged() {
        let sessions = Sessions::new(&BASE64_STANDARD.encode([7; 32])).unwrap();
        let session = sessions.create();
        assert!(sessions.is_valid(&session));
        assert!(!sessions.is_valid(&sessions.create_until(unix_time() - 1)));
        assert!(!sessions.is_valid(&format!("{session}x")));
        assert!(!sessions.is_valid("a.9999999999.b"));
        assert!(!sessions.is_valid(""));
        let other = Sessions::new(&BASE64_STANDARD.encode([8; 32])).unwrap();
        assert!(!other.is_valid(&session));
        assert!(sessions.is_csrf_token_valid(&session, Some(&sessions.csrf_token(&session))));
        assert!(!sessions.is_csrf_token_valid(&session, None));
    }
}
