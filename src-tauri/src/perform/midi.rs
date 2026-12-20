//! DJ controllers over MIDI: which ones the app knows, what their messages mean, and what to
//! send back to light their buttons. Nothing here opens a port, so it is the same on every
//! platform and its tests need no controller.

#[cfg(test)]
#[allow(dead_code)] // a hand for every control, whether a test moves it yet or not
pub mod fake_ddj400;
mod pioneer;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub mod ports;

use std::time::Duration;

#[cfg(any(test, not(any(target_os = "ios", target_os = "android"))))]
pub use pioneer::Mapping;

use super::state::Snapshot;

/// A MIDI message of three bytes: a button, a knob or a light.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ShortMessage {
    pub status: u8,
    pub data1: u8,
    pub data2: u8,
}

impl ShortMessage {
    /// Reads a message as it came from a port. A status byte must have its top bit set and the
    /// two data bytes must not; system messages (`SysEx` and the clock) are not short messages.
    pub fn parse(bytes: &[u8]) -> Option<Self> {
        let [status, data1, data2] = *bytes else {
            return None;
        };
        let is_channel_status = (0x80..0xF0).contains(&status);
        (is_channel_status && data1 < 0x80 && data2 < 0x80).then_some(Self {
            status,
            data1,
            data2,
        })
    }

    pub fn bytes(self) -> [u8; 3] {
        [self.status, self.data1, self.data2]
    }
}

/// The controllers the app knows, each found by the name its USB ports and sound card have.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Model {
    Ddj400,
    /// Read from Mixxx's mapping only: never tried on the hardware.
    DdjFlx4,
}

/// Asks a DDJ-400 where its knobs and faders stand; it answers with one message for each.
const DDJ400_ASK_POSITIONS: [u8; 12] = [
    0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x02, 0x06, 0x00, 0x03, 0x01, 0xF7,
];

/// A DDJ-FLX4 stops sending after a while without hearing this; it also asks for the knob
/// positions.
const FLX4_KEEP_ALIVE: [u8; 12] = [
    0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7,
];

impl Model {
    pub const ALL: [Model; 2] = [Model::Ddj400, Model::DdjFlx4];

    /// The name the controller's MIDI ports and sound card carry, and the one shown.
    pub fn name(self) -> &'static str {
        match self {
            Model::Ddj400 => "DDJ-400",
            Model::DdjFlx4 => "DDJ-FLX4",
        }
    }

    /// The controller a port belongs to. Systems add to the name (Linux makes "DDJ-400:DDJ-400
    /// MIDI 1 24:0" of it), so it only has to be in there.
    pub fn of_port(port_name: &str) -> Option<Model> {
        let port_name = port_name.to_ascii_uppercase();
        Self::ALL
            .into_iter()
            .find(|model| port_name.contains(model.name()))
    }

    /// Sent once the app listens to the controller.
    pub fn greeting(self) -> &'static [u8] {
        match self {
            Model::Ddj400 => &DDJ400_ASK_POSITIONS,
            Model::DdjFlx4 => &FLX4_KEEP_ALIVE,
        }
    }

    /// How often the greeting has to be sent again for the controller to stay awake.
    pub fn keep_alive(self) -> Option<Duration> {
        match self {
            Model::Ddj400 => None,
            Model::DdjFlx4 => Some(Duration::from_millis(200)),
        }
    }
}

/// Every light of the controller as the decks and mixer stand.
pub fn lights(model: Model, snapshot: &Snapshot) -> Vec<ShortMessage> {
    match model {
        Model::Ddj400 | Model::DdjFlx4 => pioneer::lights(snapshot),
    }
}

/// The lights that changed between two moments; all of them when there was no moment before,
/// as when the controller was just plugged in.
pub fn light_changes(
    model: Model,
    before: Option<&Snapshot>,
    after: &Snapshot,
) -> Vec<ShortMessage> {
    let now = lights(model, after);
    match before {
        None => now,
        Some(before) => {
            let then = lights(model, before);
            now.into_iter()
                .zip(then)
                .filter(|(now, then)| now != then)
                .map(|(now, _)| now)
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_is_three_bytes_of_a_channel() {
        let cases: [(&[u8], Option<[u8; 3]>); 9] = [
            (&[0x90, 0x0B, 0x7F], Some([0x90, 0x0B, 0x7F])),
            (&[0xB6, 0x1F, 0x00], Some([0xB6, 0x1F, 0x00])),
            (&[], None),
            (&[0x90], None),
            (&[0x90, 0x0B], None),
            (&[0x90, 0x0B, 0x7F, 0x00], None),
            (&[0x0B, 0x0B, 0x7F], None),
            (&[0x90, 0x8B, 0x7F], None),
            (&[0xF0, 0x00, 0xF7], None),
        ];
        for (bytes, read) in cases {
            assert_eq!(
                ShortMessage::parse(bytes).map(ShortMessage::bytes),
                read,
                "{bytes:02X?}"
            );
        }
    }

    #[test]
    fn a_controller_is_known_by_its_port_name() {
        let cases = [
            ("DDJ-400", Some(Model::Ddj400)),
            ("DDJ-400:DDJ-400 MIDI 1 24:0", Some(Model::Ddj400)),
            ("ddj-400", Some(Model::Ddj400)),
            ("DDJ-FLX4", Some(Model::DdjFlx4)),
            ("DDJ-FLX4 MIDI 1", Some(Model::DdjFlx4)),
            ("DDJ-SB3", None),
            ("IAC Driver Bus 1", None),
            ("", None),
        ];
        for (port, model) in cases {
            assert_eq!(Model::of_port(port), model, "{port}");
        }
    }

    #[test]
    fn each_controller_is_greeted_and_only_the_flx4_kept_awake() {
        assert_eq!(Model::Ddj400.greeting(), DDJ400_ASK_POSITIONS);
        assert_eq!(Model::Ddj400.keep_alive(), None);
        assert_eq!(Model::DdjFlx4.greeting(), FLX4_KEEP_ALIVE);
        assert_eq!(
            Model::DdjFlx4.keep_alive(),
            Some(Duration::from_millis(200))
        );
    }
}
