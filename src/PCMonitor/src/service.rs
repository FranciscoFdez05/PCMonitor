//! Runs the server as a Windows service.

use std::sync::{Condvar, Mutex};

use windows::Win32::Foundation::{ERROR_CALL_NOT_IMPLEMENTED, ERROR_FAILED_SERVICE_CONTROLLER_CONNECT, NO_ERROR};
use windows::Win32::System::Services::{
    RegisterServiceCtrlHandlerExW, SERVICE_ACCEPT_SHUTDOWN, SERVICE_ACCEPT_STOP, SERVICE_CONTROL_INTERROGATE, SERVICE_CONTROL_SHUTDOWN,
    SERVICE_CONTROL_STOP, SERVICE_RUNNING, SERVICE_START_PENDING, SERVICE_STATUS, SERVICE_STATUS_CURRENT_STATE, SERVICE_STATUS_HANDLE,
    SERVICE_STOP_PENDING, SERVICE_STOPPED, SERVICE_TABLE_ENTRYW, SERVICE_WIN32_OWN_PROCESS, SetServiceStatus, StartServiceCtrlDispatcherW,
};
use windows::core::{PWSTR, w};

use crate::log;

static STOP_REQUESTED: Mutex<bool> = Mutex::new(false);
static STOP_SIGNAL: Condvar = Condvar::new();

/// Returns false when the program was not started by Windows as a service.
pub fn run() -> windows::core::Result<bool> {
    let table = [
        SERVICE_TABLE_ENTRYW { lpServiceName: PWSTR(w!("PCMonitor").as_ptr().cast_mut()), lpServiceProc: Some(service_main) },
        SERVICE_TABLE_ENTRYW::default(),
    ];
    // SAFETY: the table ends in an empty entry and lives until the service stops.
    match unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) } {
        Ok(()) => Ok(true),
        Err(error) if error.code() == ERROR_FAILED_SERVICE_CONTROLLER_CONNECT.to_hresult() => Ok(false),
        Err(error) => Err(error),
    }
}

unsafe extern "system" fn service_main(_: u32, _: *mut PWSTR) {
    log::use_event_log();
    // SAFETY: the handler is a function that lives as long as the program.
    let Ok(status) = (unsafe { RegisterServiceCtrlHandlerExW(w!("PCMonitor"), Some(handle_control), None) }) else {
        return;
    };
    report(status, SERVICE_START_PENDING);
    let running = match crate::start(true) {
        Ok(running) => running,
        Err(error) => {
            log::error(&format!("The service could not start: {error}"));
            // Ending without reporting a normal stop makes Windows try again.
            std::process::exit(1);
        }
    };
    report(status, SERVICE_RUNNING);
    drop(STOP_SIGNAL.wait_while(STOP_REQUESTED.lock().unwrap(), |is_requested| !*is_requested).unwrap());
    report(status, SERVICE_STOP_PENDING);
    running.stop();
    report(status, SERVICE_STOPPED);
}

unsafe extern "system" fn handle_control(control: u32, _: u32, _: *mut core::ffi::c_void, _: *mut core::ffi::c_void) -> u32 {
    match control {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => {
            *STOP_REQUESTED.lock().unwrap() = true;
            STOP_SIGNAL.notify_all();
            NO_ERROR.0
        }
        SERVICE_CONTROL_INTERROGATE => NO_ERROR.0,
        _ => ERROR_CALL_NOT_IMPLEMENTED.0,
    }
}

fn report(handle: SERVICE_STATUS_HANDLE, state: SERVICE_STATUS_CURRENT_STATE) {
    let is_pending = state == SERVICE_START_PENDING || state == SERVICE_STOP_PENDING;
    let status = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: if state == SERVICE_RUNNING { SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN } else { 0 },
        dwWaitHint: if is_pending { 20_000 } else { 0 },
        ..Default::default()
    };
    // SAFETY: the handle comes from Windows and the structure lives during the call.
    let _ = unsafe { SetServiceStatus(handle, &status) };
}
