//! The two decks and the mixer between them. Whoever holds the engine is the only one who
//! changes it: controls go in through `apply`, sound comes out of `render`, and `snapshot` says
//! how it stands.

use std::f32::consts::FRAC_PI_2;
use std::sync::Arc;

use super::control::{Band, Control, Deck, EffectChannel, Pad, Position, Seconds};
use super::equaliser::Equaliser;
use super::song::{Frame, SampleRate, Song};
use super::state::{BeatsPerMinute, DeckSnapshot, EffectSnapshot, EqualiserSnapshot, Snapshot};
use super::transport::Transport;

/// How much louder or quieter a sound is made, 1 leaving it as it is.
type Gain = f32;

/// The trim knob at its right end: +9 dB.
const MOST_TRIM: Gain = 2.818;

/// How long a moved fader takes to be heard in full, so that it does not click.
const GAIN_GLIDE: Seconds = 0.005;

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

/// A song's beats: evenly spaced from the first one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BeatGrid {
    pub bpm: BeatsPerMinute,
    pub first_beat: Seconds,
}

/// A song as it goes on a deck, with what the library knows about it.
pub struct LoadedSong {
    pub song: Arc<Song>,
    /// Where the deck stands after loading, which is also its cue point.
    pub start: Seconds,
    pub hot_cues: [Option<Seconds>; Pad::COUNT],
    pub grid: Option<BeatGrid>,
}

impl LoadedSong {
    /// A song the library knows nothing about, from its beginning.
    pub fn new(song: Arc<Song>) -> Self {
        Self {
            song,
            start: 0.0,
            hot_cues: [None; Pad::COUNT],
            grid: None,
        }
    }
}

struct Channel {
    transport: Transport,
    equaliser: Equaliser,
    equaliser_knobs: EqualiserSnapshot,
    trim: Position,
    fader: Position,
    /// What the knobs and faders ask for, and what is heard on the way there.
    wanted_gain: Gain,
    gain: Gain,
}

impl Channel {
    fn new(output_rate: SampleRate) -> Self {
        Self {
            transport: Transport::new(),
            equaliser: Equaliser::new(output_rate),
            equaliser_knobs: EqualiserSnapshot {
                low: Position::CENTER,
                mid: Position::CENTER,
                high: Position::CENTER,
            },
            trim: Position::CENTER,
            fader: Position::MAX,
            wanted_gain: 0.0,
            gain: 0.0,
        }
    }
}

pub struct Engine {
    output_rate: SampleRate,
    channels: [Channel; 2],
    crossfader: Position,
    glide: Gain,
}

impl Engine {
    pub fn new(output_rate: SampleRate) -> Self {
        #[allow(clippy::cast_possible_truncation)] // a fraction between 0 and 1
        let glide = (1.0 - (-1.0 / (GAIN_GLIDE * f64::from(output_rate))).exp()) as Gain;
        let mut engine = Self {
            output_rate,
            channels: [Channel::new(output_rate), Channel::new(output_rate)],
            crossfader: Position::CENTER,
            glide,
        };
        engine.set_gains();
        for channel in &mut engine.channels {
            channel.gain = channel.wanted_gain;
        }
        engine
    }

    fn set_gains(&mut self) {
        for deck in Deck::BOTH {
            let channel = &mut self.channels[deck.index()];
            channel.wanted_gain = trim_gain(channel.trim)
                * fader_gain(channel.fader)
                * crossfade_gain(deck, self.crossfader);
        }
    }

    /// Puts a song on a deck, stopped at its start. Gives back the song that was there, for the
    /// caller to let go of away from the sound card's thread.
    pub fn load(&mut self, deck: Deck, loaded: LoadedSong) -> Option<Arc<Song>> {
        self.channels[deck.index()]
            .transport
            .load(loaded.song, loaded.start)
    }

    pub fn apply(&mut self, control: Control) {
        match control {
            Control::Play { deck } => self.channels[deck.index()].transport.play_pause(),
            Control::Cue { deck, button } => self.channels[deck.index()].transport.cue(button),
            Control::Tempo { deck, position } => {
                self.channels[deck.index()].transport.tempo(position);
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
            Control::Filter { .. }
            | Control::HeadphoneCue { .. }
            | Control::JogTouch { .. }
            | Control::JogTurn { .. }
            | Control::Seek { .. }
            | Control::HotCue { .. }
            | Control::ClearHotCue { .. }
            | Control::LoopIn { .. }
            | Control::LoopOut { .. }
            | Control::LoopToggle { .. }
            | Control::BeatLoop { .. }
            | Control::LoopHalve { .. }
            | Control::LoopDouble { .. }
            | Control::BeatJump { .. }
            | Control::Sync { .. }
            | Control::KeyLock { .. }
            | Control::EffectToggle
            | Control::EffectDepth { .. }
            | Control::EffectBeats { .. }
            | Control::EffectChannel { .. } => {}
        }
        self.set_gains();
    }

    /// Fills `master` with what the main outputs play next and `headphones` with what the
    /// headphone outputs do. Both are as long as each other.
    pub fn render(&mut self, master: &mut [Frame], headphones: &mut [Frame]) {
        for (out, cue) in master.iter_mut().zip(headphones.iter_mut()) {
            *out = [0.0; 2];
            *cue = [0.0; 2];
            for channel in &mut self.channels {
                channel.gain += (channel.wanted_gain - channel.gain) * self.glide;
                let frame = channel.transport.next_frame(self.output_rate);
                let frame = channel.equaliser.process(frame);
                out[0] += frame[0] * channel.gain;
                out[1] += frame[1] * channel.gain;
            }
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
            tempo: transport.tempo_slider(),
            bpm: None,
            hot_cues: [None; Pad::COUNT],
            loop_region: None,
            sync: false,
            key_lock: false,
            headphone_cue: false,
            level: 0.0,
            trim: channel.trim,
            fader: channel.fader,
            filter: Position::CENTER,
            equaliser: channel.equaliser_knobs,
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            decks: [self.deck(Deck::One), self.deck(Deck::Two)],
            crossfader: self.crossfader,
            master_level: [0.0; 2],
            effect: EffectSnapshot {
                on: false,
                depth: Position::CENTER,
                beats: 1.0,
                channel: EffectChannel::Master,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::control::{Band, Button};
    use super::*;

    const RATE: SampleRate = 1000;

    /// A song whose every frame says where it is: left counts up from 0, right is always 1.
    fn ramp(rate: SampleRate, seconds: u32) -> Arc<Song> {
        let frames = std::iter::successors(Some(0.0_f32), |n| Some(n + 1.0))
            .take((rate * seconds) as usize)
            .map(|n| [n, 1.0])
            .collect();
        Arc::new(Song::new(rate, frames))
    }

    /// An engine with deck one alone on the master at the song's own level.
    fn deck_one_alone() -> Engine {
        let mut engine = Engine::new(RATE);
        engine.apply(Control::Crossfader {
            position: Position::MIN,
        });
        engine.load(
            Deck::One,
            LoadedSong {
                start: 0.0,
                ..LoadedSong::new(ramp(RATE, 10))
            },
        );
        let mut settle = vec![[0.0; 2]; RATE as usize];
        engine.render(&mut settle.clone(), &mut settle);
        engine
    }

    fn render(engine: &mut Engine, frames: usize) -> Vec<Frame> {
        let mut master = vec![[0.0; 2]; frames];
        engine.render(&mut master, &mut vec![[0.0; 2]; frames]);
        master
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-3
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
            assert!(near(f64::from(frame[0]), expected), "{expected}: {frame:?}");
            assert!(near(f64::from(frame[1]), 1.0), "{expected}: {frame:?}");
            expected += 1.0;
        }
        assert!(near(engine.deck(Deck::One).position, 0.1));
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
            let position = engine.deck(Deck::One).position;
            assert!(near(position, seconds), "{slider:?}: {position}");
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
        assert!(near(engine.deck(Deck::One).position, 1.0));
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
        let before = engine.load(
            Deck::One,
            LoadedSong {
                start: 4.0,
                ..LoadedSong::new(ramp(RATE, 10))
            },
        );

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

        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Pressed,
        });
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Released,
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
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Pressed,
        });
        engine.apply(Control::Cue {
            deck: Deck::One,
            button: Button::Released,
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
        let cases = [
            ("as loaded", vec![], 1.0),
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
                2.818,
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
                0.25,
            ),
            (
                "crossfader centre",
                vec![Control::Crossfader { position: half }],
                0.707,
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
                1.0,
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
            heard[0][1] > 0.5,
            "first frame after the move: {}",
            heard[0][1]
        );
        assert!(
            heard[99][1] < 0.01,
            "a tenth of a second later: {}",
            heard[99][1]
        );
    }

    #[test]
    fn both_decks_are_heard_together_at_the_centre() {
        let mut engine = Engine::new(RATE);
        engine.load(
            Deck::One,
            LoadedSong {
                start: 0.0,
                ..LoadedSong::new(ramp(RATE, 10))
            },
        );
        engine.load(
            Deck::Two,
            LoadedSong {
                start: 0.0,
                ..LoadedSong::new(ramp(RATE, 10))
            },
        );
        engine.apply(Control::Play { deck: Deck::One });
        engine.apply(Control::Play { deck: Deck::Two });
        let heard = render(&mut engine, 10);
        assert!(near(f64::from(heard[9][1]), 2.0 * 0.707));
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
        assert!(near(f64::from(heard[heard.len() - 1][1]), 0.05));
    }
}
