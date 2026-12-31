mod api;
mod assets;
mod certificate;
mod config;
mod firewall;
mod hardening;
mod http;
mod log;
mod network;
#[cfg(feature = "portable")]
mod portable;
mod power;
mod security;
mod sensors;
mod server;
#[cfg(not(feature = "portable"))]
mod service;
#[cfg(test)]
mod tests;

use std::error::Error;
use std::path::PathBuf;
use std::process::{Command, ExitCode};
use std::sync::{Arc, LazyLock};
use std::thread::JoinHandle;

use windows::Win32::System::WindowsProgramming::{GetComputerNameW, MAX_COMPUTERNAME_LENGTH};
use windows::core::PWSTR;

use config::AppConfig;
use network::NetworkAccess;
use sensors::{HubOptions, SensorHub, SensorProcess};
use server::Server;

const USAGE: &str = "\
PCMonitor [--data <directory>] [--simulate-power]   Start the server
PCMonitor --new-token [--data <directory>] [--port <number>] [--https-port <number>]   Create the access token and print it once
PCMonitor --set-networks <list> [--data <directory>]   Allowed networks, separated by commas
PCMonitor --list-sensors [file]   Print every detected sensor
PCMonitor --version";

type AnyError = Box<dyn Error + Send + Sync>;

pub fn machine_name() -> &'static str {
    static NAME: LazyLock<String> = LazyLock::new(|| {
        let mut buffer = [0u16; MAX_COMPUTERNAME_LENGTH as usize + 1];
        let mut length = buffer.len() as u32;
        // SAFETY: the buffer has the length given.
        match unsafe { GetComputerNameW(Some(PWSTR(buffer.as_mut_ptr())), &mut length) } {
            Ok(()) => String::from_utf16_lossy(&buffer[..length as usize]),
            Err(_) => "PC".into(),
        }
    });
    &NAME
}

fn has_flag(name: &str) -> bool {
    std::env::args().skip(1).any(|argument| argument == name)
}

fn read_option(name: &str) -> Option<String> {
    std::env::args().skip(1).skip_while(|argument| argument != name).nth(1)
}

fn data_directory() -> PathBuf {
    #[cfg(feature = "portable")]
    let default = portable::default_directory;
    #[cfg(not(feature = "portable"))]
    let default = config::default_directory;
    read_option("--data").map_or_else(default, PathBuf::from)
}

fn main() -> ExitCode {
    hardening::apply();
    let code = match run() {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            log::error(&error.to_string());
            ExitCode::FAILURE
        }
    };
    #[cfg(feature = "portable")]
    portable::wait_before_closing();
    code
}

fn run() -> Result<u8, AnyError> {
    if has_flag("--version") {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return Ok(0);
    }
    if has_flag("--help") {
        println!("{USAGE}");
        return Ok(0);
    }
    #[cfg(feature = "portable")]
    {
        if has_flag("--licenses") {
            portable::print_licenses();
            return Ok(0);
        }
        portable::prepare(&data_directory(), !has_flag("--data"))?;
    }
    if has_flag("--list-sensors") {
        let status = Command::new(sensors::process_path()?).arg("--list-sensors").args(read_option("--list-sensors")).status()?;
        return Ok(if status.success() { 0 } else { 1 });
    } else if has_flag("--new-token") {
        return create_token();
    } else if has_flag("--set-networks") {
        let list = read_option("--set-networks").unwrap_or_default();
        if let Err(error) = NetworkAccess::new(&data_directory()).replace(list.split(',').map(Some), None) {
            eprintln!("The networks were not saved: {error:?}");
            return Ok(2);
        }
    } else {
        #[cfg(feature = "portable")]
        portable::run(&data_directory())?;
        #[cfg(not(feature = "portable"))]
        serve()?;
    }
    Ok(0)
}

#[cfg(not(feature = "portable"))]
fn serve() -> Result<(), AnyError> {
    if !service::run()? {
        let _running = start(false)?;
        // Without a service it runs until its window is closed.
        loop {
            std::thread::park();
        }
    }
    Ok(())
}

fn create_token() -> Result<u8, AnyError> {
    let directory = data_directory();
    let previous = AppConfig::load(&directory)?;
    let (mut port, mut https_port) = (config::DEFAULT_PORT, config::DEFAULT_HTTPS_PORT);
    if let Some(previous) = &previous {
        (port, https_port) = (previous.port, previous.https_port);
    }
    for (option, value) in [("--port", &mut port), ("--https-port", &mut https_port)] {
        if let Some(text) = read_option(option) {
            let Ok(number) = text.parse() else {
                eprintln!("Invalid port");
                return Ok(2);
            };
            *value = number;
        }
    }

    let (mut config, token) = AppConfig::create(port, https_port);
    config.https_enabled = previous.is_none_or(|previous| previous.https_enabled);
    config.save(&directory)?;
    println!("{token}");
    Ok(0)
}

pub struct Running {
    server: Arc<Server>,
    sensors: Arc<SensorHub>,
    sensor_thread: JoinHandle<()>,
}

impl Running {
    pub fn stop(self) {
        self.server.stop();
        self.sensors.stop();
        let _ = self.sensor_thread.join();
    }
}

pub fn start(is_public: bool) -> Result<Running, AnyError> {
    let directory = data_directory();
    let config = AppConfig::load(&directory)?
        .ok_or_else(|| format!("There is no configuration in {}. Run PCMonitor --new-token first.", directory.display()))?;
    let controller: power::PowerController = if has_flag("--simulate-power") { Box::new(power::simulate) } else { Box::new(power::run) };
    let (sensors, sensor_thread) = SensorHub::start(Box::new(|| Ok(Box::new(SensorProcess::start()?))), HubOptions::default());
    let server = Server::start(config, directory, is_public, controller, sensors.clone())?;
    Ok(Running { server, sensors, sensor_thread })
}
