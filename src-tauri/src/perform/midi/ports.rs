//! The controller's MIDI ports: found by name, listened to before it is greeted (it answers the
//! greeting at once with where its knobs stand), its lights kept as the decks stand, and looked
//! for again every moment, because MIDI says nothing when a controller is plugged in or out.

use std::time::{Duration, Instant};

use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};

use super::super::control::Action;
use super::super::state::Snapshot;
use super::{Mapping, Model, ShortMessage, light_changes, lights};

/// How often the ports are listed to notice a controller plugged in or out.
const LOOK_EVERY: Duration = Duration::from_millis(1500);
const CLIENT_NAME: &str = "dubpl8";

/// Where what the controller asks for goes: controls to the engine, browsing to the page.
pub type ActionSink = Box<dyn Fn(Action) + Send + 'static>;

struct Connected {
    model: Model,
    port_name: String,
    _input: MidiInputConnection<()>,
    output: Option<MidiOutputConnection>,
    /// What its lights were last set from; none right after connecting, so all are set.
    shown: Option<Snapshot>,
    greeted_at: Instant,
}

/// A controller plugged in or out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    Connected(Model),
    Disconnected,
}

pub struct ControllerLink {
    connected: Option<Connected>,
    looked_at: Option<Instant>,
    /// Makes a sink for each connection, as the input's callback owns its own.
    sinks: Box<dyn Fn() -> ActionSink + Send>,
}

/// `CoreMIDI` updates a process's list of ports from the run loop of the thread that made the
/// process's first MIDI client, and only while that loop runs. No thread of the app runs one for
/// it, so without this a controller plugged in after the first look is never seen. This makes
/// that first client on a thread of its own and runs its loop for as long as the app runs.
#[cfg(target_os = "macos")]
fn keep_port_list_fresh() {
    use std::sync::OnceLock;

    use objc2_core_foundation::{CFRunLoop, CFRunLoopRunResult, CFString};

    static STARTED: OnceLock<()> = OnceLock::new();
    STARTED.get_or_init(|| {
        let (client_made_sender, client_made) = std::sync::mpsc::channel();
        let watching = std::thread::Builder::new()
            .name("midi-ports".to_owned())
            .spawn(move || {
                let _client = MidiInput::new(CLIENT_NAME);
                let _ = client_made_sender.send(());
                let default_mode = CFString::from_static_str("kCFRunLoopDefaultMode");
                loop {
                    let ran = CFRunLoop::run_in_mode(Some(&default_mode), 1.0, false);
                    if ran == CFRunLoopRunResult::Finished {
                        // Nothing to run yet: no busy loop.
                        std::thread::sleep(LOOK_EVERY);
                    }
                }
            });
        if watching.is_ok() {
            let _ = client_made.recv_timeout(Duration::from_secs(5));
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn keep_port_list_fresh() {}

fn input_port_names() -> Vec<String> {
    let Ok(input) = MidiInput::new(CLIENT_NAME) else {
        return Vec::new();
    };
    input
        .ports()
        .iter()
        .filter_map(|port| input.port_name(port).ok())
        .collect()
}

fn connect(model: Model, port_name: &str, sink: ActionSink) -> Option<Connected> {
    let mut input = MidiInput::new(CLIENT_NAME).ok()?;
    input.ignore(Ignore::All);
    let port = input
        .ports()
        .into_iter()
        .find(|port| input.port_name(port).is_ok_and(|name| name == port_name))?;
    let mut mapping = Mapping::new(model);
    let listening = input
        .connect(
            &port,
            CLIENT_NAME,
            move |_, message, ()| {
                if let Some(action) = mapping.read(message) {
                    sink(action);
                }
            },
            (),
        )
        .map_err(|e| log::warn!("cannot listen to the {}: {e}", model.name()))
        .ok()?;
    let output = MidiOutput::new(CLIENT_NAME).ok().and_then(|output| {
        let port = output.ports().into_iter().find(|port| {
            output
                .port_name(port)
                .is_ok_and(|name| Model::of_port(&name) == Some(model))
        })?;
        output
            .connect(&port, CLIENT_NAME)
            .map_err(|e| log::warn!("cannot light the {}: {e}", model.name()))
            .ok()
    });
    let mut connected = Connected {
        model,
        port_name: port_name.to_owned(),
        _input: listening,
        output,
        shown: None,
        greeted_at: Instant::now(),
    };
    connected.send(model.greeting());
    Some(connected)
}

impl Connected {
    fn send(&mut self, message: &[u8]) {
        if let Some(output) = self.output.as_mut()
            && let Err(e) = output.send(message)
        {
            log::debug!("the {} did not take a message: {e}", self.model.name());
        }
    }
}

impl ControllerLink {
    pub fn new(sinks: Box<dyn Fn() -> ActionSink + Send>) -> Self {
        keep_port_list_fresh();
        Self {
            connected: None,
            looked_at: None,
            sinks,
        }
    }

    /// The controller plugged in, if any.
    pub fn model(&self) -> Option<Model> {
        self.connected.as_ref().map(|connected| connected.model)
    }

    /// Looks for the controller every moment and keeps one that needs it awake. Says when one
    /// was plugged in or out.
    pub fn poll(&mut self, now: Instant) -> Option<Change> {
        if let Some(connected) = self.connected.as_mut()
            && let Some(every) = connected.model.keep_alive()
            && now.duration_since(connected.greeted_at) >= every
        {
            connected.greeted_at = now;
            let greeting = connected.model.greeting();
            connected.send(greeting);
        }
        if self
            .looked_at
            .is_some_and(|then| now.duration_since(then) < LOOK_EVERY)
        {
            return None;
        }
        self.looked_at = Some(now);
        let names = input_port_names();
        if let Some(connected) = &self.connected {
            if names.contains(&connected.port_name) {
                return None;
            }
            log::info!("the {} was unplugged", connected.model.name());
            self.connected = None;
            return Some(Change::Disconnected);
        }
        let (model, port_name) = names
            .iter()
            .find_map(|name| Model::of_port(name).map(|model| (model, name)))?;
        self.connected = connect(model, port_name, (self.sinks)());
        self.connected.as_ref().map(|connected| {
            log::info!("the {} was plugged in", connected.model.name());
            Change::Connected(connected.model)
        })
    }

    /// Lights what changed since the last time; everything after connecting.
    pub fn show(&mut self, snapshot: &Snapshot) {
        let Some(connected) = self.connected.as_mut() else {
            return;
        };
        for light in light_changes(connected.model, connected.shown.as_ref(), snapshot) {
            connected.send(&light.bytes());
        }
        connected.shown = Some(*snapshot);
    }

    /// Puts every light out, as when the app lets go of the controller.
    pub fn darken(&mut self) {
        let Some(connected) = self.connected.as_mut() else {
            return;
        };
        let Some(shown) = connected.shown.take() else {
            return;
        };
        for light in lights(connected.model, &shown) {
            connected.send(&ShortMessage { data2: 0, ..light }.bytes());
        }
    }
}
