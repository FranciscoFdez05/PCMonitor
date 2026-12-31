//! Keeps one inbound Windows Firewall rule limited to the allowed networks.
//! It uses the firewall COM interface, so no command is started.

use windows::Win32::Foundation::VARIANT_TRUE;
use windows::Win32::NetworkManagement::WindowsFirewall::{
    INetFwPolicy2, INetFwRule, NET_FW_ACTION_ALLOW, NET_FW_IP_PROTOCOL_TCP, NET_FW_RULE_DIR_IN, NetFwPolicy2, NetFwRule,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize};
use windows::core::BSTR;

use crate::config::AppConfig;
use crate::log;
use crate::network::NetworkRange;

const RULE_NAME: &str = if cfg!(feature = "portable") { "PCMonitor Portable" } else { "PCMonitor" };
const ALL_PROFILES: i32 = i32::MAX;

pub fn update(networks: &[NetworkRange], config: &AppConfig) {
    run(|| unsafe { replace_rule(networks, config) });
}

#[cfg(feature = "portable")]
pub fn remove() {
    run(|| unsafe {
        let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
        policy.Rules()?.Remove(&BSTR::from(RULE_NAME))
    });
}

fn run(action: impl FnOnce() -> windows::core::Result<()> + Send) {
    // A thread of its own, so Windows unloads everything COM needed when it ends.
    std::thread::scope(|scope| {
        let result = scope
            .spawn(|| unsafe {
                CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(|error| error.to_string())?;
                // The error can hold a COM object, so only its text may outlive COM.
                let result = action().map_err(|error| error.to_string());
                CoUninitialize();
                result
            })
            .join();
        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => log::error(&format!("Could not update the firewall rule: {error}")),
            Err(_) => log::error("Could not update the firewall rule"),
        }
    });
}

unsafe fn replace_rule(networks: &[NetworkRange], config: &AppConfig) -> windows::core::Result<()> {
    unsafe {
        let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
        let rules = policy.Rules()?;
        rules.Remove(&BSTR::from(RULE_NAME))?;
        // An empty address list would mean "any address", so without networks there is no rule.
        if networks.is_empty() {
            return Ok(());
        }

        let program = std::env::current_exe().map_err(|_| windows::core::Error::from_thread())?;
        let ports =
            if config.https_enabled { format!("{},{}", config.port, config.https_port) } else { config.port.to_string() };
        let addresses: Vec<String> = networks.iter().map(ToString::to_string).collect();
        let rule: INetFwRule = CoCreateInstance(&NetFwRule, None, CLSCTX_INPROC_SERVER)?;
        rule.SetName(&BSTR::from(RULE_NAME))?;
        rule.SetDescription(&BSTR::from("Permite ver PCMonitor desde las redes elegidas en sus ajustes."))?;
        rule.SetApplicationName(&BSTR::from(program.to_string_lossy().as_ref()))?;
        rule.SetProtocol(NET_FW_IP_PROTOCOL_TCP.0)?;
        rule.SetLocalPorts(&BSTR::from(ports))?;
        rule.SetRemoteAddresses(&BSTR::from(addresses.join(",")))?;
        rule.SetDirection(NET_FW_RULE_DIR_IN)?;
        rule.SetAction(NET_FW_ACTION_ALLOW)?;
        rule.SetProfiles(ALL_PROFILES)?;
        rule.SetEnabled(VARIANT_TRUE)?;
        rules.Add(&rule)
    }
}
