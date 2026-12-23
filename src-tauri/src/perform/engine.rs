//! The two decks and the mixer between them. Whoever holds the engine is the only one who
//! changes it: controls go in through `apply`, sound comes out of `render`, and `snapshot` says
//! how it stands.
//!
//! The engine runs on the sound card's thread, so `apply` and `render` never wait, allocate or
//! touch a file: everything they need is made in `new` or comes in with a `LoadedSong`.
//!
//! A channel goes: deck, trim, equaliser, filter, echo (when it is on that channel), then the
//! meter and the headphones, then the channel fader and the crossfader into the master. The
//! master goes through the echo (when it is on the master), then the limiter.

use std::f32::consts::FRAC_PI_2;
use std::sync::Arc;

use super::control::{Band, Control, Deck, EffectChannel, Pad, Position, Seconds};
use super::echo::Echo;
use super::equaliser::Equaliser;
use super::filter::ChannelFilter;
use super::levels::{Limiter, PeakMeter};
use super::song::{Frame, SampleRate, Song};
use super::state::{
    BeatsPerMinute, DeckSnapshot, EqualiserSnapshot, LoopSnapshot, Snapshot, Speed,
};
use super::transport::{TEMPO_WITHOUT_GRID, Transport};

/// How much louder or quieter a sound is made, 1 leaving it as it is.
type Gain = f32;

/// The trim knob at its right end: +9 dB.
const MOST_TRIM: Gain = 2.818;

/// How long a moved fader takes to be heard in full, so that it does not click.
const GAIN_GLIDE: Seconds = 0.005;

/// SYNC plays a song at half or double the other's tempo rather than this much faster or
/// slower than its own: a song at 87 BPM synced to one at 174 plays at its own speed.
const SYNC_HALVES_ABOVE: Speed = 1.5;
const SYNC_DOUBLES_BELOW: Speed = 0.75;

/// Silent at the left, the song's own level at the centre, +9 dB at the right.
fn trim_gain(knob: Position) -> Gain {
    let from_center = knob.get() * 2.0 - 1.0;
    if from_center < 0.0 {
        1.0 + from_center
    } else {
        MOST_TRIM.powf(from_center)
    }
}

/// Quieter faster than the fader moves, as the ear hears it: half way is a quarter.
fn fader_gain(fader: Position) -> Gain {
    fader.get() * fader.get()
}

/// A crossfade that keeps the two decks together as loud all the way across.
fn crossfade_gain(deck: Deck, crossfader: Position) -> Gain {
    let angle = crossfader.get() * FRAC_PI_2;
    match deck {
        Deck::One => angle.cos(),
        Deck::Two => angle.sin(),
    }
}

/// The deck an effect on a channel is on; none for the master.
fn effect_deck(channel: EffectChannel) -> Option<Deck> {
    match channel {
        EffectChannel::One => Some(Deck::One),
        EffectChannel::Two => Some(Deck::Two),
        EffectChannel::Master => None,
    }
}

fn scaled(frame: Frame, gain: Gain) -> Frame {
    [frame[0] * gain, frame[1] * gain]
}

/// A song's beats: evenly spaced from the first one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BeatGrid {
    pub bpm: BeatsPerMinute,
    pub first_beat: Seconds,
}

impl BeatGrid {
    /// How many beats from the first one `place` is, with the part of a beat.
    fn beats_at(self, place: Seconds) -> f64 {
        (place - self.first_beat) * self.bpm / 60.0
    }
}

/// A song as it goes on a deck, with what the library knows about it.
pub struct LoadedSong {
    pub song: Arc<Song>,
    /// Where the deck stands after loading, which is also its cue point unless `resumed` says
    /// otherwise.
    pub start: Seconds,
    pub hot_cues: [Option<Seconds>; Pad::COUNT],
    pub grid: Option<BeatGrid>,
    /// How the deck stood on the engine it moves from, when the decks move to another sound
    /// card; none for a song put on a deck.
    pub resumed: Option<Resumed>,
}

/// What a deck kept of its song on the engine it moves from, besides where it was.
#[derive(Debug, Clone, Copy)]
pub struct Resumed {
    pub cue_point: Seconds,
    pub loop_region: Option<LoopSnapshot>,
    /// Which can differ from the slider's after SYNC went off.
    pub speed: Speed,
}

impl LoadedSong {
    /// A song the library knows nothing about, from its beginning.
    pub fn new(song: Arc<Song>) -> Self {
        Self {
            song,
            start: 0.0,
            hot_cues: [None; Pad::COUNT],
            grid: None,
            resumed: None,
        }
    }
}

/// A gain that glides to where it is wanted instead of jumping there.
#[derive(Clone, Copy)]
struct Gliding {
    wanted: Gain,
    heard: Gain,
}

impl Gliding {
    fn at(gain: Gain) -> Self {
        Self {
            wanted: gain,
            heard: gain,
        }
    }

    fn next(&mut self, glide: Gain) -> Gain {
        self.heard += (self.wanted - self.heard) * glide;
        self.heard
    }
}

struct Channel {
    transport: Transport,
    equaliser: Equaliser,
    equaliser_knobs: EqualiserSnapshot,
    filter: ChannelFilter,
    trim: Position,
    fader: Position,
    sync: bool,
    headphone_cue: bool,
    /// The trim knob, before the equaliser.
    trim_gain: Gliding,
    /// The channel fader and the crossfader, after the meter and the headphones.
    mix_gain: Gliding,
    meter: PeakMeter,
}

impl Channel {
    fn new(output_rate: SampleRate) -> Self {
        Self {
            transport: Transport::new(output_rate),
            equaliser: Equaliser::new(output_rate),
            equaliser_knobs: EqualiserSnapshot {
                low: Position::CENTER,
                mid: Position::CENTER,
                high: Position::CENTER,
            },
            filter: ChannelFilter::new(output_rate),
            trim: Position::CENTER,
            fader: Position::MAX,
            sync: false,
            headphone_cue: false,
            trim_gain: Gliding::at(0.0),
            mix_gain: Gliding::at(0.0),
            meter: PeakMeter::new(output_rate),
        }
    }
}

pub struct Engine {
    channels: [Channel; 2],
    crossfader: Position,
    glide: Gain,
    echo: Echo,
    master_limiter: Limiter,
    headphone_limiter: Limiter,
    master_meters: [PeakMeter; 2],
    /// The deck the other follows when both are synced: the last one whose slider moved, or
    /// the one that was synced first.
    sync_leader: Deck,
}

impl Engine {
    pub fn new(output_rate: SampleRate) -> Self {
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let glide = (1.0 - (-1.0 / (GAIN_GLIDE * f64::from(output_rate))).exp()) as Gain;
        let mut engine = Self {
            channels: [Channel::new(output_rate), Channel::new(output_rate)],
            crossfader: Position::CENTER,
            glide,
            echo: Echo::new(output_rate),
            master_limiter: Limiter::new(output_rate),
            headphone_limiter: Limiter::new(output_rate),
            master_meters: [PeakMeter::new(output_rate), PeakMeter::new(output_rate)],
            sync_leader: Deck::One,
        };
        engine.set_gains();
        for channel in &mut engine.channels {
            channel.trim_gain = Gliding::at(channel.trim_gain.wanted);
            channel.mix_gain = Gliding::at(channel.mix_gain.wanted);
        }
        engine
    }

    fn set_gains(&mut self) {
        for deck in Deck::BOTH {
            let channel = &mut self.channels[deck.index()];
            channel.trim_gain.wanted = trim_gain(channel.trim);
            channel.mix_gain.wanted =
                fader_gain(channel.fader) * crossfade_gain(deck, self.crossfader);
        }
    }

    /// Puts a song on a deck, stopped at its start. Gives back the song that was there, for the
    /// caller to let go of away from the sound card's thread.
    pub fn load(&mut self, deck: Deck, loaded: LoadedSong) -> Option<Arc<Song>> {
        let before = self.channels[deck.index()].transport.load(loaded);
        self.follow_sync();
        before
    }

    pub fn apply(&mut self, control: Control) {
        match control {
            Control::Play { deck } => self.transport(deck).play_pause(),
            Control::Cue { deck, button } => self.transport(deck).cue(button),
            Control::Tempo { deck, position } => {
                self.transport(deck).tempo(position);
                if self.channels[deck.index()].sync && self.channels[deck.other().index()].sync {
                    self.sync_leader = deck;
                }
            }
            Control::Trim { deck, position } => self.channels[deck.index()].trim = position,
            Control::Equaliser {
                deck,
                band,
                position,
            } => {
                let channel = &mut self.channels[deck.index()];
                channel.equaliser.turn(band, position);
                match band {
                    Band::Low => channel.equaliser_knobs.low = position,
                    Band::Mid => channel.equaliser_knobs.mid = position,
                    Band::High => channel.equaliser_knobs.high = position,
                }
            }
            Control::ChannelFader { deck, position } => {
                self.channels[deck.index()].fader = position;
            }
            Control::Crossfader { position } => self.crossfader = position,
            Control::Filter { deck, position } => self.channels[deck.index()].filter.turn(position),
            Control::HeadphoneCue { deck } => {
                let channel = &mut self.channels[deck.index()];
                channel.headphone_cue = !channel.headphone_cue;
            }
            Control::JogTouch { deck, button } => self.transport(deck).jog_touch(button),
            Control::JogTurn {
                deck,
                surface,
                ticks,
            } => self.transport(deck).jog_turn(surface, ticks),
            Control::Seek { deck, position } => self.transport(deck).seek(position),
            Control::HotCue { deck, pad, button } => self.transport(deck).hot_cue(pad, button),
            Control::ClearHotCue { deck, pad } => self.transport(deck).clear_hot_cue(pad),
            Control::LoopIn { deck } => self.transport(deck).loop_in(),
            Control::LoopOut { deck } => self.transport(deck).loop_out(),
            Control::LoopToggle { deck } => self.transport(deck).loop_toggle(),
            Control::BeatLoop { deck, beats } => self.transport(deck).beat_loop(beats),
            Control::LoopHalve { deck } => self.transport(deck).resize_loop(0.5),
            Control::LoopDouble { deck } => self.transport(deck).resize_loop(2.0),
            Control::BeatJump { deck, beats } => self.transport(deck).beat_jump(beats),
            Control::Sync { deck } => self.toggle_sync(deck),
            Control::KeyLock { deck } => self.transport(deck).toggle_key_lock(),
            Control::EffectToggle => self.echo.toggle(),
            Control::EffectDepth { position } => self.echo.set_depth(position),
            Control::EffectBeats { steps } => self.echo.step_length(steps),
            Control::EffectChannel { channel } => self.echo.set_channel(channel),
        }
        self.follow_sync();
        self.set_gains();
    }

    fn transport(&mut self, deck: Deck) -> &mut Transport {
        &mut self.channels[deck.index()].transport
    }

    fn toggle_sync(&mut self, deck: Deck) {
        let channel = &mut self.channels[deck.index()];
        channel.sync = !channel.sync;
        if channel.sync {
            self.sync_leader = deck.other();
            self.match_tempo(deck);
            self.line_up_beats(deck);
        }
    }

    /// The synced deck takes its leader's tempo, unless it is playing and the leader is not:
    /// a stopped deck's slider does not move a song that is being heard.
    fn follow_sync(&mut self) {
        let leader = match (self.channels[0].sync, self.channels[1].sync) {
            (true, true) => self.sync_leader,
            (true, false) => Deck::Two,
            (false, true) => Deck::One,
            (false, false) => return,
        };
        let follower = leader.other();
        if self.channels[follower.index()].transport.is_playing()
            && !self.channels[leader.index()].transport.is_playing()
        {
            return;
        }
        self.match_tempo(follower);
    }

    /// Sets the speed that makes `deck`'s tempo the other deck's, when both have a beat grid.
    fn match_tempo(&mut self, deck: Deck) {
        let other = &self.channels[deck.other().index()].transport;
        let own = &self.channels[deck.index()].transport;
        let (Some(wanted), Some(grid)) = (other.bpm(), own.grid()) else {
            return;
        };
        let mut speed = wanted / grid.bpm;
        if speed > SYNC_HALVES_ABOVE {
            speed /= 2.0;
        } else if speed < SYNC_DOUBLES_BELOW {
            speed *= 2.0;
        }
        self.transport(deck).set_speed(speed);
    }

    /// Moves `deck` at most half a beat so its beats fall with the other deck's, when the other
    /// is playing and both have a beat grid.
    fn line_up_beats(&mut self, deck: Deck) {
        let other = &self.channels[deck.other().index()].transport;
        let own = &self.channels[deck.index()].transport;
        let (Some(other_grid), Some(own_grid)) = (other.grid(), own.grid()) else {
            return;
        };
        if !other.is_playing() {
            return;
        }
        let other_beat = other_grid.beats_at(other.position());
        let own_beat = own_grid.beats_at(own.position());
        let apart = other_beat.fract() - own_beat.fract();
        let shortest = apart - apart.round();
        self.transport(deck).beat_jump(shortest);
    }

    /// The tempo the echo counts its beats in: its deck's, or on the master the deck that is
    /// heard most; 120 BPM for a song without a beat grid.
    fn echo_tempo(&self) -> BeatsPerMinute {
        let deck = effect_deck(self.echo.channel()).unwrap_or_else(|| {
            let heard = |deck: Deck| {
                let channel = &self.channels[deck.index()];
                (
                    channel.transport.is_playing(),
                    channel.meter.level() * channel.mix_gain.heard,
                )
            };
            let (one, two) = (heard(Deck::One), heard(Deck::Two));
            if two.0 && !one.0 || two.0 == one.0 && two.1 > one.1 {
                Deck::Two
            } else {
                Deck::One
            }
        });
        self.channels[deck.index()]
            .transport
            .bpm()
            .unwrap_or(TEMPO_WITHOUT_GRID)
    }

    /// Fills `master` with what the main outputs play next and `headphones` with what the
    /// headphone outputs do: the decks whose CUE is on, before their faders. Both are as long
    /// as each other; past the shorter one nothing is written.
    pub fn render(&mut self, master: &mut [Frame], headphones: &mut [Frame]) {
        let echo_tempo = self.echo_tempo();
        self.echo.set_tempo(echo_tempo);
        let echo_on = effect_deck(self.echo.channel());
        for (out, cue) in master.iter_mut().zip(headphones.iter_mut()) {
            let mut mix = [0.0; 2];
            let mut phones = [0.0; 2];
            for (deck, channel) in Deck::BOTH.into_iter().zip(&mut self.channels) {
                let trim = channel.trim_gain.next(self.glide);
                let fader = channel.mix_gain.next(self.glide);
                let frame = scaled(channel.transport.next_frame(), trim);
                let frame = channel.filter.process(channel.equaliser.process(frame));
                let frame = if echo_on == Some(deck) {
                    self.echo.process(frame)
                } else {
                    frame
                };
                channel.meter.take(frame[0].abs().max(frame[1].abs()));
                if channel.headphone_cue {
                    phones = [phones[0] + frame[0], phones[1] + frame[1]];
                }
                mix = [mix[0] + frame[0] * fader, mix[1] + frame[1] * fader];
            }
            if echo_on.is_none() {
                mix = self.echo.process(mix);
            }
            *out = self.master_limiter.process(mix);
            self.master_meters[0].take(out[0]);
            self.master_meters[1].take(out[1]);
            *cue = self.headphone_limiter.process(phones);
        }
    }

    pub fn deck(&self, deck: Deck) -> DeckSnapshot {
        let channel = &self.channels[deck.index()];
        let transport = &channel.transport;
        DeckSnapshot {
            loaded: transport.is_loaded(),
            playing: transport.is_playing(),
            position: transport.position(),
            length: transport.length(),
            cue_point: transport.cue_point(),
            speed: transport.speed(),
            moving: transport.moving(),
            scratching: transport.is_scratching(),
            tempo: transport.tempo_slider(),
            bpm: transport.bpm(),
            hot_cues: transport.hot_cues(),
            loop_region: transport.loop_region(),
            sync: channel.sync,
            key_lock: transport.key_lock(),
            headphone_cue: channel.headphone_cue,
            level: channel.meter.level(),
            trim: channel.trim,
            fader: channel.fader,
            filter: channel.filter.knob(),
            equaliser: channel.equaliser_knobs,
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            decks: [self.deck(Deck::One), self.deck(Deck::Two)],
            crossfader: self.crossfader,
            master_level: [self.master_meters[0].level(), self.master_meters[1].level()],
            effect: self.echo.snapshot(),
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use std::f64::consts::TAU;

    use super::super::control::{Band, Beats, Button, JogSurface};
    use super::*;

    const RATE: SampleRate = 1000;

    /// The ramp's left side counts frames in steps small enough to stay under the limiter's
    /// ceiling for the songs the tests play, and exact in a float.
    const RAMP_STEP: f32 = 1.0 / 16384.0;
    /// The ramp's right side, a steady level.
    const RAMP_RIGHT: f32 = 0.25;

    /// A song whose every frame says where it is: the left side counts up from 0 in
    /// `RAMP_STEP`s, the right is always `RAMP_RIGHT`.
    fn ramp(rate: SampleRate, seconds: u32) -> Arc<Song> {
        let frames = std::iter::successors(Some(0.0_f32), |n| Some(n + RAMP_STEP))
            .take((rate * seconds) as usize)
            .map(|n| [n, RAMP_RIGHT])
            .collect();
        Arc::new(Song::new(rate, frames))
    }

    /// Which frame of the ramp a frame heard at the song's own level is.
    fn frame_number(frame: Frame) -> f64 {
        f64::from(frame[0] / RAMP_STEP)
    }

    /// A song at one level on both sides.
    fn steady(level: f32, seconds: u32) -> Arc<Song> {
        Arc::new(Song::new(RATE, vec![[level; 2]; (RATE * seconds) as usize]))
    }

    /// A song that is a click of 0.5 at its start and then silence.
    fn click() -> Arc<Song> {
        let mut frames = vec![[0.0; 2]; (RATE * 5) as usize];
        frames[0] = [0.5; 2];
        Arc::new(Song::new(RATE, frames))
    }

    fn beat_grid(bpm: BeatsPerMinute, first_beat: Seconds) -> BeatGrid {
        BeatGrid { bpm, first_beat }
    }

    fn ramp_from(start: Seconds, grid: Option<BeatGrid>) -> LoadedSong {
        LoadedSong {
            start,
            grid,
            ..LoadedSong::new(ramp(RATE, 10))
        }
    }

    /// An engine with deck one alone on the master at the song's own level.
    fn deck_one_alone() -> Engine {
        deck_one_with(ramp_from(0.0, None))
    }

    fn deck_one_with(loaded: LoadedSong) -> Engine {
        let mut engine = Engine::new(RATE);
        engine.apply(Control::Crossfader {
            position: Position::MIN,
        });
        engine.load(Deck::One, loaded);
        render(&mut engine, RATE as usize);
        engine
    }

    fn render(engine: &mut Engine, frames: usize) -> Vec<Frame> {
        render_both(engine, frames).0
    }

    /// What the master and the headphones play next.
    fn render_both(engine: &mut Engine, frames: usize) -> (Vec<Frame>, Vec<Frame>) {
        let mut master = vec![[0.0; 2]; frames];
        let mut headphones = vec![[0.0; 2]; frames];
        engine.render(&mut master, &mut headphones);
        (master, headphones)
    }

    fn seconds(frames: Seconds) -> usize {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let frames = (frames * f64::from(RATE)).round() as usize;
        frames
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-3
    }

    fn position(engine: &Engine) -> Seconds {
        engine.deck(Deck::One).position
    }

    fn press(engine: &mut Engine, control: impl Fn(Button) -> Control) {
        engine.apply(control(Button::Pressed));
        engine.apply(control(Button::Released));
    }

    #[test]
    fn is_silent_until_play_then_plays_the_song_as_it_is() {
        let mut engine = deck_one_alone();
        assert!(
            render(&mut engine, 10)
                .iter()
                .all(|f| near(f64::from(f[0].abs() + f[1].abs()), 0.0))
        );

        engine.apply(Control::Play { deck: Deck::One });
        let heard = render(&mut engine, 100);

        let mut expected = 0.0;
        for frame in &heard {
            assert!(
                near(frame_number(*frame), expected),
                "{expected}: {frame:?}"
            );
            assert!(
                near(f64::from(frame[1]), f64::from(RAMP_RIGHT)),
                "{expected}: {frame:?}"
            );
            expected += 1.0;
        }
        assert!(near(position(&engine), 0.1));
    }

    #[test]
    fn play_again_stops_where_it_is() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 250);
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 250);

        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.position, 0.25));
    }

    #[test]
    fn the_tempo_slider_changes_how_far_a_second_goes() {
        let cases = [
            (Position::MIN, 0.92),
            (Position::CENTER, 1.0),
            (Position::MAX, 1.08),
        ];
        for (slider, seconds) in cases {
            let mut engine = deck_one_alone();
            engine.apply(Control::Tempo {
                deck: Deck::One,
                position: slider,
            });
            engine.apply(Control::Play { deck: Deck::One });
            render(&mut engine, RATE as usize);
            let deck = engine.deck(Deck::One);
            assert!(
                near(deck.position, seconds),
                "{slider:?}: {}",
                deck.position
            );
            assert!(
                near(deck.speed, seconds) && deck.tempo == slider,
                "{slider:?}"
            );
        }
    }

    #[test]
    fn a_song_recorded_at_another_rate_plays_at_its_own_speed() {
        let mut engine = Engine::new(RATE);
        engine.load(
            Deck::One,
            LoadedSong {
                start: 0.0,
                ..LoadedSong::new(ramp(RATE * 2, 10))
            },
        );
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, RATE as usize);
        assert!(near(position(&engine), 1.0));
    }

    #[test]
    fn a_song_stops_at_its_end() {
        let mut engine = Engine::new(RATE);
        engine.load(
            Deck::One,
            LoadedSong {
                start: 0.0,
                ..LoadedSong::new(ramp(RATE, 1))
            },
        );
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 2 * RATE as usize);

        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.position, deck.length));
    }

    #[test]
    fn a_song_loads_stopped_at_its_start_cue() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        let before = engine.load(Deck::One, ramp_from(4.0, None));

        let deck = engine.deck(Deck::One);
        assert!(before.is_some());
        assert!(!deck.playing);
        assert!(near(deck.position, 4.0) && near(deck.cue_point, 4.0));
    }

    #[test]
    fn a_deck_without_a_song_ignores_play_and_cue() {
        let mut engine = Engine::new(RATE);
        engine.apply(Control::Play { deck: Deck::One });
        engine.apply(Control::Cue {
            deck: Deck::Two,
            button: Button::Pressed,
        });
        assert!(!engine.deck(Deck::One).playing && !engine.deck(Deck::Two).playing);
    }

    #[test]
    fn cue_on_a_stopped_deck_away_from_the_cue_point_moves_the_cue_point() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 300);
        engine.apply(Control::Play { deck: Deck::One });

        press(&mut engine, |button| Control::Cue {
            deck: Deck::One,
            button,
        });

        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.cue_point, 0.3) && near(deck.position, 0.3));
    }

    #[test]
    fn cue_held_at_the_cue_point_plays_until_let_go_then_goes_back() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Pressed,
        });
        render(&mut engine, 300);
        assert!(engine.deck(Deck::One).playing);

        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Released,
        });

        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.position, 0.0));
    }

    #[test]
    fn play_while_cue_is_held_lets_the_song_go_on() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Pressed,
        });
        render(&mut engine, 300);
        engine.apply(Control::Play { deck: Deck::One });
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Released,
        });
        render(&mut engine, 100);

        let deck = engine.deck(Deck::One);
        assert!(deck.playing);
        assert!(near(deck.position, 0.4));
    }

    #[test]
    fn cue_on_a_playing_deck_goes_back_to_the_cue_point_and_stops() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 300);
        press(&mut engine, |button| Control::Cue {
            deck: Deck::One,
            button,
        });

        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.position, 0.0));
    }

    /// The level deck one's steady right side settles at on the master.
    fn settled_level(controls: &[Control]) -> f64 {
        let mut engine = deck_one_alone();
        for control in controls {
            engine.apply(*control);
        }
        engine.apply(Control::Play { deck: Deck::One });
        let heard = render(&mut engine, RATE as usize);
        f64::from(heard[heard.len() - 1][1])
    }

    #[test]
    fn trim_faders_and_crossfader_set_the_level() {
        let half = Position::new(0.5);
        let right = f64::from(RAMP_RIGHT);
        let cases = [
            ("as loaded", vec![], right),
            (
                "trim left",
                vec![Control::Trim {
                    deck: Deck::One,
                    position: Position::MIN,
                }],
                0.0,
            ),
            (
                "trim right",
                vec![Control::Trim {
                    deck: Deck::One,
                    position: Position::MAX,
                }],
                2.818 * right,
            ),
            (
                "fader down",
                vec![Control::ChannelFader {
                    deck: Deck::One,
                    position: Position::MIN,
                }],
                0.0,
            ),
            (
                "fader half",
                vec![Control::ChannelFader {
                    deck: Deck::One,
                    position: half,
                }],
                0.25 * right,
            ),
            (
                "crossfader centre",
                vec![Control::Crossfader { position: half }],
                0.707 * right,
            ),
            (
                "crossfader right",
                vec![Control::Crossfader {
                    position: Position::MAX,
                }],
                0.0,
            ),
            (
                "other deck's fader",
                vec![Control::ChannelFader {
                    deck: Deck::Two,
                    position: Position::MIN,
                }],
                right,
            ),
        ];
        for (name, controls, wanted) in cases {
            let level = settled_level(&controls);
            assert!(near(level, wanted), "{name}: {level}");
        }
    }

    #[test]
    fn a_moved_fader_glides_instead_of_jumping() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 10);
        engine.apply(Control::ChannelFader {
            deck: Deck::One,
            position: Position::MIN,
        });
        let heard = render(&mut engine, 100);

        assert!(
            heard[0][1] > 0.5 * RAMP_RIGHT,
            "first frame after the move: {}",
            heard[0][1]
        );
        assert!(
            heard[99][1] < 0.01 * RAMP_RIGHT,
            "a tenth of a second later: {}",
            heard[99][1]
        );
    }

    /// An engine with the ramp on both decks, both playing, crossfader in the centre.
    fn both_decks_playing() -> Engine {
        let mut engine = Engine::new(RATE);
        engine.load(Deck::One, ramp_from(0.0, None));
        engine.load(Deck::Two, ramp_from(0.0, None));
        engine.apply(Control::Play { deck: Deck::One });
        engine.apply(Control::Play { deck: Deck::Two });
        engine
    }

    #[test]
    fn both_decks_are_heard_together_at_the_centre() {
        let mut engine = both_decks_playing();
        let heard = render(&mut engine, 10);
        assert!(near(
            f64::from(heard[9][1]),
            2.0 * 0.707 * f64::from(RAMP_RIGHT)
        ));
    }

    #[test]
    fn the_equaliser_is_in_the_channel() {
        let mut engine = deck_one_alone();
        engine.apply(Control::Equaliser {
            deck: Deck::One,
            band: Band::Low,
            position: Position::MIN,
        });
        engine.apply(Control::Play { deck: Deck::One });
        let heard = render(&mut engine, RATE as usize);
        // The right side is a steady level, which is all bass: cut by 26 dB.
        assert!(near(
            f64::from(heard[heard.len() - 1][1]),
            0.05 * f64::from(RAMP_RIGHT)
        ));
        assert_eq!(engine.deck(Deck::One).equaliser.low, Position::MIN);
    }

    #[test]
    fn seek_goes_to_a_place_in_the_song_and_no_further_than_its_ends() {
        let cases = [
            (2.5, 2.5),
            (0.0, 0.0),
            (-1.0, 0.0),
            (99.0, 10.0),
            (f64::NAN, 4.0),
        ];
        for (asked, reached) in cases {
            let mut engine = deck_one_with(ramp_from(4.0, None));
            engine.apply(Control::Seek {
                deck: Deck::One,
                position: asked,
            });
            assert!(near(position(&engine), reached), "{asked}");
        }
    }

    /// Turns deck one's jog wheel by `ticks` in ten even movements a hundredth of a second
    /// apart, as a hand does, and gives back what the master played meanwhile.
    fn turn_by_hand(engine: &mut Engine, surface: JogSurface, ticks: i32) -> Vec<Frame> {
        let mut heard = Vec::new();
        for _ in 0..10 {
            engine.apply(Control::JogTurn {
                deck: Deck::One,
                surface,
                ticks: ticks / 10,
            });
            heard.extend(render(engine, 10));
        }
        heard
    }

    fn touch(engine: &mut Engine, button: Button) {
        engine.apply(Control::JogTouch {
            deck: Deck::One,
            button,
        });
    }

    #[test]
    fn a_hand_on_the_jog_wheel_moves_the_song_like_a_record_and_is_heard() {
        // A turn of the wheel is 1.8 s of the song, as a record at 33⅓.
        let cases = [(720, 1.8), (360, 0.9), (-180, -0.45), (-720, -1.8)];
        for (ticks, moved) in cases {
            let mut engine = deck_one_with(ramp_from(5.0, None));
            touch(&mut engine, Button::Pressed);
            let heard = turn_by_hand(&mut engine, JogSurface::Top, ticks);
            render(&mut engine, RATE as usize);

            assert!(
                near(position(&engine) - 5.0, moved),
                "{ticks}: {}",
                position(&engine)
            );
            assert!(!engine.deck(Deck::One).playing, "{ticks}");
            let loudest = heard.iter().map(|f| f[1]).fold(0.0, f32::max);
            assert!(loudest > 0.9 * RAMP_RIGHT, "{ticks}: {loudest}");
        }
    }

    #[test]
    fn a_hand_holding_a_playing_record_stops_it_in_silence_and_letting_go_brings_it_back() {
        let mut engine = deck_one_with(ramp_from(5.0, None));
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 100);
        touch(&mut engine, Button::Pressed);
        let held = render(&mut engine, 300);
        let still = position(&engine);
        render(&mut engine, 100);

        assert!(engine.deck(Deck::One).playing);
        assert!(
            (still - 5.1).abs() < 0.02,
            "stopped where the hand came: {still}"
        );
        assert!(near(position(&engine), still), "held still");
        assert!(
            held[200..].iter().all(|f| f[1].abs() < 1e-6),
            "a held record is silent"
        );

        touch(&mut engine, Button::Released);
        render(&mut engine, RATE as usize / 2);
        let back = position(&engine);
        render(&mut engine, RATE as usize);
        assert!(
            near(position(&engine) - back, 1.0),
            "{}",
            position(&engine) - back
        );
    }

    #[test]
    fn the_page_is_told_how_fast_the_song_moves_whatever_moves_it() {
        let mut engine = deck_one_with(ramp_from(5.0, None));
        let told = |engine: &Engine| {
            let deck = engine.deck(Deck::One);
            (deck.moving, deck.scratching)
        };
        assert_eq!(told(&engine), (0.0, false), "stopped");
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 100);
        assert_eq!(told(&engine), (1.0, false), "playing");

        touch(&mut engine, Button::Pressed);
        render(&mut engine, 500);
        let (moving, scratching) = told(&engine);
        assert!(moving.abs() < 0.001 && scratching, "held: {moving}");
        assert!(engine.deck(Deck::One).playing);

        // Half a turn back in a tenth of a second, which the filter spreads out a little.
        turn_by_hand(&mut engine, JogSurface::Top, -360);
        let (moving, _) = told(&engine);
        assert!(moving < -2.0, "turned back: {moving}");

        touch(&mut engine, Button::Released);
        render(&mut engine, RATE as usize);
        assert_eq!(told(&engine), (1.0, false), "let go");
    }

    #[test]
    fn a_held_song_stays_where_it_is_sought_until_let_go() {
        let mut engine = deck_one_with(ramp_from(5.0, None));
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 100);
        touch(&mut engine, Button::Pressed);
        for place in [7.0, 6.5, 6.6] {
            engine.apply(Control::Seek {
                deck: Deck::One,
                position: place,
            });
            render(&mut engine, 200);
            assert!(near(position(&engine), place), "{place}");
        }
        touch(&mut engine, Button::Released);
        render(&mut engine, RATE as usize);
        assert!(position(&engine) > 7.4, "{}", position(&engine));
    }

    #[test]
    fn letting_go_of_a_stopped_record_leaves_it_where_the_hand_put_it() {
        let mut engine = deck_one_with(ramp_from(5.0, None));
        touch(&mut engine, Button::Pressed);
        turn_by_hand(&mut engine, JogSurface::Top, 360);
        touch(&mut engine, Button::Released);
        render(&mut engine, RATE as usize);
        let deck = engine.deck(Deck::One);
        assert!(!deck.playing);
        assert!(near(deck.position, 5.9), "{}", deck.position);
    }

    #[test]
    fn a_nudge_bends_a_playing_song_then_lets_it_go_back_to_its_tempo() {
        // Each tick of a nudge takes the song 0.25 s / 720 further.
        let cases = [
            (JogSurface::Side, 72, 0.025),
            (JogSurface::Side, -72, -0.025),
            (JogSurface::Top, 144, 0.05),
        ];
        for (surface, ticks, further) in cases {
            let mut engine = deck_one_with(ramp_from(5.0, None));
            engine.apply(Control::Play { deck: Deck::One });
            engine.apply(Control::JogTurn {
                deck: Deck::One,
                surface,
                ticks,
            });
            render(&mut engine, 50);
            let bent = position(&engine) - 5.0;
            render(&mut engine, RATE as usize);
            let settled = position(&engine);
            render(&mut engine, RATE as usize);

            assert!((bent - 0.05).abs() > 0.005, "{ticks}: bent by {bent}");
            assert!(near(settled - 5.0, 1.05 + further), "{ticks}: {settled}");
            assert!(
                near(position(&engine) - settled, 1.0),
                "{ticks}: back to tempo"
            );
            assert!(near(engine.deck(Deck::One).speed, 1.0));
        }
    }

    #[test]
    fn a_nudge_moves_a_stopped_song_slowly() {
        let cases = [
            (JogSurface::Side, 720, 0.45),
            (JogSurface::Top, -720, -0.45),
        ];
        for (surface, ticks, moved) in cases {
            let mut engine = deck_one_with(ramp_from(5.0, None));
            engine.apply(Control::JogTurn {
                deck: Deck::One,
                surface,
                ticks,
            });
            assert!(near(position(&engine) - 5.0, moved), "{ticks}");
            assert!(!engine.deck(Deck::One).playing);
        }
    }

    fn pad(number: u8) -> Pad {
        Pad::new(number).expect("a pad")
    }

    fn hot_cue(engine: &mut Engine, number: u8, button: Button) {
        engine.apply(Control::HotCue {
            deck: Deck::One,
            pad: pad(number),
            button,
        });
    }

    /// Deck one with a hot cue at 2 s on pad 3, and one that is no number on pad 4.
    fn with_a_hot_cue() -> Engine {
        let mut hot_cues = [None; Pad::COUNT];
        hot_cues[3] = Some(2.0);
        hot_cues[4] = Some(f64::NAN);
        deck_one_with(LoadedSong {
            hot_cues,
            ..ramp_from(0.0, None)
        })
    }

    #[test]
    fn hot_cues_come_with_the_song() {
        let engine = with_a_hot_cue();
        let mut wanted = [None; Pad::COUNT];
        wanted[3] = Some(2.0);
        assert_eq!(engine.deck(Deck::One).hot_cues, wanted);
    }

    #[test]
    fn an_empty_pad_takes_the_place_the_song_is_at_and_it_plays_on() {
        let mut engine = with_a_hot_cue();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 300);
        hot_cue(&mut engine, 2, Button::Pressed);
        hot_cue(&mut engine, 2, Button::Released);
        render(&mut engine, 100);

        let deck = engine.deck(Deck::One);
        assert_eq!(deck.hot_cues[2], Some(0.3));
        assert!(deck.playing && near(deck.position, 0.4));
    }

    #[test]
    fn a_set_pad_on_a_playing_deck_jumps_there_and_it_plays_on() {
        let mut engine = with_a_hot_cue();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 300);
        hot_cue(&mut engine, 3, Button::Pressed);
        let heard = render(&mut engine, 100);
        hot_cue(&mut engine, 3, Button::Released);
        render(&mut engine, 100);

        assert!(near(frame_number(heard[0]), 2000.0));
        let deck = engine.deck(Deck::One);
        assert!(deck.playing && near(deck.position, 2.2));
    }

    #[test]
    fn a_set_pad_held_on_a_stopped_deck_plays_until_let_go_then_goes_back() {
        let mut engine = with_a_hot_cue();
        hot_cue(&mut engine, 3, Button::Pressed);
        render(&mut engine, 200);
        let held = engine.deck(Deck::One);
        hot_cue(&mut engine, 3, Button::Released);

        assert!(held.playing && near(held.position, 2.2));
        let deck = engine.deck(Deck::One);
        assert!(!deck.playing && near(deck.position, 2.0));
    }

    #[test]
    fn play_while_a_pad_is_held_lets_the_song_go_on() {
        let mut engine = with_a_hot_cue();
        hot_cue(&mut engine, 3, Button::Pressed);
        render(&mut engine, 200);
        engine.apply(Control::Play { deck: Deck::One });
        hot_cue(&mut engine, 3, Button::Released);
        render(&mut engine, 100);

        let deck = engine.deck(Deck::One);
        assert!(deck.playing && near(deck.position, 2.3));
    }

    #[test]
    fn a_cleared_pad_is_empty_and_then_takes_a_new_place() {
        let mut engine = with_a_hot_cue();
        engine.apply(Control::ClearHotCue {
            deck: Deck::One,
            pad: pad(3),
        });
        assert_eq!(engine.deck(Deck::One).hot_cues[3], None);

        engine.apply(Control::Seek {
            deck: Deck::One,
            position: 6.0,
        });
        hot_cue(&mut engine, 3, Button::Pressed);
        assert_eq!(engine.deck(Deck::One).hot_cues[3], Some(6.0));
    }

    /// Deck one playing from 0.1 s in a loop to 0.2 s made with LOOP IN and LOOP OUT.
    fn in_a_manual_loop() -> Engine {
        let mut engine = deck_one_alone();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 100);
        engine.apply(Control::LoopIn { deck: Deck::One });
        render(&mut engine, 100);
        engine.apply(Control::LoopOut { deck: Deck::One });
        engine
    }

    #[test]
    fn a_loop_goes_back_to_its_start_after_its_last_frame() {
        let mut engine = in_a_manual_loop();
        let heard = render(&mut engine, 250);

        for (n, frame) in heard.iter().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let wanted = 100.0 + (n % 100) as f64;
            assert!(
                near(frame_number(*frame), wanted),
                "{n}: {}",
                frame_number(*frame)
            );
        }
        let looping = engine.deck(Deck::One).loop_region.expect("a loop");
        assert!(looping.active && near(looping.start, 0.1) && near(looping.end, 0.2));
    }

    #[test]
    fn loop_toggle_leaves_the_loop_then_goes_back_to_its_start() {
        let mut engine = in_a_manual_loop();
        engine.apply(Control::LoopToggle { deck: Deck::One });
        render(&mut engine, 200);
        let left = engine.deck(Deck::One);
        assert!(near(left.position, 0.3), "{}", left.position);
        assert!(left.loop_region.is_some_and(|looping| !looping.active));

        engine.apply(Control::LoopToggle { deck: Deck::One });
        let back = engine.deck(Deck::One);
        assert!(near(back.position, 0.1));
        assert!(back.loop_region.is_some_and(|looping| looping.active));
    }

    #[test]
    fn a_jump_out_of_a_loop_leaves_it() {
        let mut engine = in_a_manual_loop();
        engine.apply(Control::Seek {
            deck: Deck::One,
            position: 3.0,
        });
        render(&mut engine, 100);
        let deck = engine.deck(Deck::One);
        assert!(near(deck.position, 3.1));
        assert!(deck.loop_region.is_some_and(|looping| !looping.active));
    }

    #[test]
    fn a_beat_loop_is_as_long_as_its_beats_on_the_grid() {
        // (grid, beats, seconds long)
        let cases = [
            (Some(beat_grid(120.0, 0.0)), 4.0, 2.0),
            (Some(beat_grid(100.0, 0.3)), 1.0, 0.6),
            (Some(beat_grid(128.0, 0.0)), 0.5, 0.234_375),
            (None, 2.0, 1.0),
            (Some(beat_grid(120.0, 0.0)), 0.0, 0.0),
            (Some(beat_grid(120.0, 0.0)), -1.0, 0.0),
        ];
        for (grid, beats, long) in cases {
            let mut engine = deck_one_with(ramp_from(1.0, grid));
            engine.apply(Control::BeatLoop {
                deck: Deck::One,
                beats,
            });
            let looping = engine.deck(Deck::One).loop_region;
            let length = looping.map_or(0.0, |looping| looping.end - looping.start);
            assert!(near(length, long), "{grid:?} {beats}: {length}");
            assert!(looping.is_none_or(|looping| near(looping.start, 1.0)));
        }
    }

    /// Deck one with a loop of four beats at 120 BPM from 1 s to 3 s.
    fn in_a_beat_loop() -> Engine {
        let mut engine = deck_one_with(ramp_from(1.0, Some(beat_grid(120.0, 0.0))));
        engine.apply(Control::BeatLoop {
            deck: Deck::One,
            beats: 4.0,
        });
        engine
    }

    #[test]
    fn halving_and_doubling_a_loop_keeps_its_start() {
        let halve = Control::LoopHalve { deck: Deck::One };
        let double = Control::LoopDouble { deck: Deck::One };
        let cases = [
            (vec![halve], 2.0),
            (vec![halve, halve], 1.5),
            (vec![double], 5.0),
            (vec![double, double, halve], 5.0),
            (vec![double; 4], 10.0),
            // Halving stops at a hundredth of a second.
            (vec![halve; 12], 1.0 + 2.0 / 128.0),
        ];
        for (controls, end) in cases {
            let mut engine = in_a_beat_loop();
            for control in &controls {
                engine.apply(*control);
            }
            let looping = engine.deck(Deck::One).loop_region.expect("a loop");
            assert!(
                near(looping.start, 1.0) && near(looping.end, end),
                "{controls:?}: {looping:?}"
            );
        }
    }

    #[test]
    fn halving_a_loop_the_song_is_past_the_new_end_of_brings_it_inside() {
        let mut engine = in_a_beat_loop();
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 1500);
        engine.apply(Control::LoopHalve { deck: Deck::One });
        assert!(near(position(&engine), 1.5), "{}", position(&engine));
    }

    #[test]
    fn a_beat_jump_goes_as_far_as_its_beats_on_the_grid() {
        let cases = [
            (Some(beat_grid(120.0, 0.0)), 4.0, 2.0),
            (Some(beat_grid(100.0, 0.0)), -1.0, -0.6),
            (None, 1.0, 0.5),
            (Some(beat_grid(120.0, 0.0)), -32.0, -5.0),
        ];
        for (grid, beats, moved) in cases {
            let mut engine = deck_one_with(ramp_from(5.0, grid));
            engine.apply(Control::BeatJump {
                deck: Deck::One,
                beats,
            });
            assert!(near(position(&engine) - 5.0, moved), "{grid:?} {beats}");
        }
    }

    #[test]
    fn a_beat_jump_in_a_loop_goes_round_it_and_stays_in_it() {
        // The loop is 1 s to 3 s, four beats; the song is at its start.
        let cases: [(Beats, Seconds); 4] = [(1.0, 1.5), (4.0, 1.0), (5.0, 1.5), (-1.0, 2.5)];
        for (beats, reached) in cases {
            let mut engine = in_a_beat_loop();
            engine.apply(Control::BeatJump {
                deck: Deck::One,
                beats,
            });
            let deck = engine.deck(Deck::One);
            assert!(near(deck.position, reached), "{beats}: {}", deck.position);
            assert!(deck.loop_region.is_some_and(|looping| looping.active));
        }
    }

    /// Both decks playing, deck one's song at `one` BPM from 3.3 s, deck two's at `two` BPM
    /// from 2 s with its first beat at 0.1 s and its slider at `slider`.
    fn two_grids(one: BeatsPerMinute, two: BeatsPerMinute, slider: Position) -> Engine {
        let mut engine = Engine::new(RATE);
        engine.load(Deck::One, ramp_from(3.3, Some(beat_grid(one, 0.0))));
        engine.load(Deck::Two, ramp_from(2.0, Some(beat_grid(two, 0.1))));
        engine.apply(Control::Tempo {
            deck: Deck::Two,
            position: slider,
        });
        engine.apply(Control::Play { deck: Deck::One });
        engine.apply(Control::Play { deck: Deck::Two });
        engine
    }

    fn bpm(engine: &Engine, deck: Deck) -> BeatsPerMinute {
        engine.deck(deck).bpm.expect("a tempo")
    }

    #[test]
    fn every_deck_with_a_grid_says_its_tempo_at_its_speed() {
        let engine = two_grids(120.0, 125.0, Position::MAX);
        assert!(near(bpm(&engine, Deck::One), 120.0));
        assert!(near(bpm(&engine, Deck::Two), 135.0));
        assert_eq!(deck_one_alone().deck(Deck::One).bpm, None);
    }

    #[test]
    fn sync_takes_the_other_decks_tempo_and_follows_its_slider() {
        let mut engine = two_grids(120.0, 125.0, Position::MAX);
        engine.apply(Control::Sync { deck: Deck::One });
        assert!(engine.deck(Deck::One).sync);
        assert!(near(bpm(&engine, Deck::One), 135.0));

        engine.apply(Control::Tempo {
            deck: Deck::Two,
            position: Position::MIN,
        });
        assert!(near(bpm(&engine, Deck::One), 115.0));

        engine.apply(Control::Tempo {
            deck: Deck::One,
            position: Position::MAX,
        });
        assert!(
            near(bpm(&engine, Deck::One), 115.0),
            "the follower's slider waits"
        );

        engine.apply(Control::Sync { deck: Deck::One });
        engine.apply(Control::Tempo {
            deck: Deck::Two,
            position: Position::CENTER,
        });
        let deck = engine.deck(Deck::One);
        assert!(
            !deck.sync && near(bpm(&engine, Deck::One), 115.0),
            "off, it keeps its speed"
        );
    }

    #[test]
    fn sync_plays_a_song_at_half_or_double_time_rather_than_far_from_its_speed() {
        let cases = [
            (87.0, 174.0, 1.0),
            (170.0, 86.0, 86.0 * 2.0 / 170.0),
            (120.0, 128.0, 128.0 / 120.0),
        ];
        for (one, two, speed) in cases {
            let mut engine = two_grids(one, two, Position::CENTER);
            engine.apply(Control::Sync { deck: Deck::One });
            assert!(near(engine.deck(Deck::One).speed, speed), "{one} to {two}");
        }
    }

    #[test]
    fn sync_lines_the_beats_up_with_the_other_decks_nearest_beat() {
        let mut engine = two_grids(120.0, 128.0, Position::new(0.7));
        let before = position(&engine);
        engine.apply(Control::Sync { deck: Deck::One });
        assert!(
            (position(&engine) - before).abs() <= 0.25 + 1e-9,
            "at most half a beat"
        );
        render(&mut engine, RATE as usize);

        let beat = |deck: Deck, first_beat: Seconds, bpm: BeatsPerMinute| {
            BeatGrid { bpm, first_beat }.beats_at(engine.deck(deck).position)
        };
        let apart = beat(Deck::One, 0.0, 120.0).fract() - beat(Deck::Two, 0.1, 128.0).fract();
        assert!((apart - apart.round()).abs() < 0.01, "{apart}");
    }

    #[test]
    fn sync_without_a_grid_is_on_but_changes_nothing() {
        let mut engine = two_grids(120.0, 125.0, Position::MAX);
        engine.load(Deck::One, ramp_from(0.0, None));
        engine.apply(Control::Sync { deck: Deck::One });
        let deck = engine.deck(Deck::One);
        assert!(deck.sync && near(deck.speed, 1.0) && deck.bpm.is_none());
    }

    #[test]
    fn with_both_decks_synced_the_last_slider_moved_leads() {
        let mut engine = two_grids(120.0, 120.0, Position::CENTER);
        engine.apply(Control::Sync { deck: Deck::One });
        engine.apply(Control::Sync { deck: Deck::Two });
        engine.apply(Control::Tempo {
            deck: Deck::One,
            position: Position::MAX,
        });
        assert!(near(bpm(&engine, Deck::Two), 129.6));
        engine.apply(Control::Tempo {
            deck: Deck::Two,
            position: Position::MIN,
        });
        assert!(near(bpm(&engine, Deck::One), 110.4));
    }

    /// A sine of `hertz` at the sample rate `rate`.
    fn sine(rate: SampleRate, hertz: f64, seconds: u32) -> Arc<Song> {
        let frames = (0..rate * seconds)
            .map(|n| {
                #[allow(clippy::cast_possible_truncation)]
                let sample = (0.5 * (TAU * hertz * f64::from(n) / f64::from(rate)).sin()) as f32;
                [sample, sample]
            })
            .collect();
        Arc::new(Song::new(rate, frames))
    }

    /// The pitch of a steady tone, from how often it crosses zero.
    fn pitch(heard: &[Frame], rate: SampleRate) -> f64 {
        let crossings = heard
            .windows(2)
            .filter(|pair| (pair[0][0] < 0.0) != (pair[1][0] < 0.0))
            .count();
        #[allow(clippy::cast_precision_loss)]
        let pitch = crossings as f64 / 2.0 / (heard.len() as f64 / f64::from(rate));
        pitch
    }

    #[test]
    fn key_lock_keeps_the_pitch_while_the_tempo_changes_how_far_a_second_goes() {
        const KEY_LOCK_RATE: SampleRate = 8000;
        // (slider, key lock, pitch heard)
        let cases = [
            (Position::MAX, true, 440.0),
            (Position::MIN, true, 440.0),
            (Position::new(0.6), true, 440.0),
            (Position::MAX, false, 440.0 * 1.08),
            (Position::MIN, false, 440.0 * 0.92),
        ];
        for (slider, key_lock, wanted) in cases {
            let mut engine = Engine::new(KEY_LOCK_RATE);
            engine.apply(Control::Crossfader {
                position: Position::MIN,
            });
            engine.load(Deck::One, LoadedSong::new(sine(KEY_LOCK_RATE, 440.0, 3)));
            if key_lock {
                engine.apply(Control::KeyLock { deck: Deck::One });
            }
            engine.apply(Control::Tempo {
                deck: Deck::One,
                position: slider,
            });
            engine.apply(Control::Play { deck: Deck::One });
            let frames = KEY_LOCK_RATE as usize * 2;
            let mut master = vec![[0.0; 2]; frames];
            engine.render(&mut master, &mut vec![[0.0; 2]; frames]);

            let heard = pitch(&master[800..], KEY_LOCK_RATE);
            assert!(
                (heard / wanted - 1.0).abs() < 0.01,
                "{slider:?} {key_lock}: {heard} Hz"
            );
            // Grains that cancel where they overlap would dip the level.
            for block in master[800..].chunks(160) {
                let peak = block.iter().map(|f| f[0].abs()).fold(0.0, f32::max);
                assert!(
                    (0.45..=0.55).contains(&peak),
                    "{slider:?} {key_lock}: {peak}"
                );
            }
            let deck = engine.deck(Deck::One);
            assert_eq!(deck.key_lock, key_lock);
            assert!(
                near(deck.position, 2.0 * deck.speed),
                "{slider:?} {key_lock}: {}",
                deck.position
            );
        }
    }

    #[test]
    fn key_lock_at_the_songs_own_speed_plays_it_as_it_is() {
        let mut engine = deck_one_alone();
        engine.apply(Control::KeyLock { deck: Deck::One });
        engine.apply(Control::Play { deck: Deck::One });
        let heard = render(&mut engine, 100);
        for (n, frame) in heard.iter().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let wanted = n as f64;
            assert!(near(frame_number(*frame), wanted), "{n}");
        }
    }

    #[test]
    fn the_filter_is_in_the_channel_after_the_equaliser() {
        // The ramp's right side is a steady level: the low-pass keeps it, the high-pass takes
        // it away, the centre leaves it.
        let right = f64::from(RAMP_RIGHT);
        let cases = [
            (Position::MIN, right),
            (Position::CENTER, right),
            (Position::MAX, 0.0),
        ];
        for (knob, wanted) in cases {
            let level = settled_level(&[Control::Filter {
                deck: Deck::One,
                position: knob,
            }]);
            assert!(near(level, wanted), "{knob:?}: {level}");
        }
        let mut engine = deck_one_alone();
        engine.apply(Control::Filter {
            deck: Deck::One,
            position: Position::new(0.2),
        });
        assert_eq!(engine.deck(Deck::One).filter, Position::new(0.2));
    }

    /// The master after deck one plays a click with the echo on `channel` at full depth.
    fn echo_of_a_click(channel: EffectChannel, grid: Option<BeatGrid>) -> Vec<Frame> {
        let mut engine = deck_one_with(LoadedSong {
            grid,
            ..LoadedSong::new(click())
        });
        engine.apply(Control::EffectChannel { channel });
        engine.apply(Control::EffectDepth {
            position: Position::MAX,
        });
        engine.apply(Control::EffectToggle);
        render(&mut engine, RATE as usize);
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 1500)
    }

    #[test]
    fn the_echo_repeats_a_beat_later_on_its_channel() {
        // (where, grid, frames to the repeat or none)
        let cases = [
            (EffectChannel::Master, None, Some(500)),
            (EffectChannel::One, None, Some(500)),
            (EffectChannel::One, Some(beat_grid(100.0, 0.0)), Some(600)),
            (
                EffectChannel::Master,
                Some(beat_grid(150.0, 0.0)),
                Some(400),
            ),
            (EffectChannel::Two, None, None),
        ];
        for (channel, grid, repeat) in cases {
            let heard = echo_of_a_click(channel, grid);
            assert!(near(f64::from(heard[0][0]), 0.5), "{channel:?}");
            let loudest = heard[1..]
                .iter()
                .enumerate()
                .max_by(|a, b| a.1[0].total_cmp(&b.1[0]))
                .map(|(n, frame)| (n + 1, frame[0]));
            match repeat {
                Some(frames) => {
                    let (at, level) = loudest.expect("a repeat");
                    assert!(
                        at == frames && near(f64::from(level), 0.5),
                        "{channel:?}: {at} {level}"
                    );
                }
                None => assert!(
                    loudest.is_none_or(|(_, level)| level.abs() < 1e-6),
                    "{channel:?}"
                ),
            }
        }
    }

    #[test]
    fn the_effect_says_how_it_stands() {
        let mut engine = Engine::new(RATE);
        engine.apply(Control::EffectToggle);
        engine.apply(Control::EffectBeats { steps: -2 });
        engine.apply(Control::EffectDepth {
            position: Position::new(0.8),
        });
        engine.apply(Control::EffectChannel {
            channel: EffectChannel::Two,
        });
        let effect = engine.snapshot().effect;
        assert!(effect.on && near(effect.beats, 0.25));
        assert_eq!(
            (effect.depth, effect.channel),
            (Position::new(0.8), EffectChannel::Two)
        );
    }

    #[test]
    fn the_headphones_hear_the_cued_decks_before_their_faders() {
        let right = f64::from(RAMP_RIGHT);
        let cue_one = Control::HeadphoneCue { deck: Deck::One };
        let cue_two = Control::HeadphoneCue { deck: Deck::Two };
        let faders_down = [
            Control::ChannelFader {
                deck: Deck::One,
                position: Position::MIN,
            },
            Control::ChannelFader {
                deck: Deck::Two,
                position: Position::MIN,
            },
            Control::Crossfader {
                position: Position::MAX,
            },
        ];
        let trim_one_up = Control::Trim {
            deck: Deck::One,
            position: Position::MAX,
        };
        let cases = [
            ("nothing cued", vec![], 0.0),
            ("one cued", vec![cue_one], right),
            ("one cued and off again", vec![cue_one, cue_one], 0.0),
            ("both cued", vec![cue_one, cue_two], 2.0 * right),
            (
                "trim is before the headphones",
                vec![cue_one, trim_one_up],
                2.818 * right,
            ),
        ];
        for (name, controls, wanted) in cases {
            let mut engine = both_decks_playing();
            for control in faders_down.iter().chain(&controls) {
                engine.apply(*control);
            }
            let (master, headphones) = render_both(&mut engine, RATE as usize);
            let last = headphones[headphones.len() - 1];
            assert!(near(f64::from(last[1]), wanted), "{name}: {last:?}");
            assert!(
                master.last().is_some_and(|f| f[1].abs() < 1e-6),
                "{name}: master"
            );
            assert_eq!(
                engine.deck(Deck::One).headphone_cue,
                controls.iter().filter(|c| **c == cue_one).count() == 1,
                "{name}"
            );
        }
    }

    #[test]
    fn the_meters_show_each_channel_before_its_fader_and_the_master_and_fall_back() {
        let mut engine = deck_one_with(LoadedSong::new(steady(0.6, 5)));
        engine.apply(Control::ChannelFader {
            deck: Deck::One,
            position: Position::new(0.5),
        });
        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, RATE as usize);
        let playing = engine.snapshot();
        assert!(near(f64::from(playing.decks[0].level), 0.6));
        assert!(near(f64::from(playing.master_level[0]), 0.15));
        assert!(near(f64::from(playing.master_level[1]), 0.15));
        assert!(near(f64::from(playing.decks[1].level), 0.0));

        engine.apply(Control::Play { deck: Deck::One });
        render(&mut engine, 33);
        let soon = engine.snapshot().decks[0].level;
        render(&mut engine, 267);
        let later = engine.snapshot().decks[0].level;
        assert!(soon > 0.35, "a thirtieth of a second later: {soon}");
        assert!((0.05..0.07).contains(&later), "0.3 s later: {later}");
    }

    #[test]
    fn two_loud_decks_together_stay_under_the_ceiling_without_wrapping() {
        let mut engine = Engine::new(RATE);
        for deck in Deck::BOTH {
            engine.load(deck, LoadedSong::new(steady(0.9, 5)));
            engine.apply(Control::Trim {
                deck,
                position: Position::MAX,
            });
            engine.apply(Control::Play { deck });
        }
        let heard = render(&mut engine, RATE as usize);
        assert!(
            heard
                .iter()
                .flatten()
                .all(|sample| (0.0..=1.0).contains(sample))
        );
        assert!(near(f64::from(heard[heard.len() - 1][0]), 1.0));
    }

    /// Every control there is, with values that would do something on a deck with a song.
    fn every_control() -> Vec<Control> {
        let mut controls = Vec::new();
        for deck in Deck::BOTH {
            for button in [Button::Pressed, Button::Released] {
                controls.extend([
                    Control::Cue { deck, button },
                    Control::JogTouch { deck, button },
                    Control::HotCue {
                        deck,
                        pad: pad(0),
                        button,
                    },
                ]);
            }
            for surface in [JogSurface::Top, JogSurface::Side] {
                controls.push(Control::JogTurn {
                    deck,
                    surface,
                    ticks: 90,
                });
            }
            controls.extend([
                Control::Play { deck },
                Control::Tempo {
                    deck,
                    position: Position::MAX,
                },
                Control::Trim {
                    deck,
                    position: Position::MAX,
                },
                Control::Equaliser {
                    deck,
                    band: Band::High,
                    position: Position::MIN,
                },
                Control::ChannelFader {
                    deck,
                    position: Position::MAX,
                },
                Control::Filter {
                    deck,
                    position: Position::MIN,
                },
                Control::HeadphoneCue { deck },
                Control::Seek {
                    deck,
                    position: 1.0,
                },
                Control::ClearHotCue { deck, pad: pad(0) },
                Control::LoopIn { deck },
                Control::LoopOut { deck },
                Control::LoopToggle { deck },
                Control::BeatLoop { deck, beats: 4.0 },
                Control::LoopHalve { deck },
                Control::LoopDouble { deck },
                Control::BeatJump { deck, beats: 4.0 },
                Control::Sync { deck },
                Control::KeyLock { deck },
            ]);
        }
        controls.extend([
            Control::Crossfader {
                position: Position::MIN,
            },
            Control::EffectToggle,
            Control::EffectDepth {
                position: Position::MAX,
            },
            Control::EffectBeats { steps: 1 },
            Control::EffectChannel {
                channel: EffectChannel::One,
            },
        ]);
        controls
    }

    #[test]
    fn every_control_on_decks_without_songs_and_empty_buffers_is_harmless() {
        let mut engine = Engine::new(RATE);
        engine.render(&mut [], &mut []);
        for control in every_control() {
            engine.apply(control);
            engine.render(&mut [], &mut []);
            let (master, headphones) = render_both(&mut engine, 10);
            assert!(
                master
                    .iter()
                    .chain(&headphones)
                    .flatten()
                    .all(|sample| *sample == 0.0),
                "{control:?}"
            );
        }
        for deck in engine.snapshot().decks {
            assert!(!deck.loaded && !deck.playing && deck.loop_region.is_none());
            assert_eq!(deck.hot_cues, [None; Pad::COUNT]);
        }
    }

    #[test]
    fn every_control_on_a_playing_deck_keeps_the_sound_a_number() {
        let mut engine = both_decks_playing();
        for control in every_control() {
            engine.apply(control);
            let (master, headphones) = render_both(&mut engine, 50);
            assert!(
                master
                    .iter()
                    .chain(&headphones)
                    .flatten()
                    .all(|sample| sample.is_finite() && sample.abs() <= 1.0),
                "{control:?}"
            );
        }
    }
}
