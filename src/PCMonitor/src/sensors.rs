//! Shares one reading per second among every open page, and keeps the sensor process alive
//! only while there is somebody watching.

use std::io::{self, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, sync_channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use windows::Win32::System::Threading::CREATE_NO_WINDOW;

use crate::log;

const MAXIMUM_FRAME_BYTES: usize = 16 * 1024 * 1024;
// The first reading opens every device, and some take several seconds.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(30);
const EXIT_TIMEOUT: Duration = Duration::from_secs(3);

/// What one request to the sensors returns, already in JSON.
#[derive(Default)]
pub struct Reading {
    pub history: Option<Vec<u8>>,
    pub layout: Option<Vec<u8>>,
    pub tick: Vec<u8>,
}

pub enum SensorError {
    /// This reading failed, and the source recovers on its own.
    Reading(String),
    /// The source is gone and has to be started again.
    Lost(String),
}

pub trait SensorSource {
    fn read(&mut self, with_history: bool) -> Result<Reading, SensorError>;
}

pub type SourceFactory = Box<dyn Fn() -> io::Result<Box<dyn SensorSource>> + Send>;

/// PCMonitor.Sensors.exe. It answers one reading per byte received and exits when its input closes.
pub struct SensorProcess {
    child: Child,
    input: Option<ChildStdin>,
    frames: Receiver<(u8, Vec<u8>)>,
}

pub fn process_path() -> io::Result<PathBuf> {
    const NAME: &str = "PCMonitor.Sensors.exe";
    if cfg!(feature = "portable") { Ok(crate::data_directory().join(NAME)) } else { Ok(std::env::current_exe()?.with_file_name(NAME)) }
}

impl SensorProcess {
    pub fn start() -> io::Result<Self> {
        let mut child = Command::new(process_path()?)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW.0)
            .spawn()?;
        let input = child.stdin.take();
        let mut output = child.stdout.take().ok_or(io::ErrorKind::BrokenPipe)?;
        // Read apart, so a device that hangs does not block this process with it.
        let (sender, frames) = sync_channel(4);
        thread::Builder::new().stack_size(64 * 1024).spawn(move || {
            while let Ok(frame) = read_frame(&mut output) {
                if sender.send(frame).is_err() {
                    break;
                }
            }
        })?;
        Ok(Self { child, input, frames })
    }
}

fn read_frame(output: &mut impl Read) -> io::Result<(u8, Vec<u8>)> {
    let mut header = [0; 5];
    output.read_exact(&mut header)?;
    let length = u32::from_le_bytes([header[1], header[2], header[3], header[4]]) as usize;
    if length > MAXIMUM_FRAME_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut content = vec![0; length];
    output.read_exact(&mut content)?;
    Ok((header[0], content))
}

impl SensorSource for SensorProcess {
    fn read(&mut self, with_history: bool) -> Result<Reading, SensorError> {
        let lost = |error: &dyn std::fmt::Display| SensorError::Lost(format!("The sensor process does not answer: {error}"));
        let request: &[u8] = if with_history { b"h" } else { b"r" };
        self.input.as_mut().map_or(Ok(()), |input| input.write_all(request)).map_err(|error| lost(&error))?;
        let deadline = Instant::now() + ANSWER_TIMEOUT;
        let mut reading = Reading::default();
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let (kind, content) = self.frames.recv_timeout(remaining).map_err(|error| lost(&error))?;
            match kind {
                b'H' => reading.history = Some(content),
                b'L' => reading.layout = Some(content),
                b'T' => {
                    reading.tick = content;
                    return Ok(reading);
                }
                b'E' => return Err(SensorError::Reading(String::from_utf8_lossy(&content).into_owned())),
                other => return Err(lost(&format!("unknown message {other}"))),
            }
        }
    }
}

impl Drop for SensorProcess {
    fn drop(&mut self) {
        // Closing its input lets it release the devices.
        self.input = None;
        let deadline = Instant::now() + EXIT_TIMEOUT;
        while Instant::now() < deadline {
            if !matches!(self.child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct HubOptions {
    pub interval: Duration,
    /// How long the sensors stay open after the last page closes. Changing application
    /// on the phone for a moment does not start them again.
    pub linger: Duration,
}

impl Default for HubOptions {
    fn default() -> Self {
        Self { interval: Duration::from_secs(1), linger: Duration::from_secs(30) }
    }
}

/// A reading already encoded for the stream, shared by every connected page.
#[derive(Clone)]
struct Frame {
    number: u64,
    layout_version: u64,
    layout: Arc<[u8]>,
    tick: Arc<[u8]>,
}

#[derive(Default)]
struct HubState {
    clients: usize,
    is_stopping: bool,
    // Each new page asks for the history; one answer serves all the requests made before it.
    history_requested: u64,
    history_served: u64,
    history: Option<Arc<[u8]>>,
    layout_json: Vec<u8>,
    frame: Option<Frame>,
    frame_count: u64,
    layout_version: u64,
}

pub struct SensorHub {
    state: Mutex<HubState>,
    published: Condvar,
    wanted: Condvar,
}

impl SensorHub {
    pub fn start(factory: SourceFactory, options: HubOptions) -> (Arc<Self>, thread::JoinHandle<()>) {
        let hub = Arc::new(Self { state: Mutex::default(), published: Condvar::new(), wanted: Condvar::new() });
        let worker = hub.clone();
        let thread = thread::spawn(move || worker.run(&factory, &options));
        (hub, thread)
    }

    fn lock(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ends the readings and closes the sensors. Join the thread to wait for it.
    pub fn stop(&self) {
        self.lock().is_stopping = true;
        self.wanted.notify_all();
        self.published.notify_all();
    }

    /// Wakes the open streams, so they notice that their port is closing.
    pub fn wake(&self) {
        self.published.notify_all();
    }

    pub fn subscribe(self: &Arc<Self>) -> Subscription {
        let mut state = self.lock();
        state.clients += 1;
        state.history_requested += 1;
        self.wanted.notify_all();
        Subscription { hub: self.clone(), history: Some(state.history_requested), last_frame: state.frame_count, sent_layout: 0 }
    }

    #[cfg(test)]
    pub fn client_count(&self) -> usize {
        self.lock().clients
    }

    fn run(&self, factory: &SourceFactory, options: &HubOptions) {
        let mut source: Option<Box<dyn SensorSource>> = None;
        let mut failures = 0u32;
        while let Some((request, with_history)) = self.wait_for_clients(&mut source, options.linger) {
            let started_at = Instant::now();
            match read_once(&mut source, factory, with_history) {
                Ok(reading) => {
                    failures = 0;
                    self.publish(reading, request);
                }
                Err(error) => {
                    let (SensorError::Reading(message) | SensorError::Lost(message)) = &error;
                    // The same fault every second would fill the event log.
                    if failures == 0 {
                        log::error(&format!("Sensor reading failed: {message}"));
                    }
                    failures += 1;
                    if matches!(error, SensorError::Lost(_)) {
                        source = None;
                    }
                }
            }

            let pause = options.interval * failures.clamp(1, 10);
            let remaining = pause.saturating_sub(started_at.elapsed());
            drop(self.wanted.wait_timeout_while(self.lock(), remaining, |state| !state.is_stopping).unwrap_or_else(PoisonError::into_inner));
        }
    }

    /// Returns the last history request and whether it is pending, or nothing when the service stops.
    fn wait_for_clients(&self, source: &mut Option<Box<dyn SensorSource>>, linger: Duration) -> Option<(u64, bool)> {
        let mut state = self.lock();
        loop {
            if state.is_stopping {
                return None;
            }
            if state.clients > 0 {
                return Some((state.history_requested, state.history_requested > state.history_served));
            }
            if source.is_none() {
                state = self.wanted.wait(state).unwrap_or_else(PoisonError::into_inner);
                continue;
            }

            let is_idle = |state: &mut HubState| !state.is_stopping && state.clients == 0;
            let (idle_state, timeout) = self.wanted.wait_timeout_while(state, linger, is_idle).unwrap_or_else(PoisonError::into_inner);
            state = idle_state;
            if timeout.timed_out() && is_idle(&mut state) {
                state.history = None;
                state.frame = None;
                state.layout_json = Vec::new();
                drop(state);
                *source = None;
                state = self.lock();
            }
        }
    }

    fn publish(&self, reading: Reading, request: u64) {
        let mut state = self.lock();
        if let Some(history) = reading.history {
            state.history = Some(encode_event("history", &history));
            state.history_served = request;
        }

        let previous = state.frame.take();
        let layout = match (reading.layout, previous) {
            // A sensor process that started again repeats the layout that the pages already have.
            (Some(json), Some(previous)) if json == state.layout_json => previous.layout,
            (Some(json), _) => {
                let layout = encode_event("layout", &json);
                state.layout_json = json;
                state.layout_version += 1;
                layout
            }
            (None, Some(previous)) => previous.layout,
            (None, None) => return,
        };
        state.frame_count += 1;
        state.frame = Some(Frame {
            number: state.frame_count,
            layout_version: state.layout_version,
            layout,
            tick: encode_event("tick", &reading.tick),
        });
        self.published.notify_all();
    }
}

fn read_once(source: &mut Option<Box<dyn SensorSource>>, factory: &SourceFactory, with_history: bool) -> Result<Reading, SensorError> {
    let current = match source {
        Some(current) => current,
        None => source.insert(factory().map_err(|error| SensorError::Lost(format!("The sensor process does not start: {error}")))?),
    };
    current.read(with_history)
}

fn encode_event(name: &str, json: &[u8]) -> Arc<[u8]> {
    [b"event: ", name.as_bytes(), b"\ndata: ", json, b"\n\n"].concat().into()
}

/// One open page. A slow phone skips readings instead of accumulating them.
pub struct Subscription {
    hub: Arc<SensorHub>,
    history: Option<u64>,
    last_frame: u64,
    sent_layout: u64,
}

impl Subscription {
    /// The events to send now. Empty when nothing arrives in time, and nothing when the service stops.
    pub fn next(&mut self, timeout: Duration) -> Option<Vec<Arc<[u8]>>> {
        let state = self.hub.lock();
        let is_waiting = |state: &mut HubState| {
            !state.is_stopping
                && (state.frame.as_ref().is_none_or(|frame| frame.number <= self.last_frame)
                    || self.history.is_some_and(|request| state.history_served < request))
        };
        // Any notification returns, because it can also mean that the port is closing.
        let mut state = state;
        if is_waiting(&mut state) {
            state = self.hub.published.wait_timeout(state, timeout).unwrap_or_else(PoisonError::into_inner).0;
        }
        if state.is_stopping {
            return None;
        }
        if is_waiting(&mut state) {
            return Some(Vec::new());
        }

        let mut events = Vec::with_capacity(3);
        if self.history.take().is_some() {
            events.extend(state.history.clone());
        }
        if let Some(frame) = &state.frame {
            self.last_frame = frame.number;
            if frame.layout_version != self.sent_layout {
                self.sent_layout = frame.layout_version;
                events.push(frame.layout.clone());
            }
            events.push(frame.tick.clone());
        }
        Some(events)
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.hub.lock().clients -= 1;
        // Starts the countdown to close the sensors.
        self.hub.wanted.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Working;

    impl SensorSource for Working {
        fn read(&mut self, _: bool) -> Result<Reading, SensorError> {
            Ok(Reading { history: Some(b"{}".to_vec()), layout: Some(b"{}".to_vec()), tick: b"{}".to_vec() })
        }
    }

    // A second panic while a page closes would end the whole program.
    #[test]
    fn a_panic_with_the_state_locked_does_not_end_the_service() {
        let options = HubOptions { interval: Duration::from_millis(5), linger: Duration::from_millis(5) };
        let (hub, worker) = SensorHub::start(Box::new(|| Ok(Box::new(Working))), options);
        let broken = hub.clone();
        let result = thread::spawn(move || {
            let _page = broken.subscribe();
            let _state = broken.lock();
            panic!("on purpose");
        });
        assert!(result.join().is_err());

        let mut page = hub.subscribe();
        let deadline = Instant::now() + Duration::from_secs(5);
        while page.next(Duration::from_millis(100)).is_none_or(|events| events.is_empty()) {
            assert!(Instant::now() < deadline);
        }
        drop(page);
        assert_eq!(0, hub.client_count());
        hub.stop();
        worker.join().unwrap();
    }
}
