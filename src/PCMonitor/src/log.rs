//! Errors go to the Windows event log when running as a service, and to the console otherwise.

use std::sync::atomic::{AtomicBool, Ordering};

use windows::Win32::System::EventLog::{DeregisterEventSource, EVENTLOG_ERROR_TYPE, RegisterEventSourceW, ReportEventW};
use windows::core::{HSTRING, PCWSTR, w};

static IS_SERVICE: AtomicBool = AtomicBool::new(false);
// The installer registers a message file where this number just prints the text.
const EVENT_ID: u32 = 1;

#[cfg(not(feature = "portable"))]
pub fn use_event_log() {
    IS_SERVICE.store(true, Ordering::Relaxed);
}

pub fn info(message: &str) {
    if !IS_SERVICE.load(Ordering::Relaxed) {
        println!("{message}");
    }
}

pub fn error(message: &str) {
    if !IS_SERVICE.load(Ordering::Relaxed) {
        eprintln!("{message}");
        return;
    }

    // Longer entries are refused by Windows.
    let text = HSTRING::from(message.chars().take(30_000).collect::<String>());
    // SAFETY: the text outlives the call.
    unsafe {
        if let Ok(source) = RegisterEventSourceW(None, w!("PCMonitor")) {
            let _ = ReportEventW(source, EVENTLOG_ERROR_TYPE, 0, EVENT_ID, None, 0, Some(&[PCWSTR(text.as_ptr())]), None);
            let _ = DeregisterEventSource(source);
        }
    }
}
