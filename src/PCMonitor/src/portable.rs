//! The single-file edition: it carries the sensor reader inside, and can be seen from the network
//! only while its window is open.

use std::io::{self, Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::{fs, iter, thread};

use flate2::read::GzDecoder;
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, HLOCAL, LocalFree};
use windows::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, GetNamedSecurityInfoW, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    DACL_SECURITY_INFORMATION, IsWellKnownSid, OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SECURITY_ATTRIBUTES, SetFileSecurityW, WinBuiltinAdministratorsSid, WinLocalSystemSid,
};
use windows::Win32::Storage::FileSystem::{CreateDirectoryW, FILE_ATTRIBUTE_REPARSE_POINT};
use windows::Win32::System::Console::{GetConsoleProcessList, SetConsoleCtrlHandler};
use windows::core::{BOOL, PCWSTR, w};

use crate::config::{self, AppConfig};
use crate::{AnyError, firewall, network, server};

static SENSORS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/sensors.gz"));
const SENSORS_HASH: &str = env!("PCMONITOR_SENSORS_HASH");
const NOTICES: &str = concat!(
    include_str!("../../../LICENSE"),
    "\n",
    include_str!("../../../THIRD-PARTY-NOTICES.md"),
    "\n",
    include_str!("../../../installer/THIRD-PARTY-LICENSES.txt")
);
const PORT_ATTEMPTS: u16 = 100;

/// Apart from the folder of the installed service, so both can live in the same PC.
pub fn default_directory() -> PathBuf {
    config::default_directory().with_file_name("PCMonitorPortable")
}

pub fn print_licenses() {
    println!("{NOTICES}");
}

/// Leaves the folder and the sensor reader ready. The default folder is closed to other users,
/// because it holds a program that runs as administrator and the key of the certificate.
pub fn prepare(directory: &Path, is_default: bool) -> Result<(), AnyError> {
    if is_default {
        protect(directory).map_err(|error| format!("No se ha podido preparar la carpeta {}: {error}", directory.display()))?;
    } else {
        fs::create_dir_all(directory)?;
    }
    extract_sensors(directory).map_err(|error| format!("No se ha podido preparar el lector de sensores: {error}").into())
}

fn extract_sensors(directory: &Path) -> io::Result<()> {
    let path = directory.join("PCMonitor.Sensors.exe");
    if fs::read(&path).is_ok_and(|content| hash(&content) == SENSORS_HASH) {
        return Ok(());
    }
    let mut content = Vec::new();
    GzDecoder::new(SENSORS).read_to_end(&mut content)?;
    fs::write(path, content)
}

fn hash(content: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, content).as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

fn protect(directory: &Path) -> Result<(), AnyError> {
    let name: Vec<u16> = directory.as_os_str().encode_wide().chain(iter::once(0)).collect();
    let name = PCWSTR(name.as_ptr());
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: every pointer lives during its call, and what Windows assigns is released once.
    unsafe {
        // Owned by the administrators, with access only for them and for the system.
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            w!("O:BAD:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)"),
            SDDL_REVISION_1,
            &mut descriptor,
            None,
        )?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };
        let result = match CreateDirectoryW(name, Some(&attributes)) {
            Err(error) if error.code() == ERROR_ALREADY_EXISTS.to_hresult() => check_owner(directory, name).and_then(|()| {
                SetFileSecurityW(name, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, descriptor).ok().map_err(Into::into)
            }),
            result => result.map_err(Into::into),
        };
        LocalFree(Some(HLOCAL(descriptor.0)));
        result
    }
}

/// Any user can create folders in ProgramData. One prepared by somebody else is not trusted.
unsafe fn check_owner(directory: &Path, name: PCWSTR) -> Result<(), AnyError> {
    let attributes = fs::symlink_metadata(directory)?.file_attributes();
    let mut owner = PSID::default();
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: the owner points inside the descriptor, which is released after using it.
    let is_trusted = unsafe {
        GetNamedSecurityInfoW(name, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, Some(&mut owner), None, None, None, &mut descriptor).ok()?;
        let is_trusted = IsWellKnownSid(owner, WinBuiltinAdministratorsSid).as_bool() || IsWellKnownSid(owner, WinLocalSystemSid).as_bool();
        LocalFree(Some(HLOCAL(descriptor.0)));
        is_trusted
    };
    if !is_trusted || attributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err("ya existe y no pertenece a los administradores. Revísala y bórrala".into());
    }
    Ok(())
}

pub fn run(directory: &Path) -> Result<(), AnyError> {
    println!("PCMonitor {}\n", env!("CARGO_PKG_VERSION"));
    let mut token = None;
    if AppConfig::load(directory)?.is_none() {
        let (config, new_token) = AppConfig::create(find_port(config::DEFAULT_PORT)?, find_port(config::DEFAULT_HTTPS_PORT)?);
        config.save(directory)?;
        token = Some(new_token);
    }

    let running = crate::start(true).map_err(|error| format!("PCMonitor no se ha podido iniciar. ¿Está ya abierto? {error}"))?;
    // SAFETY: the handler is a function that lives as long as the program.
    unsafe { SetConsoleCtrlHandler(Some(on_close), true)? };

    match token {
        Some(token) => println!("Token de acceso (solo se muestra esta vez):\n    {token}\n"),
        None => println!("Entra con tu token. Si lo has perdido, crea otro abriendo este programa con --new-token.\n"),
    }
    let config = running.server.config().clone();
    println!("En este PC:\n    http://localhost:{}/\n\nDesde el iPhone, en las redes permitidas:", config.port);
    for network in network::detect_local_networks().iter().filter(|network| network.has_gateway) {
        println!("    http://{}:{}/", network.address, config.port);
        if config.https_enabled {
            println!("    https://{}:{}/  (necesita el certificado en el iPhone)", network.address, config.https_port);
        }
    }
    println!("\nPCMonitor funciona mientras esta ventana esté abierta. Ciérrala para salir.");
    loop {
        thread::park();
    }
}

fn find_port(first: u16) -> Result<u16, AnyError> {
    (first..first + PORT_ATTEMPTS)
        .find(|port| server::is_free(std::net::Ipv4Addr::UNSPECIFIED, *port))
        .ok_or_else(|| "No hay ningún puerto libre".into())
}

unsafe extern "system" fn on_close(_: u32) -> BOOL {
    firewall::remove();
    // Windows ends the process next. The sensor reader exits on its own when its input closes.
    false.into()
}

/// Opened with a double click, the window would close before the text can be read.
pub fn wait_before_closing() {
    // SAFETY: the buffer has the length that is given.
    if unsafe { GetConsoleProcessList(&mut [0; 2]) } == 1 {
        print!("\nPulsa Intro para cerrar.");
        let _ = io::stdout().flush();
        let _ = io::stdin().read_line(&mut String::new());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::TestDirectory;

    #[test]
    fn extracts_the_reader_and_repairs_a_changed_one() {
        let directory = TestDirectory::new();
        let path = directory.path.join("PCMonitor.Sensors.exe");
        for _ in 0..2 {
            extract_sensors(&directory.path).unwrap();
            assert_eq!(hash(&fs::read(&path).unwrap()), SENSORS_HASH);
            fs::write(&path, "changed").unwrap();
        }
    }
}
