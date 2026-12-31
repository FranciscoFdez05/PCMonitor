//! Settings and secrets kept in ProgramData, readable only by administrators and the service.

use std::path::{Path, PathBuf};
use std::{fs, io};

use base64::prelude::*;
use serde::{Deserialize, Serialize};

use crate::security;

pub const DEFAULT_PORT: u16 = 47800;
pub const DEFAULT_HTTPS_PORT: u16 = 47443;
const FILE_NAME: &str = "config.json";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub port: u16,
    // Files written before HTTPS existed do not have these two.
    #[serde(default)]
    pub https_port: u16,
    pub token_hash: String,
    pub session_key: String,
    #[serde(default = "enabled")]
    pub https_enabled: bool,
}

fn enabled() -> bool {
    true
}

pub fn default_directory() -> PathBuf {
    PathBuf::from(std::env::var_os("ProgramData").unwrap_or_else(|| r"C:\ProgramData".into())).join("PCMonitor")
}

impl AppConfig {
    pub fn load(directory: &Path) -> io::Result<Option<Self>> {
        let text = match fs::read_to_string(directory.join(FILE_NAME)) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let mut config: Self = serde_json::from_str(text.trim_start_matches('\u{feff}'))?;
        if config.https_port == 0 {
            config.https_port = DEFAULT_HTTPS_PORT;
        }
        Ok(Some(config))
    }

    /// Creates a new token. The new session key also signs out every device.
    pub fn create(port: u16, https_port: u16) -> (Self, String) {
        let token = security::generate_token();
        let session_key = BASE64_STANDARD.encode(security::random_bytes::<32>());
        let token_hash = security::hash_token(&token);
        (Self { port, https_port, token_hash, session_key, https_enabled: true }, token)
    }

    pub fn save(&self, directory: &Path) -> io::Result<()> {
        write_file(directory, FILE_NAME, &serde_json::to_string_pretty(self)?)
    }
}

/// Written apart and then swapped: a power cut must not leave the PC without its settings.
pub fn write_file(directory: &Path, name: &str, content: &str) -> io::Result<()> {
    use io::Write;
    fs::create_dir_all(directory)?;
    let temporary_path = directory.join(format!("{name}.new"));
    let mut file = fs::File::create(&temporary_path)?;
    file.write_all(content.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(temporary_path, directory.join(name))
}
