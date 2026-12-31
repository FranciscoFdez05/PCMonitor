//! Suspends or shuts down the PC, or signs out of Windows, with the Windows functions. No process or command line is ever started.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, GetLastError, HANDLE, LUID};
use windows::Win32::Security::{
    AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED, SE_SHUTDOWN_NAME, TOKEN_ADJUST_PRIVILEGES,
    TOKEN_PRIVILEGES, TOKEN_QUERY,
};
use windows::Win32::System::Power::SetSuspendState;
use windows::Win32::System::RemoteDesktop::{WTSActive, WTSEnumerateSessionsW, WTSFreeMemory, WTSLogoffSession};
use windows::Win32::System::Shutdown::{InitiateSystemShutdownExW, SHTDN_REASON_FLAG_PLANNED};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::core::{Error, PCWSTR, Result};

use crate::log;
use crate::security::AuditLog;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PowerAction {
    Sleep,
    ShutDown,
    SignOut,
}

pub type PowerController = Box<dyn Fn(PowerAction) -> std::result::Result<(), String> + Send + Sync>;

pub fn run(action: PowerAction) -> std::result::Result<(), String> {
    let result = match action {
        PowerAction::Sleep => enable_privilege().and_then(|()| sleep()),
        PowerAction::ShutDown => enable_privilege().and_then(|()| shut_down()),
        PowerAction::SignOut => return sign_out(),
    };
    result.map_err(|error| error.to_string())
}

/// Used with --simulate-power, to try the interface without suspending the PC.
pub fn simulate(action: PowerAction) -> std::result::Result<(), String> {
    log::info(match action {
        PowerAction::Sleep => "Simulated sleep",
        PowerAction::ShutDown => "Simulated shutdown",
        PowerAction::SignOut => "Simulated sign out",
    });
    Ok(())
}

fn sleep() -> Result<()> {
    // SAFETY: plain call without pointers.
    if unsafe { SetSuspendState(false, false, false) } { Ok(()) } else { Err(Error::from_thread()) }
}

fn shut_down() -> Result<()> {
    // Applications are not forced to close, so Windows can hold the shutdown to protect unsaved work.
    // SAFETY: the null strings mean this PC and no message.
    unsafe { InitiateSystemShutdownExW(PCWSTR::null(), PCWSTR::null(), 0, false, false, SHTDN_REASON_FLAG_PLANNED) }
}

/// Closes the sessions in use, at the PC or through remote desktop. It does not wait for them to end.
fn sign_out() -> std::result::Result<(), String> {
    // Services live in session 0, which belongs to nobody.
    const SERVICES_SESSION: u32 = 0;
    let mut sessions = std::ptr::null_mut();
    let mut count = 0;
    // SAFETY: Windows returns an array of that length, which is copied before releasing it.
    let active: Vec<u32> = unsafe {
        WTSEnumerateSessionsW(None, 0, 1, &mut sessions, &mut count).map_err(|error| error.to_string())?;
        // A slice cannot start at a null pointer, not even an empty one.
        if sessions.is_null() {
            return Err("Windows did not list its sessions".into());
        }
        let active = std::slice::from_raw_parts(sessions, count as usize)
            .iter()
            .filter(|session| session.State == WTSActive && session.SessionId != SERVICES_SESSION)
            .map(|session| session.SessionId)
            .collect();
        WTSFreeMemory(sessions.cast());
        active
    };
    if active.is_empty() {
        return Err("Nobody is signed in to Windows".into());
    }
    for session in active {
        // SAFETY: plain call without pointers.
        unsafe { WTSLogoffSession(None, session, false) }.map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn enable_privilege() -> Result<()> {
    // SAFETY: every pointer refers to a local variable, and the token is closed before returning.
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token)?;
        let mut id = LUID::default();
        let result = LookupPrivilegeValueW(PCWSTR::null(), SE_SHUTDOWN_NAME, &mut id).and_then(|()| {
            let privileges = TOKEN_PRIVILEGES {
                PrivilegeCount: 1,
                Privileges: [LUID_AND_ATTRIBUTES { Luid: id, Attributes: SE_PRIVILEGE_ENABLED }],
            };
            AdjustTokenPrivileges(token, false, Some(&privileges), 0, None, None)?;
            // The call succeeds even when the privilege is missing; the last error tells the difference.
            let error = GetLastError();
            if error == ERROR_SUCCESS { Ok(()) } else { Err(error.into()) }
        });
        let _ = CloseHandle(token);
        result
    }
}

/// Runs one power action at a time, shortly after answering the request that asked for it.
pub struct PowerService {
    controller: PowerController,
    is_busy: AtomicBool,
}

impl PowerService {
    pub fn new(controller: PowerController) -> Arc<Self> {
        Arc::new(Self { controller, is_busy: AtomicBool::new(false) })
    }

    pub fn try_schedule(self: &Arc<Self>, action: PowerAction, audit: &Arc<AuditLog>) -> bool {
        if self.is_busy.swap(true, Ordering::SeqCst) {
            return false;
        }

        let (service, audit) = (self.clone(), audit.clone());
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(1));
            let result = match (service.controller)(action) {
                Ok(()) => "done".to_owned(),
                Err(error) => format!("failed: {error}"),
            };
            service.is_busy.store(false, Ordering::SeqCst);
            audit.write(&format!("{action:?}"), &result, "-");
        });
        true
    }
}
