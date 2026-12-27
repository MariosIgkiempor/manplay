//! The Pioneer DDJ-400 and DDJ-FLX4, which say nearly everything with the same numbers.
//!
//! The numbers are Mixxx's (`res/controllers/Pioneer-DDJ-400.midi.xml` and
//! `Pioneer-DDJ-FLX4.midi.xml`, with their scripts). Pioneer's own list of the DDJ-400's
//! messages could not be read. The controller works out SHIFT and the pad mode itself and sends
//! another note for each, so reading a message needs no memory of them: only the first half of
//! each 14-bit knob is kept until its second half comes.

use super::super::control::{
    Action, Beats, Browse, Button, Control, Deck, EffectChannel, JogSurface, Pad, Position,
};
use super::super::state::{DeckSnapshot, Snapshot};
use super::{Model, ShortMessage};

/// What a pressed button sends and what lights a light.
const ON: u8 = 0x7F;
const OFF: u8 = 0x00;

/// MIDI channels, counted from 0, as the controller groups its messages.
type Channel = u8;
const DECK_CHANNELS: [Channel; 2] = [0, 1];
const EFFECT_CHANNEL: Channel = 4;
/// Where the DDJ-FLX4 sends what its effect does on deck two.
const FLX4_EFFECT_TWO_CHANNEL: Channel = 5;
const BROWSER_CHANNEL: Channel = 6;
const MIXER_CHANNEL: Channel = 6;
/// The pads of each deck, and the same pads with SHIFT held.
const PAD_CHANNELS: [Channel; 2] = [7, 9];
const SHIFTED_PAD_CHANNELS: [Channel; 2] = [8, 10];
/// The lights that play a deck's "song loaded" animation.
const LOADED_CHANNEL: Channel = 15;

const NOTE_OFF: u8 = 0x80;
const NOTE_ON: u8 = 0x90;
const CONTROL_CHANGE: u8 = 0xB0;

/// Notes of a deck's buttons, the same on both decks.
mod deck_button {
    pub const PLAY: u8 = 0x0B;
    pub const CUE: u8 = 0x0C;
    pub const LOOP_IN: u8 = 0x10;
    pub const LOOP_OUT: u8 = 0x11;
    pub const JOG_TOUCH: u8 = 0x36;
    pub const SHIFT_CALL_RIGHT: u8 = 0x3D;
    pub const SHIFT_CALL_LEFT: u8 = 0x3E;
    pub const SHIFT_PLAY: u8 = 0x47;
    pub const SHIFT_CUE: u8 = 0x48;
    pub const SHIFT_LOOP_IN: u8 = 0x4C;
    pub const RELOOP: u8 = 0x4D;
    pub const SHIFT_LOOP_OUT: u8 = 0x4E;
    pub const SHIFT_RELOOP: u8 = 0x50;
    pub const CALL_LEFT: u8 = 0x51;
    pub const CALL_RIGHT: u8 = 0x53;
    pub const HEADPHONE_CUE: u8 = 0x54;
    pub const SYNC: u8 = 0x58;
    pub const SHIFT_SYNC: u8 = 0x60;
    pub const SHIFT_JOG_TOUCH: u8 = 0x67;
}

/// Control numbers of a deck's knobs and sliders; the 14-bit ones send their low half on the
/// number plus `LOW_HALF`.
mod deck_knob {
    pub const TEMPO: u8 = 0x00;
    pub const LEVEL_LIGHTS: u8 = 0x02;
    pub const TRIM: u8 = 0x04;
    pub const EQ_HIGH: u8 = 0x07;
    pub const EQ_MID: u8 = 0x0B;
    pub const EQ_LOW: u8 = 0x0F;
    pub const FADER: u8 = 0x13;
    pub const JOG_SIDE: u8 = 0x21;
    /// The top of the platter, turned with a hand on it.
    pub const JOG_TOP: u8 = 0x22;
    /// The top of the platter with the controller's own vinyl mode off: it nudges.
    pub const JOG_TOP_WITHOUT_VINYL: u8 = 0x23;
}

mod mixer_knob {
    pub const FILTERS: [u8; 2] = [0x17, 0x18];
    pub const CROSSFADER: u8 = 0x1F;
    pub const BROWSE: u8 = 0x40;
    pub const SHIFT_BROWSE: u8 = 0x64;
}

mod browser_button {
    pub const PRESS: u8 = 0x41;
    pub const SHIFT_PRESS: u8 = 0x42;
    pub const LOADS: [u8; 2] = [0x46, 0x47];
}

mod effect_button {
    /// The channel switch: on the DDJ-400 each position sends its own note when it is reached;
    /// on the DDJ-FLX4 `TO_ONE` and `TO_TWO` say on or off for their deck.
    pub const TO_ONE: u8 = 0x10;
    pub const TO_TWO: u8 = 0x11;
    pub const TO_MASTER: u8 = 0x14;
    pub const SHIFT_ON_OFF: u8 = 0x43;
    pub const ON_OFF: u8 = 0x47;
    pub const BEAT_LEFT: u8 = 0x4A;
    pub const BEAT_RIGHT: u8 = 0x4B;
}

/// The BEAT FX LEVEL/DEPTH knob, which sends seven bits.
const EFFECT_DEPTH: u8 = 0x02;

/// The first note of the pads in each pad mode; pad n sends that note plus n.
const HOT_CUE_PADS: u8 = 0x00;
const BEAT_JUMP_PADS: u8 = 0x20;
const BEAT_LOOP_PADS: u8 = 0x60;

const BEAT_JUMP_SIZES: [Beats; Pad::COUNT] = [-1.0, 1.0, -2.0, 2.0, -4.0, 4.0, -8.0, 8.0];
const BEAT_LOOP_SIZES: [Beats; Pad::COUNT] = [0.25, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0];
/// SHIFT with CUE/LOOP CALL jumps this far, as Mixxx does.
const QUICK_JUMP: Beats = 32.0;
/// SHIFT with LOOP IN: the 4-beat loop the button is labelled with.
const SHIFT_LOOP_IN_BEATS: Beats = 4.0;

/// Where a relative knob stands still: more is forwards, less backwards.
const RELATIVE_CENTRE: i32 = 0x40;
/// The control numbers from here on carry the low half of the one `LOW_HALF` below.
const LOW_HALF: u8 = 0x20;
const FOURTEEN_BIT_CENTRE: u16 = 0x2000;
const FOURTEEN_BIT_MOST: u16 = 0x3FFF;

/// A 14-bit value made into a place between the ends, with the controller's centre exactly at
/// the middle so a knob at its centre detent leaves the sound as it is.
fn position_of(high: u8, low: u8) -> Position {
    let value = (u16::from(high) << 7) | u16::from(low);
    let half = if value <= FOURTEEN_BIT_CENTRE {
        f32::from(value) / f32::from(FOURTEEN_BIT_CENTRE)
    } else {
        1.0 + f32::from(value - FOURTEEN_BIT_CENTRE)
            / f32::from(FOURTEEN_BIT_MOST - FOURTEEN_BIT_CENTRE)
    };
    Position::new(half / 2.0)
}

fn button_of(value: u8) -> Button {
    if value == OFF {
        Button::Released
    } else {
        Button::Pressed
    }
}

/// How far a relative knob (jog wheel) moved: forwards above the centre.
fn ticks_of(value: u8) -> Option<i32> {
    let ticks = i32::from(value) - RELATIVE_CENTRE;
    (ticks != 0).then_some(ticks)
}

/// How far the browse knob moved: 1 to 63 steps down the list, 127 to 65 one to 63 up.
fn browse_steps_of(value: u8) -> Option<i32> {
    match value {
        0 => None,
        1..=0x3F => Some(i32::from(value)),
        _ => Some(i32::from(value) - 0x80),
    }
}

fn deck_of(channel: Channel, channels: [Channel; 2]) -> Option<Deck> {
    Deck::BOTH
        .into_iter()
        .find(|deck| channels[deck.index()] == channel)
}

/// Reads one controller's messages. Keeps the first halves of its 14-bit knobs, and on the
/// DDJ-FLX4 which decks its effect channel switch is on.
pub struct Mapping {
    model: Model,
    /// The high seven bits of each 14-bit knob, by MIDI channel and control number.
    high_halves: [[u8; LOW_HALF as usize]; 16],
    flx4_effect_on: [bool; 2],
}

impl Mapping {
    pub fn new(model: Model) -> Self {
        Self {
            model,
            high_halves: [[0; LOW_HALF as usize]; 16],
            flx4_effect_on: [false; 2],
        }
    }

    /// What a message from the controller asks for; nothing for messages it does not know,
    /// half a 14-bit knob, and buttons let go that do nothing.
    pub fn read(&mut self, bytes: &[u8]) -> Option<Action> {
        let message = ShortMessage::parse(bytes)?;
        let channel = message.status & 0x0F;
        match message.status & 0xF0 {
            NOTE_OFF => self.read_button(channel, message.data1, OFF),
            NOTE_ON => self.read_button(channel, message.data1, message.data2),
            CONTROL_CHANGE => self.read_knob(channel, message.data1, message.data2),
            _ => None,
        }
    }

    fn read_button(&mut self, channel: Channel, note: u8, value: u8) -> Option<Action> {
        if let Some(deck) = deck_of(channel, DECK_CHANNELS) {
            return deck_button(deck, note, button_of(value)).map(Action::Control);
        }
        if let Some(deck) = deck_of(channel, PAD_CHANNELS) {
            return pad(deck, note, button_of(value)).map(Action::Control);
        }
        if let Some(deck) = deck_of(channel, SHIFTED_PAD_CHANNELS) {
            return shifted_pad(deck, note, button_of(value)).map(Action::Control);
        }
        match channel {
            EFFECT_CHANNEL | FLX4_EFFECT_TWO_CHANNEL => self
                .effect_button(channel, note, value)
                .map(Action::Control),
            BROWSER_CHANNEL => browser_button(note, button_of(value)).map(Action::Browse),
            _ => None,
        }
    }

    fn effect_button(&mut self, channel: Channel, note: u8, value: u8) -> Option<Control> {
        use effect_button::{BEAT_LEFT, BEAT_RIGHT, ON_OFF, TO_MASTER, TO_ONE, TO_TWO};
        if self.model == Model::DdjFlx4 && matches!(note, TO_ONE | TO_TWO) {
            return self.flx4_effect_switch(channel, note, value);
        }
        if button_of(value) == Button::Released || (channel != EFFECT_CHANNEL && note != ON_OFF) {
            return None;
        }
        Some(match note {
            ON_OFF => Control::EffectToggle,
            BEAT_LEFT => Control::EffectBeats { steps: -1 },
            BEAT_RIGHT => Control::EffectBeats { steps: 1 },
            TO_ONE => Control::EffectChannel {
                channel: EffectChannel::One,
            },
            TO_TWO => Control::EffectChannel {
                channel: EffectChannel::Two,
            },
            TO_MASTER => Control::EffectChannel {
                channel: EffectChannel::Master,
            },
            _ => return None,
        })
    }

    /// The DDJ-FLX4's switch says on or off for each deck, one message each, so moving it from
    /// one deck to the other passes through neither; nothing is sent for that.
    fn flx4_effect_switch(&mut self, channel: Channel, note: u8, value: u8) -> Option<Control> {
        let deck = match (channel, note) {
            (EFFECT_CHANNEL, effect_button::TO_ONE) => Deck::One,
            (FLX4_EFFECT_TWO_CHANNEL, effect_button::TO_TWO) => Deck::Two,
            _ => return None,
        };
        self.flx4_effect_on[deck.index()] = value != OFF;
        let channel = match self.flx4_effect_on {
            [true, true] => EffectChannel::Master,
            [true, false] => EffectChannel::One,
            [false, true] => EffectChannel::Two,
            [false, false] => return None,
        };
        Some(Control::EffectChannel { channel })
    }

    fn read_knob(&mut self, channel: Channel, number: u8, value: u8) -> Option<Action> {
        if number < LOW_HALF {
            if let Some(high) = self
                .high_halves
                .get_mut(usize::from(channel))
                .and_then(|halves| halves.get_mut(usize::from(number)))
            {
                *high = value;
            }
            // The effect depth knob sends only these seven bits.
            return (channel == EFFECT_CHANNEL && number == EFFECT_DEPTH).then(|| {
                Action::Control(Control::EffectDepth {
                    position: Position::new(f32::from(value) / f32::from(ON)),
                })
            });
        }
        if let Some(deck) = deck_of(channel, DECK_CHANNELS) {
            return self.deck_knob(deck, number, value).map(Action::Control);
        }
        if channel == MIXER_CHANNEL {
            return self.mixer_knob(number, value);
        }
        None
    }

    /// The whole 14-bit value of the knob whose low half is `low_number`.
    fn fourteen_bits(&self, channel: Channel, low_number: u8, low: u8) -> Position {
        let high = self.high_halves[usize::from(channel)][usize::from(low_number - LOW_HALF)];
        position_of(high, low)
    }

    fn deck_knob(&self, deck: Deck, number: u8, value: u8) -> Option<Control> {
        use super::super::control::Band;
        use deck_knob::{
            EQ_HIGH, EQ_LOW, EQ_MID, FADER, JOG_SIDE, JOG_TOP, JOG_TOP_WITHOUT_VINYL, TEMPO, TRIM,
        };
        let jog = |surface| {
            ticks_of(value).map(|ticks| Control::JogTurn {
                deck,
                surface,
                ticks,
            })
        };
        let channel = DECK_CHANNELS[deck.index()];
        let position = || self.fourteen_bits(channel, number, value);
        let equaliser = |band| Control::Equaliser {
            deck,
            band,
            position: position(),
        };
        match number.checked_sub(LOW_HALF) {
            Some(TEMPO) => Some(Control::Tempo {
                deck,
                position: position(),
            }),
            Some(TRIM) => Some(Control::Trim {
                deck,
                position: position(),
            }),
            Some(EQ_HIGH) => Some(equaliser(Band::High)),
            Some(EQ_MID) => Some(equaliser(Band::Mid)),
            Some(EQ_LOW) => Some(equaliser(Band::Low)),
            Some(FADER) => Some(Control::ChannelFader {
                deck,
                position: position(),
            }),
            _ => match number {
                JOG_TOP => jog(JogSurface::Top),
                JOG_SIDE | JOG_TOP_WITHOUT_VINYL => jog(JogSurface::Side),
                _ => None,
            },
        }
    }

    fn mixer_knob(&self, number: u8, value: u8) -> Option<Action> {
        use mixer_knob::{BROWSE, CROSSFADER, FILTERS, SHIFT_BROWSE};
        let position = || self.fourteen_bits(MIXER_CHANNEL, number, value);
        let low_half_of = number.checked_sub(LOW_HALF);
        if low_half_of == Some(CROSSFADER) {
            return Some(Action::Control(Control::Crossfader {
                position: position(),
            }));
        }
        if let Some(deck) = Deck::BOTH
            .into_iter()
            .find(|deck| low_half_of == Some(FILTERS[deck.index()]))
        {
            return Some(Action::Control(Control::Filter {
                deck,
                position: position(),
            }));
        }
        let fast = match number {
            BROWSE => false,
            SHIFT_BROWSE => true,
            _ => return None,
        };
        browse_steps_of(value).map(|steps| Action::Browse(Browse::Turn { steps, fast }))
    }
}

fn deck_button(deck: Deck, note: u8, button: Button) -> Option<Control> {
    use deck_button::{
        CALL_LEFT, CALL_RIGHT, CUE, HEADPHONE_CUE, JOG_TOUCH, LOOP_IN, LOOP_OUT, PLAY, RELOOP,
        SHIFT_CALL_LEFT, SHIFT_CALL_RIGHT, SHIFT_CUE, SHIFT_JOG_TOUCH, SHIFT_LOOP_IN, SHIFT_SYNC,
        SYNC,
    };
    // These follow the button down and up; the rest act once, when pressed.
    match note {
        CUE => return Some(Control::Cue { deck, button }),
        JOG_TOUCH | SHIFT_JOG_TOUCH => return Some(Control::JogTouch { deck, button }),
        _ => {}
    }
    if button == Button::Released {
        return None;
    }
    Some(match note {
        PLAY => Control::Play { deck },
        SHIFT_CUE => Control::Seek {
            deck,
            position: 0.0,
        },
        LOOP_IN => Control::LoopIn { deck },
        LOOP_OUT => Control::LoopOut { deck },
        SHIFT_LOOP_IN => Control::BeatLoop {
            deck,
            beats: SHIFT_LOOP_IN_BEATS,
        },
        RELOOP => Control::LoopToggle { deck },
        CALL_LEFT => Control::LoopHalve { deck },
        CALL_RIGHT => Control::LoopDouble { deck },
        SHIFT_CALL_LEFT => Control::BeatJump {
            deck,
            beats: -QUICK_JUMP,
        },
        SHIFT_CALL_RIGHT => Control::BeatJump {
            deck,
            beats: QUICK_JUMP,
        },
        HEADPHONE_CUE => Control::HeadphoneCue { deck },
        SYNC => Control::Sync { deck },
        SHIFT_SYNC => Control::KeyLock { deck },
        _ => return None,
    })
}

/// The pad `note` is, counted from `first`, in the pad mode whose pads start there.
fn pad_from(note: u8, first: u8) -> Option<Pad> {
    note.checked_sub(first).and_then(Pad::new)
}

fn pad(deck: Deck, note: u8, button: Button) -> Option<Control> {
    if let Some(pad) = pad_from(note, HOT_CUE_PADS) {
        return Some(Control::HotCue { deck, pad, button });
    }
    if button == Button::Released {
        return None;
    }
    if let Some(pad) = pad_from(note, BEAT_JUMP_PADS) {
        return Some(Control::BeatJump {
            deck,
            beats: BEAT_JUMP_SIZES[pad.index()],
        });
    }
    pad_from(note, BEAT_LOOP_PADS).map(|pad| Control::BeatLoop {
        deck,
        beats: BEAT_LOOP_SIZES[pad.index()],
    })
}

fn shifted_pad(deck: Deck, note: u8, button: Button) -> Option<Control> {
    if button == Button::Released {
        return None;
    }
    pad_from(note, HOT_CUE_PADS).map(|pad| Control::ClearHotCue { deck, pad })
}

fn browser_button(note: u8, button: Button) -> Option<Browse> {
    use browser_button::{LOADS, PRESS, SHIFT_PRESS};
    if button == Button::Released {
        return None;
    }
    if let Some(deck) = Deck::BOTH
        .into_iter()
        .find(|deck| LOADS[deck.index()] == note)
    {
        return Some(Browse::Load { deck });
    }
    matches!(note, PRESS | SHIFT_PRESS).then_some(Browse::Press)
}

fn light(channel: Channel, note: u8, lit: bool) -> ShortMessage {
    ShortMessage {
        status: NOTE_ON | channel,
        data1: note,
        data2: if lit { ON } else { OFF },
    }
}

/// How long the active loop is, in beats of the song's grid.
fn active_loop_beats(deck: &DeckSnapshot) -> Option<Beats> {
    let region = deck.loop_region.filter(|region| region.active)?;
    let song_bpm = deck.bpm? / deck.speed;
    (song_bpm.is_finite() && song_bpm > 0.0)
        .then_some((region.end - region.start) * song_bpm / 60.0)
}

/// The level lights of a channel: Mixxx sends its meter times 150, so they top out a little
/// before the loudest a file can be.
fn level_lights(level: f32) -> u8 {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped to 0..=127
    let value = (level * 150.0).round().clamp(0.0, f32::from(ON)) as u8;
    value
}

/// A stopped deck this close to its cue point stands on it, and CUE is lit.
const ON_CUE_POINT: f64 = 0.01;

fn deck_lights(deck: Deck, snapshot: &DeckSnapshot, lights: &mut Vec<ShortMessage>) {
    use deck_button::{
        CUE, HEADPHONE_CUE, LOOP_IN, LOOP_OUT, PLAY, RELOOP, SHIFT_CUE, SHIFT_LOOP_IN,
        SHIFT_LOOP_OUT, SHIFT_PLAY, SHIFT_RELOOP, SYNC,
    };
    let buttons = DECK_CHANNELS[deck.index()];
    let on_cue_point = snapshot.loaded
        && !snapshot.playing
        && (snapshot.position - snapshot.cue_point).abs() < ON_CUE_POINT;
    let has_loop = snapshot.loop_region.is_some();
    let in_loop = snapshot.loop_region.is_some_and(|region| region.active);
    for (note, lit) in [
        (PLAY, snapshot.playing),
        (SHIFT_PLAY, snapshot.playing),
        (CUE, on_cue_point),
        (SHIFT_CUE, on_cue_point),
        (SYNC, snapshot.sync),
        (HEADPHONE_CUE, snapshot.headphone_cue),
        (LOOP_IN, has_loop),
        (SHIFT_LOOP_IN, has_loop),
        (LOOP_OUT, has_loop),
        (SHIFT_LOOP_OUT, has_loop),
        (RELOOP, in_loop),
        (SHIFT_RELOOP, in_loop),
    ] {
        lights.push(light(buttons, note, lit));
    }
    let loop_beats = active_loop_beats(snapshot);
    for pads in [
        PAD_CHANNELS[deck.index()],
        SHIFTED_PAD_CHANNELS[deck.index()],
    ] {
        for (note, hot_cue) in (HOT_CUE_PADS..).zip(snapshot.hot_cues) {
            lights.push(light(pads, note, hot_cue.is_some()));
        }
        for (note, size) in (BEAT_LOOP_PADS..).zip(BEAT_LOOP_SIZES) {
            let lit = loop_beats.is_some_and(|beats| (beats - size).abs() < size / 100.0);
            lights.push(light(pads, note, lit));
        }
    }
    lights.push(ShortMessage {
        status: CONTROL_CHANGE | buttons,
        data1: deck_knob::LEVEL_LIGHTS,
        data2: level_lights(snapshot.level),
    });
    #[allow(clippy::cast_possible_truncation)] // a deck's index is 0 or 1
    let loaded_note = deck.index() as u8;
    lights.push(light(LOADED_CHANNEL, loaded_note, snapshot.loaded));
}

/// Every light, always in the same order, so two moments can be compared light by light.
pub(super) fn lights(snapshot: &Snapshot) -> Vec<ShortMessage> {
    let mut lights = Vec::with_capacity(96);
    for deck in Deck::BOTH {
        deck_lights(deck, &snapshot.decks[deck.index()], &mut lights);
    }
    for note in [effect_button::ON_OFF, effect_button::SHIFT_ON_OFF] {
        lights.push(light(EFFECT_CHANNEL, note, snapshot.effect.on));
    }
    lights
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unnecessary_wraps, clippy::too_many_lines)]
// test fixtures: panicking is the failure mode; tables of cases
mod tests;
