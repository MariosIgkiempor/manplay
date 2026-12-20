//! A made-up DDJ-400 for when the real one is not plugged in: what each hand movement on it
//! sends, and the lights it was told to light.
//!
//! It uses nothing but the standard library, so the unit tests drive it in the process and
//! `examples/fake_ddj400.rs` puts it on virtual MIDI ports for the running app. The numbers are
//! written out here a second time on purpose, apart from the mapping's, so a mistake in one shows
//! up as a failing test instead of agreeing with itself.

#![allow(clippy::unused_self)] // every hand is the controller's, whether it moves a knob it keeps or not

use std::collections::HashMap;

/// One MIDI message, as it goes over the wire.
pub type Message = [u8; 3];

/// Deck one is on the left of the controller, deck two on the right.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

impl Side {
    fn offset(self) -> u8 {
        match self {
            Side::Left => 0,
            Side::Right => 1,
        }
    }

    fn buttons(self) -> u8 {
        0x90 + self.offset()
    }

    fn knobs(self) -> u8 {
        0xB0 + self.offset()
    }

    fn pads(self) -> u8 {
        0x97 + 2 * self.offset()
    }

    fn shifted_pads(self) -> u8 {
        0x98 + 2 * self.offset()
    }
}

/// What the eight pads do, chosen with the buttons above them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PadMode {
    HotCue,
    BeatJump,
    BeatLoop,
}

impl PadMode {
    fn first_note(self) -> u8 {
        match self {
            PadMode::HotCue => 0x00,
            PadMode::BeatJump => 0x20,
            PadMode::BeatLoop => 0x60,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EqBand {
    High,
    Mid,
    Low,
}

/// The positions of the BEAT FX channel switch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EffectSwitch {
    One,
    Two,
    Master,
}

const PRESSED: u8 = 0x7F;
const RELEASED: u8 = 0x00;
const SHIFT: u8 = 0x3F;
const JOG_TOUCH: u8 = 0x36;
const JOG_TOP: u8 = 0x22;
const JOG_SIDE: u8 = 0x21;
const MIXER: u8 = 0xB6;
const BROWSER: u8 = 0x96;
const EFFECTS: u8 = 0x94;

/// A place between a control's ends, 0 to 1, as its 14 bits: the centre detent sends 0x2000.
fn fourteen_bits(position: f32) -> u16 {
    let position = position.clamp(0.0, 1.0);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // 0 to 16383
    let value = if position <= 0.5 {
        (position * 2.0 * 8192.0).round() as u16
    } else {
        8192 + ((position - 0.5) * 2.0 * 8191.0).round() as u16
    };
    value
}

/// A 14-bit control: the high seven bits on `number`, then the low seven on `number + 0x20`.
fn slide(status: u8, number: u8, position: f32) -> Vec<Message> {
    let value = fourteen_bits(position);
    #[allow(clippy::cast_possible_truncation)] // seven bits each
    let (high, low) = ((value >> 7) as u8, (value & 0x7F) as u8);
    vec![[status, number, high], [status, number + 0x20, low]]
}

fn press(status: u8, note: u8) -> Vec<Message> {
    vec![[status, note, PRESSED], [status, note, RELEASED]]
}

/// A button pressed with SHIFT held: the controller sends SHIFT, then the shifted note.
fn press_with_shift(side: Side, status: u8, shifted_note: u8) -> Vec<Message> {
    let mut messages = vec![[side.buttons(), SHIFT, PRESSED]];
    messages.extend(press(status, shifted_note));
    messages.push([side.buttons(), SHIFT, RELEASED]);
    messages
}

/// A relative turn of `steps`, forwards when positive, one step a message as the hardware does.
fn turn(status: u8, number: u8, centre: u8, steps: i32) -> Vec<Message> {
    let step = if steps < 0 { centre - 1 } else { centre + 1 };
    (0..steps.unsigned_abs())
        .map(|_| [status, number, step])
        .collect()
}

/// The knobs and faders that stay where a hand left them.
#[derive(Debug, Clone, PartialEq)]
pub struct Knobs {
    pub tempo: [f32; 2],
    pub trim: [f32; 2],
    pub eq: [[f32; 3]; 2],
    pub fader: [f32; 2],
    pub filter: [f32; 2],
    pub crossfader: f32,
}

impl Default for Knobs {
    /// As a controller comes out of its box: knobs at their centres, faders up.
    fn default() -> Self {
        Self {
            tempo: [0.5; 2],
            trim: [0.5; 2],
            eq: [[0.5; 3]; 2],
            fader: [1.0; 2],
            filter: [0.5; 2],
            crossfader: 0.5,
        }
    }
}

#[derive(Debug, Default)]
pub struct FakeDdj400 {
    pub knobs: Knobs,
    /// Every light it was told about, by status and note, with the last value sent.
    lights: HashMap<(u8, u8), u8>,
}

impl FakeDdj400 {
    pub fn new() -> Self {
        Self::default()
    }

    /// What the controller sends when the app asks where its knobs stand.
    pub fn answer_positions(&self) -> Vec<Message> {
        let mut messages = Vec::new();
        for side in [Side::Left, Side::Right] {
            let deck = usize::from(side.offset());
            messages.extend(slide(side.knobs(), 0x00, self.knobs.tempo[deck]));
            messages.extend(slide(side.knobs(), 0x04, self.knobs.trim[deck]));
            for (band, number) in [(0, 0x07), (1, 0x0B), (2, 0x0F)] {
                messages.extend(slide(side.knobs(), number, self.knobs.eq[deck][band]));
            }
            messages.extend(slide(side.knobs(), 0x13, self.knobs.fader[deck]));
            messages.extend(slide(MIXER, 0x17 + side.offset(), self.knobs.filter[deck]));
        }
        messages.extend(slide(MIXER, 0x1F, self.knobs.crossfader));
        messages
    }

    pub fn press_play(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x0B)
    }

    pub fn press_cue(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x0C)
    }

    pub fn hold_cue(&self, side: Side) -> Vec<Message> {
        vec![[side.buttons(), 0x0C, PRESSED]]
    }

    pub fn let_go_of_cue(&self, side: Side) -> Vec<Message> {
        vec![[side.buttons(), 0x0C, RELEASED]]
    }

    /// SHIFT and CUE: back to the start of the song.
    pub fn press_cue_with_shift(&self, side: Side) -> Vec<Message> {
        press_with_shift(side, side.buttons(), 0x48)
    }

    pub fn press_sync(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x58)
    }

    /// SHIFT and BEAT SYNC: key lock.
    pub fn press_sync_with_shift(&self, side: Side) -> Vec<Message> {
        press_with_shift(side, side.buttons(), 0x60)
    }

    /// The CUE button of the mixer's channel, for the headphones.
    pub fn press_headphone_cue(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x54)
    }

    pub fn press_loop_in(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x10)
    }

    pub fn press_loop_out(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x11)
    }

    /// SHIFT and LOOP IN: a loop of four beats.
    pub fn press_loop_in_with_shift(&self, side: Side) -> Vec<Message> {
        press_with_shift(side, side.buttons(), 0x4C)
    }

    pub fn press_reloop(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x4D)
    }

    /// CUE/LOOP CALL ◄: the loop half as long.
    pub fn press_loop_call_left(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x51)
    }

    /// CUE/LOOP CALL ►: the loop twice as long.
    pub fn press_loop_call_right(&self, side: Side) -> Vec<Message> {
        press(side.buttons(), 0x53)
    }

    pub fn press_pad(&self, side: Side, mode: PadMode, pad: u8) -> Vec<Message> {
        press(side.pads(), mode.first_note() + pad)
    }

    pub fn hold_pad(&self, side: Side, mode: PadMode, pad: u8) -> Vec<Message> {
        vec![[side.pads(), mode.first_note() + pad, PRESSED]]
    }

    pub fn let_go_of_pad(&self, side: Side, mode: PadMode, pad: u8) -> Vec<Message> {
        vec![[side.pads(), mode.first_note() + pad, RELEASED]]
    }

    pub fn press_pad_with_shift(&self, side: Side, mode: PadMode, pad: u8) -> Vec<Message> {
        let mut messages = vec![[side.buttons(), SHIFT, PRESSED]];
        messages.extend(press(side.shifted_pads(), mode.first_note() + pad));
        messages.push([side.buttons(), SHIFT, RELEASED]);
        messages
    }

    pub fn move_tempo(&mut self, side: Side, position: f32) -> Vec<Message> {
        self.knobs.tempo[usize::from(side.offset())] = position;
        slide(side.knobs(), 0x00, position)
    }

    pub fn turn_trim(&mut self, side: Side, position: f32) -> Vec<Message> {
        self.knobs.trim[usize::from(side.offset())] = position;
        slide(side.knobs(), 0x04, position)
    }

    pub fn turn_eq(&mut self, side: Side, band: EqBand, position: f32) -> Vec<Message> {
        let (index, number) = match band {
            EqBand::High => (0, 0x07),
            EqBand::Mid => (1, 0x0B),
            EqBand::Low => (2, 0x0F),
        };
        self.knobs.eq[usize::from(side.offset())][index] = position;
        slide(side.knobs(), number, position)
    }

    pub fn move_channel_fader(&mut self, side: Side, position: f32) -> Vec<Message> {
        self.knobs.fader[usize::from(side.offset())] = position;
        slide(side.knobs(), 0x13, position)
    }

    /// The CFX knob above the channel fader.
    pub fn turn_filter(&mut self, side: Side, position: f32) -> Vec<Message> {
        self.knobs.filter[usize::from(side.offset())] = position;
        slide(MIXER, 0x17 + side.offset(), position)
    }

    pub fn move_crossfader(&mut self, position: f32) -> Vec<Message> {
        self.knobs.crossfader = position;
        slide(MIXER, 0x1F, position)
    }

    pub fn touch_jog(&self, side: Side) -> Vec<Message> {
        vec![[side.buttons(), JOG_TOUCH, PRESSED]]
    }

    pub fn let_go_of_jog(&self, side: Side) -> Vec<Message> {
        vec![[side.buttons(), JOG_TOUCH, RELEASED]]
    }

    /// Turns the jog wheel by `ticks` (720 a turn): on its top with a hand on it, which also
    /// touches and lets go, or by its side.
    pub fn turn_jog(&self, side: Side, ticks: i32, touching: bool) -> Vec<Message> {
        if !touching {
            return turn(side.knobs(), JOG_SIDE, 0x40, ticks);
        }
        let mut messages = self.touch_jog(side);
        messages.extend(turn(side.knobs(), JOG_TOP, 0x40, ticks));
        messages.extend(self.let_go_of_jog(side));
        messages
    }

    /// Down the list when positive.
    pub fn turn_browse(&self, steps: i32) -> Vec<Message> {
        browse_turn(0x40, steps)
    }

    pub fn turn_browse_with_shift(&self, steps: i32) -> Vec<Message> {
        browse_turn(0x64, steps)
    }

    pub fn press_browse(&self) -> Vec<Message> {
        press(BROWSER, 0x41)
    }

    pub fn press_load(&self, side: Side) -> Vec<Message> {
        press(BROWSER, 0x46 + side.offset())
    }

    pub fn press_effect_on_off(&self) -> Vec<Message> {
        press(EFFECTS, 0x47)
    }

    /// BEAT ◄ (shorter) or BEAT ► (longer).
    pub fn press_effect_beat(&self, longer: bool) -> Vec<Message> {
        press(EFFECTS, if longer { 0x4B } else { 0x4A })
    }

    /// The LEVEL/DEPTH knob, which sends seven bits.
    pub fn turn_effect_depth(&self, position: f32) -> Vec<Message> {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // 0 to 127
        let value = (position.clamp(0.0, 1.0) * 127.0).round() as u8;
        vec![[0xB4, 0x02, value]]
    }

    pub fn switch_effect_to(&self, target: EffectSwitch) -> Vec<Message> {
        let note = match target {
            EffectSwitch::One => 0x10,
            EffectSwitch::Two => 0x11,
            EffectSwitch::Master => 0x14,
        };
        vec![[EFFECTS, note, PRESSED]]
    }

    /// Takes a message the app sent; remembers it when it is a light.
    pub fn receive(&mut self, message: &[u8]) {
        if let [status, note, value] = *message
            && (status & 0xF0 == 0x90 || status & 0xF0 == 0xB0)
        {
            self.lights.insert((status, note), value);
        }
    }

    fn lit(&self, status: u8, note: u8) -> bool {
        self.lights
            .get(&(status, note))
            .is_some_and(|value| *value > 0)
    }

    /// Whether the app has said anything about this light yet.
    pub fn was_told(&self, status: u8, note: u8) -> bool {
        self.lights.contains_key(&(status, note))
    }

    pub fn play_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x0B)
    }

    pub fn cue_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x0C)
    }

    pub fn sync_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x58)
    }

    pub fn headphone_cue_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x54)
    }

    pub fn loop_in_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x10)
    }

    pub fn loop_out_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x11)
    }

    pub fn reloop_lit(&self, side: Side) -> bool {
        self.lit(side.buttons(), 0x4D)
    }

    pub fn pad_lit(&self, side: Side, mode: PadMode, pad: u8) -> bool {
        self.lit(side.pads(), mode.first_note() + pad)
    }

    pub fn effect_lit(&self) -> bool {
        self.lit(EFFECTS, 0x47)
    }

    pub fn loaded_lit(&self, side: Side) -> bool {
        self.lit(0x9F, side.offset())
    }

    /// The channel's level lights, 0 to 127.
    pub fn level(&self, side: Side) -> u8 {
        self.lights.get(&(side.knobs(), 0x02)).copied().unwrap_or(0)
    }
}

fn browse_turn(number: u8, steps: i32) -> Vec<Message> {
    let step = if steps < 0 { 0x7F } else { 0x01 };
    (0..steps.unsigned_abs())
        .map(|_| [MIXER, number, step])
        .collect()
}
