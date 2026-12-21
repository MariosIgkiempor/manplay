//! A made-up DDJ-400 played by hand against the engine, without ports or a sound card: the
//! fake's messages go through the mapping into the engine, which plays into buffers, and what it
//! then says goes back through the mapping as lights on the fake.

#![allow(clippy::expect_used)] // test fixtures: panicking is the failure mode

use std::sync::Arc;

use super::control::{Action, Browse, Deck, Position};
use super::engine::{BeatGrid, Engine, LoadedSong};
use super::midi::fake_ddj400::{EqBand, FakeDdj400, Message, PadMode, Side};
use super::midi::{Mapping, Model, light_changes};
use super::song::{Frame, SampleRate, Song};
use super::state::Snapshot;

const RATE: SampleRate = 8000;
/// What a sound card asks for at a time.
const BLOCK: usize = 256;

/// A steady tone, as loud as `amplitude`, on both sides.
fn tone(seconds: u32, frequency: f32, amplitude: f32) -> Arc<Song> {
    #[allow(clippy::cast_precision_loss)] // a few seconds of frames
    let frames = (0..RATE * seconds)
        .map(|n| {
            let at = n as f32 / RATE as f32;
            let sample = (at * frequency * std::f32::consts::TAU).sin() * amplitude;
            [sample, sample]
        })
        .collect();
    Arc::new(Song::new(RATE, frames))
}

/// How loud a stretch of sound is, as the root of its mean square.
fn loudness(frames: &[Frame]) -> f32 {
    if frames.is_empty() {
        return 0.0;
    }
    #[allow(clippy::cast_precision_loss)] // a few seconds of frames
    let count = (frames.len() * 2) as f32;
    (frames
        .iter()
        .map(|[left, right]| left * left + right * right)
        .sum::<f32>()
        / count)
        .sqrt()
}

fn side(deck: Deck) -> Side {
    match deck {
        Deck::One => Side::Left,
        Deck::Two => Side::Right,
    }
}

/// A song on the page's list, with what the library knows of it.
struct ListedSong {
    song: Arc<Song>,
    grid: Option<BeatGrid>,
}

/// The controller, the page's list and the engine, wired as the app wires them.
struct Rig {
    fake: FakeDdj400,
    mapping: Mapping,
    engine: Engine,
    list: Vec<ListedSong>,
    highlighted: usize,
    /// What the controller's lights were last set from.
    shown: Option<Snapshot>,
    master: Vec<Frame>,
    headphones: Vec<Frame>,
}

impl Rig {
    fn new(list: Vec<ListedSong>) -> Self {
        let mut rig = Self {
            fake: FakeDdj400::new(),
            mapping: Mapping::new(Model::Ddj400),
            engine: Engine::new(RATE),
            list,
            highlighted: 0,
            shown: None,
            master: Vec::new(),
            headphones: Vec::new(),
        };
        rig.show();
        let positions = rig.fake.answer_positions();
        rig.hand(positions);
        rig
    }

    /// What the page does with the browse knob and LOAD.
    fn browse(&mut self, browse: Browse) {
        match browse {
            Browse::Turn { steps, .. } => {
                let last = i64::try_from(self.list.len()).expect("a short list") - 1;
                let moved =
                    i64::try_from(self.highlighted).expect("a short list") + i64::from(steps);
                self.highlighted = usize::try_from(moved.clamp(0, last)).expect("in the list");
            }
            Browse::Press => {}
            Browse::Load { deck } => {
                let listed = &self.list[self.highlighted];
                self.engine.load(
                    deck,
                    LoadedSong {
                        grid: listed.grid,
                        ..LoadedSong::new(Arc::clone(&listed.song))
                    },
                );
            }
        }
    }

    fn hand(&mut self, messages: Vec<Message>) {
        for message in messages {
            match self.mapping.read(&message) {
                Some(Action::Control(control)) => self.engine.apply(control),
                Some(Action::Browse(browse)) => self.browse(browse),
                None => {}
            }
        }
        self.show();
    }

    fn show(&mut self) {
        let now = self.engine.snapshot();
        for light in light_changes(Model::Ddj400, self.shown.as_ref(), &now) {
            self.fake.receive(&light.bytes());
        }
        self.shown = Some(now);
    }

    /// Plays for a while as a sound card would ask, keeping what was heard.
    fn play(&mut self, seconds: f64) {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a few seconds
        let frames = (seconds * f64::from(RATE)) as usize;
        self.master = vec![[0.0; 2]; frames];
        self.headphones = vec![[0.0; 2]; frames];
        for (master, headphones) in self
            .master
            .chunks_mut(BLOCK)
            .zip(self.headphones.chunks_mut(BLOCK))
        {
            self.engine.render(master, headphones);
        }
        self.show();
    }

    fn deck(&self, deck: Deck) -> super::state::DeckSnapshot {
        self.engine.snapshot().decks[deck.index()]
    }

    /// How loud the master was over the last tenth of a second played.
    fn master_loudness(&self) -> f32 {
        loudness(&self.master[self.master.len().saturating_sub(RATE as usize / 10)..])
    }

    fn headphones_loudness(&self) -> f32 {
        loudness(&self.headphones[self.headphones.len().saturating_sub(RATE as usize / 10)..])
    }
}

fn near(a: f64, b: f64, within: f64) -> bool {
    (a - b).abs() <= within
}

fn two_songs() -> Vec<ListedSong> {
    vec![
        ListedSong {
            song: tone(30, 220.0, 0.2),
            grid: Some(BeatGrid {
                bpm: 120.0,
                first_beat: 0.0,
            }),
        },
        ListedSong {
            song: tone(30, 330.0, 0.4),
            grid: Some(BeatGrid {
                bpm: 124.0,
                first_beat: 0.25,
            }),
        },
    ]
}

#[test]
fn the_fake_answers_with_its_knob_positions() {
    let mut rig = Rig::new(two_songs());
    let hand = rig.fake.move_channel_fader(Side::Right, 0.25);
    rig.hand(hand);
    let snapshot = rig.engine.snapshot();
    assert_eq!(snapshot.decks[0].fader, Position::MAX);
    assert_eq!(snapshot.decks[0].equaliser.low, Position::CENTER);
    assert_eq!(snapshot.decks[1].fader.get(), 0.25);
    assert_eq!(snapshot.crossfader, Position::CENTER);
    assert_eq!(snapshot.decks[1].tempo, Position::CENTER);
}

#[test]
fn every_light_is_told_once_at_the_start() {
    let rig = Rig::new(two_songs());
    for side in [Side::Left, Side::Right] {
        assert!(
            rig.fake
                .was_told(0x90 + u8::from(side == Side::Right), 0x0B)
        );
        assert!(!rig.fake.play_lit(side));
        assert!(!rig.fake.loaded_lit(side));
    }
}

/// A whole set, as a person would play it: two songs loaded from the list, one playing, the next
/// cued in the headphones and synced, brought in with the crossfader, a hot cue, a loop, a
/// scratch and the echo.
#[test]
#[allow(clippy::too_many_lines)] // one set, played in order
fn plays_a_short_set() {
    let mut rig = Rig::new(two_songs());

    // Load: the first song on the left, one down the list on the right.
    let hand = rig.fake.press_load(Side::Left);
    rig.hand(hand);
    let hand = rig.fake.turn_browse(1);
    rig.hand(hand);
    let hand = rig.fake.press_load(Side::Right);
    rig.hand(hand);
    assert!(rig.deck(Deck::One).loaded && rig.deck(Deck::Two).loaded);
    assert!(rig.fake.loaded_lit(Side::Left) && rig.fake.loaded_lit(Side::Right));
    assert!(
        rig.fake.cue_lit(Side::Left),
        "a loaded deck stands on its cue point"
    );

    // Deck one alone on the master.
    let hand = rig.fake.move_crossfader(0.0);
    rig.hand(hand);
    let hand = rig.fake.press_play(Side::Left);
    rig.hand(hand);
    rig.play(1.0);
    assert!(rig.deck(Deck::One).playing);
    assert!(near(rig.deck(Deck::One).position, 1.0, 0.01));
    assert!(rig.fake.play_lit(Side::Left));
    assert!(!rig.fake.cue_lit(Side::Left));
    let one_alone = rig.master_loudness();
    assert!(one_alone > 0.1, "deck one is heard: {one_alone}");

    // Deck two in the headphones only.
    let hand = rig.fake.press_headphone_cue(Side::Right);
    rig.hand(hand);
    let hand = rig.fake.press_play(Side::Right);
    rig.hand(hand);
    rig.play(0.5);
    assert!(rig.fake.play_lit(Side::Right));
    assert!(
        near(f64::from(rig.master_loudness()), f64::from(one_alone), 0.01),
        "the master stays deck one's"
    );
    assert!(rig.deck(Deck::Two).headphone_cue);
    assert!(rig.fake.headphone_cue_lit(Side::Right));
    assert!(
        rig.headphones_loudness() > 0.1,
        "deck two is in the headphones"
    );

    // Tempo and sync.
    let hand = rig.fake.move_tempo(Side::Right, 1.0);
    rig.hand(hand);
    assert_eq!(rig.deck(Deck::Two).tempo, Position::MAX);
    assert!(
        near(rig.deck(Deck::Two).speed, 1.08, 1e-6),
        "the slider's fast end"
    );
    let hand = rig.fake.press_sync(Side::Right);
    rig.hand(hand);
    rig.play(0.1);
    assert!(rig.deck(Deck::Two).sync);
    assert!(rig.fake.sync_lit(Side::Right));
    let bpm_one = rig.deck(Deck::One).bpm.expect("deck one has a grid");
    let bpm_two = rig.deck(Deck::Two).bpm.expect("deck two has a grid");
    assert!(near(bpm_two, bpm_one, 0.01), "{bpm_two} follows {bpm_one}");

    // EQ the bass out of deck one and bring deck two in.
    let hand = rig.fake.turn_eq(Side::Left, EqBand::Low, 0.0);
    rig.hand(hand);
    assert_eq!(rig.deck(Deck::One).equaliser.low, Position::MIN);
    for step in 1..=10_u8 {
        let hand = rig.fake.move_crossfader(f32::from(step) / 10.0);
        rig.hand(hand);
        rig.play(0.05);
    }
    assert_eq!(rig.engine.snapshot().crossfader, Position::MAX);
    let hand = rig.fake.move_channel_fader(Side::Left, 0.0);
    rig.hand(hand);
    let hand = rig.fake.press_play(Side::Left);
    rig.hand(hand);
    rig.play(0.2);
    assert!(!rig.deck(Deck::One).playing && !rig.fake.play_lit(Side::Left));
    assert!(rig.master_loudness() > 0.2, "deck two is on the master");

    // A hot cue on deck two: set, played past, gone back to.
    let hand = rig.fake.press_pad(Side::Right, PadMode::HotCue, 0);
    rig.hand(hand);
    let cue = rig.deck(Deck::Two).hot_cues[0].expect("pad 1 holds the place");
    assert!(rig.fake.pad_lit(Side::Right, PadMode::HotCue, 0));
    rig.play(1.0);
    let hand = rig.fake.press_pad(Side::Right, PadMode::HotCue, 0);
    rig.hand(hand);
    assert!(near(rig.deck(Deck::Two).position, cue, 0.05));
    assert!(
        rig.deck(Deck::Two).playing,
        "a playing deck goes on from the hot cue"
    );

    // A 4-beat loop from the pads, played round, then left.
    let hand = rig.fake.press_pad(Side::Right, PadMode::BeatLoop, 4);
    rig.hand(hand);
    let region = rig.deck(Deck::Two).loop_region.expect("a loop");
    assert!(region.active);
    assert!(
        near(region.end - region.start, 4.0 * 60.0 / 124.0, 0.01),
        "4 beats of the song's own grid"
    );
    assert!(rig.fake.pad_lit(Side::Right, PadMode::BeatLoop, 4));
    assert!(rig.fake.reloop_lit(Side::Right));
    rig.play(4.0);
    let position = rig.deck(Deck::Two).position;
    assert!(
        region.start <= position && position <= region.end,
        "{position} in {region:?}"
    );
    let hand = rig.fake.press_reloop(Side::Right);
    rig.hand(hand);
    assert!(!rig.deck(Deck::Two).loop_region.expect("kept").active);
    assert!(!rig.fake.reloop_lit(Side::Right));

    // A scratch on the stopped deck one: half a turn forward moves it 0.9 s, as a record does.
    let before = rig.deck(Deck::One).position;
    let hand = rig.fake.turn_jog(Side::Left, 360, true);
    rig.hand(hand);
    rig.play(0.5);
    assert!(near(rig.deck(Deck::One).position - before, 0.9, 0.05));

    // The echo on deck two.
    let hand = rig.fake.press_effect_on_off();
    rig.hand(hand);
    assert!(rig.engine.snapshot().effect.on);
    assert!(rig.fake.effect_lit());

    // Clear the hot cue with SHIFT.
    let hand = rig
        .fake
        .press_pad_with_shift(Side::Right, PadMode::HotCue, 0);
    rig.hand(hand);
    assert_eq!(rig.deck(Deck::Two).hot_cues[0], None);
    assert!(!rig.fake.pad_lit(Side::Right, PadMode::HotCue, 0));

    // Key lock.
    let hand = rig.fake.press_sync_with_shift(Side::Right);
    rig.hand(hand);
    assert!(rig.deck(Deck::Two).key_lock);
}

#[test]
fn cue_held_on_the_controller_plays_until_let_go() {
    let mut rig = Rig::new(two_songs());
    let hand = rig.fake.press_load(Side::Left);
    rig.hand(hand);
    let hand = rig.fake.hold_cue(Side::Left);
    rig.hand(hand);
    rig.play(0.5);
    assert!(rig.deck(Deck::One).playing);
    assert!(rig.fake.play_lit(Side::Left));
    let hand = rig.fake.let_go_of_cue(Side::Left);
    rig.hand(hand);
    assert!(!rig.deck(Deck::One).playing);
    assert!(near(rig.deck(Deck::One).position, 0.0, 1e-3));
    assert!(rig.fake.cue_lit(Side::Left) && !rig.fake.play_lit(Side::Left));
}

#[test]
fn every_knob_reaches_the_mixer() {
    let mut rig = Rig::new(two_songs());
    let hand = rig.fake.turn_trim(Side::Left, 0.0);
    rig.hand(hand);
    let hand = rig.fake.turn_eq(Side::Right, EqBand::High, 1.0);
    rig.hand(hand);
    let hand = rig.fake.turn_eq(Side::Right, EqBand::Mid, 0.25);
    rig.hand(hand);
    let hand = rig.fake.turn_filter(Side::Left, 0.0);
    rig.hand(hand);
    let snapshot = rig.engine.snapshot();
    assert_eq!(snapshot.decks[0].trim, Position::MIN);
    assert_eq!(snapshot.decks[1].equaliser.high, Position::MAX);
    assert_eq!(snapshot.decks[1].equaliser.mid.get(), 0.25);
    assert_eq!(snapshot.decks[0].filter, Position::MIN);
}
