use std::path::Path;
use std::sync::mpsc::sync_channel;
use std::time::Instant;

use rusqlite::Connection;

use super::super::callback::{self, AudioThread, Lines};
use super::super::control::{Button, EffectChannel, Position};
use super::super::engine::Engine;
use super::super::library::{self, deck_song_facts};
use super::super::state::{DeckSnapshot, EffectSnapshot, LoopSnapshot};
use super::*;
use crate::db;

const RATE: u32 = 1000;

fn song(seconds: u32) -> Arc<Song> {
    Arc::new(Song::new(RATE, vec![[0.1, 0.1]; (RATE * seconds) as usize]))
}

fn pad(number: u8) -> Pad {
    Pad::new(number).expect("a pad")
}

fn cue(start: Seconds, name: &str) -> PadCue {
    PadCue {
        start,
        name: name.into(),
        color: String::new(),
    }
}

fn facts(hot_cues: [Option<PadCue>; Pad::COUNT], print: Option<&str>) -> DeckSongFacts {
    DeckSongFacts {
        track_id: 42,
        audio_print: print.map(|print| AudioPrint::from(print.to_owned())),
        start: 0.0,
        hot_cues,
        grid: None,
    }
}

/// How an engine stands with these hot cues on deck one.
fn published(number: LoadNumber, hot_cues: [Option<Seconds>; Pad::COUNT]) -> Published {
    let mut snapshot = Engine::new(RATE).snapshot();
    snapshot.decks[0].loaded = true;
    snapshot.decks[0].hot_cues = hot_cues;
    Published {
        snapshot,
        loads: [number, LoadNumber::default()],
    }
}

fn loaded_with_pad_one_at_ten(print: Option<&str>) -> (Session, LoadNumber) {
    let mut session = Session::default();
    let mut hot_cues: [Option<PadCue>; Pad::COUNT] = Default::default();
    hot_cues[0] = Some(cue(10.0, "Drop"));
    let (to_engine, _engine) = sync_channel(1);
    let number = session
        .load(Deck::One, song(60), facts(hot_cues, print), &to_engine)
        .expect("room on the line");
    (session, number)
}

fn at(pads: &[(usize, Seconds)]) -> [Option<Seconds>; Pad::COUNT] {
    let mut hot_cues = [None; Pad::COUNT];
    for (pad, start) in pads {
        hot_cues[*pad] = Some(*start);
    }
    hot_cues
}

type HotCues = [Option<Seconds>; Pad::COUNT];
type Changes = Vec<(Pad, Option<PadCue>)>;

/// What the session gives the library for `published`, each answered as taken.
fn written(session: &mut Session, published: &Published) -> Vec<HotCueChanges> {
    let now = Instant::now();
    let writes = session.published(published, now);
    for write in &writes {
        session.kept(write, Ok(()), now);
    }
    writes
}

fn changes_in(writes: Vec<HotCueChanges>) -> Changes {
    writes.into_iter().flat_map(|write| write.changes).collect()
}

#[test]
fn changes_wait_for_the_library_to_answer_the_ones_before() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    let now = Instant::now();
    session.published(&published(number, at(&[(0, 10.0)])), now);
    let first = session.published(&published(number, at(&[(0, 12.0)])), now);
    assert_eq!(first.len(), 1);
    let both = at(&[(0, 12.0), (1, 3.0)]);
    assert_eq!(
        session.published(&published(number, both), now),
        vec![],
        "the first is not answered yet"
    );
    session.kept(&first[0], Ok(()), now);
    assert_eq!(
        changes_in(session.published(&published(number, both), now)),
        vec![(pad(1), Some(cue(3.0, "")))],
        "only what the library does not have"
    );
}

#[test]
fn hot_cues_the_library_refused_are_offered_again_and_the_page_is_told() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    let start = Instant::now();
    let moved = at(&[(0, 12.0)]);
    session.published(&published(number, at(&[(0, 10.0)])), start);
    let refused = session.published(&published(number, moved), start);
    assert_eq!(refused.len(), 1);
    session.kept(
        &refused[0],
        Err(Error::Msg("the database is busy".to_owned())),
        start,
    );
    let told = |session: &Session| session.state(&Engine::new(RATE).snapshot(), None, None);
    let why = told(&session).hot_cues_not_kept.expect("told why");
    assert!(why.contains("the database is busy"), "{why}");
    assert_eq!(told(&session).hot_cues_kept, 0);

    let soon = start + RETRY_WRITE / 2;
    assert_eq!(
        session.published(&published(number, moved), soon),
        vec![],
        "not again at once"
    );
    let later = start + RETRY_WRITE;
    let again = session.published(&published(number, moved), later);
    assert_eq!(again, refused, "the same changes again");
    session.kept(&again[0], Ok(()), later);
    assert_eq!(told(&session).hot_cues_not_kept, None);
    assert_eq!(told(&session).hot_cues_kept, 1);
    assert_eq!(
        session.published(&published(number, moved), later),
        vec![],
        "kept now"
    );
}

#[test]
fn hot_cues_changed_on_a_deck_are_written_once() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    let steps: Vec<(&str, HotCues, Changes)> = vec![
        ("as loaded", at(&[(0, 10.0)]), vec![]),
        (
            "one moved, one set",
            at(&[(0, 12.0), (3, 5.0)]),
            vec![
                (pad(0), Some(cue(12.0, "Drop"))),
                (pad(3), Some(cue(5.0, ""))),
            ],
        ),
        ("the same again", at(&[(0, 12.0), (3, 5.0)]), vec![]),
        (
            "a hair apart is the same",
            at(&[(0, 12.0001), (3, 5.0)]),
            vec![],
        ),
        ("one cleared", at(&[(3, 5.0)]), vec![(pad(0), None)]),
    ];
    for (what, hot_cues, wanted) in steps {
        let writes = written(&mut session, &published(number, hot_cues));
        assert_eq!(changes_in(writes), wanted, "{what}");
    }
}

#[test]
fn a_load_the_engine_has_no_room_for_leaves_the_deck_as_it_was() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    let (no_room, _engine) = sync_channel(0);
    let other = DeckSongFacts {
        track_id: 9,
        ..facts(Default::default(), Some("other"))
    };
    assert!(session.load(Deck::One, song(30), other, &no_room).is_err());
    assert_eq!(session.tracks(), [Some(42), None]);
    written(&mut session, &published(number, at(&[(0, 10.0)])));
    assert_eq!(
        written(&mut session, &published(number, at(&[(0, 12.0)]))),
        vec![HotCueChanges {
            deck: Deck::One,
            audio_print: AudioPrint::from("fp".to_owned()),
            changes: vec![(pad(0), Some(cue(12.0, "Drop")))],
        }],
        "the song still on the deck keeps its hot cues"
    );
}

#[test]
fn nothing_is_written_until_the_engine_shows_the_hot_cues_it_was_loaded_with() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    for _ in 0..3 {
        assert_eq!(written(&mut session, &published(number, at(&[]))), vec![]);
    }
}

#[test]
fn a_snapshot_of_an_earlier_load_says_nothing_about_this_one() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    written(&mut session, &published(number, at(&[(0, 10.0)])));
    let earlier = LoadNumber(number.0 - 1);
    assert_eq!(
        written(&mut session, &published(earlier, at(&[(5, 1.0)]))),
        vec![]
    );
}

#[test]
fn a_song_without_an_audio_print_keeps_its_hot_cues_on_the_deck_only() {
    let (mut session, number) = loaded_with_pad_one_at_ten(None);
    written(&mut session, &published(number, at(&[(0, 10.0)])));
    assert_eq!(
        written(&mut session, &published(number, at(&[(1, 3.0)]))),
        vec![]
    );
}

#[test]
fn the_page_is_told_the_snapshot_with_its_songs_controller_and_output() {
    let (session, _) = loaded_with_pad_one_at_ten(Some("fp"));
    let state = session.state(
        &Engine::new(RATE).snapshot(),
        Some("DDJ-400".into()),
        Some(OutputInfo {
            name: "DDJ-400".into(),
            headphones: true,
            unplugged: None,
        }),
    );
    let json = serde_json::to_value(&state).expect("json");
    let keys: Vec<&str> = json
        .as_object()
        .expect("an object")
        .keys()
        .map(String::as_str)
        .collect();
    for key in [
        "decks",
        "crossfader",
        "masterLevel",
        "effect",
        "tracks",
        "controller",
        "output",
        "hotCuesKept",
        "hotCuesNotKept",
    ] {
        assert!(keys.contains(&key), "{key} in {keys:?}");
    }
    assert_eq!(keys.len(), 9, "{keys:?}");
    assert_eq!(json["tracks"], serde_json::json!([42, null]));
    assert_eq!(json["controller"], "DDJ-400");
    assert_eq!(
        json["output"],
        serde_json::json!({"name": "DDJ-400", "headphones": true, "unplugged": null})
    );
    let deck = json["decks"][0].as_object().expect("a deck");
    for key in [
        "hotCues",
        "loopRegion",
        "cuePoint",
        "keyLock",
        "headphoneCue",
    ] {
        assert!(deck.contains_key(key), "{key}");
    }
    assert_eq!(
        json["decks"][0]["hotCues"].as_array().map(Vec::len),
        Some(8)
    );

    let nothing = Session::default().state(&Engine::new(RATE).snapshot(), None, None);
    let json = serde_json::to_value(&nothing).expect("json");
    assert_eq!(json["tracks"], serde_json::json!([null, null]));
    assert_eq!(json["controller"], serde_json::Value::Null);
    assert_eq!(json["output"], serde_json::Value::Null);
}

/// Sends everything to an engine's thread, lets it play a little, and gives the last snapshot it
/// handed over, as the session's thread keeps taking them.
fn run(
    thread: &mut AudioThread,
    lines: &Lines,
    commands: Vec<ToEngine>,
    seconds: f64,
) -> Published {
    for command in commands {
        assert!(
            lines.to_engine.try_send(command).is_ok(),
            "room on the line"
        );
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a few seconds
    let calls = (seconds * f64::from(RATE) / 100.0).ceil() as usize;
    let mut last = None;
    for _ in 0..calls.max(1) {
        thread.fill(&mut [0.0; 200], 2);
        last = lines.published.try_iter().last().or(last);
    }
    last.expect("a snapshot")
}

fn near(a: Seconds, b: Seconds, within: Seconds) -> bool {
    (a - b).abs() < within
}

fn near_all(a: &[Option<Seconds>], b: &[Option<Seconds>]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|pair| match pair {
            (Some(a), Some(b)) => near(*a, *b, 1e-6),
            (None, None) => true,
            _ => false,
        })
}

fn same_loop(a: Option<LoopSnapshot>, b: Option<LoopSnapshot>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => {
            near(a.start, b.start, 1e-6) && near(a.end, b.end, 1e-6) && a.active == b.active
        }
        (None, None) => true,
        _ => false,
    }
}

/// Every field of a deck by name, and whether `a` and `b` stand the same there. The fields are
/// named one by one, so a field added to `DeckSnapshot` stops this compiling until it is here.
/// The playhead may have moved on a little on a playing deck.
fn deck_fields(a: DeckSnapshot, b: DeckSnapshot) -> Vec<(&'static str, bool)> {
    let DeckSnapshot {
        loaded,
        playing,
        position,
        length,
        cue_point,
        speed,
        tempo,
        bpm,
        hot_cues,
        loop_region,
        sync,
        key_lock,
        headphone_cue,
        // Measured from the sound or the hand each moment, not things the deck keeps.
        level: _,
        moving: _,
        scratching: _,
        trim,
        fader,
        filter,
        equaliser,
    } = a;
    vec![
        ("loaded", loaded == b.loaded),
        ("playing", playing == b.playing),
        ("position", near(position, b.position, 0.2)),
        ("length", near(length, b.length, 1e-6)),
        ("cue_point", near(cue_point, b.cue_point, 1e-6)),
        ("speed", near(speed, b.speed, 1e-9)),
        ("tempo", tempo == b.tempo),
        ("bpm", near_all(&[bpm], &[b.bpm])),
        ("hot_cues", near_all(&hot_cues, &b.hot_cues)),
        ("loop_region", same_loop(loop_region, b.loop_region)),
        ("sync", sync == b.sync),
        ("key_lock", key_lock == b.key_lock),
        ("headphone_cue", headphone_cue == b.headphone_cue),
        ("trim", trim == b.trim),
        ("fader", fader == b.fader),
        ("filter", filter == b.filter),
        ("equaliser", equaliser == b.equaliser),
    ]
}

/// The mixer's fields by name, as `deck_fields` does the decks'.
fn mixer_fields(a: &Snapshot, b: &Snapshot) -> Vec<(&'static str, bool)> {
    let Snapshot {
        decks: _,
        crossfader,
        // Measured, as a deck's level.
        master_level: _,
        effect:
            EffectSnapshot {
                on,
                depth,
                beats,
                channel,
            },
    } = *a;
    vec![
        ("crossfader", crossfader == b.crossfader),
        ("effect on", on == b.effect.on),
        ("effect depth", depth == b.effect.depth),
        ("effect beats", near(beats, b.effect.beats, 1e-9)),
        ("effect channel", channel == b.effect.channel),
    ]
}

fn differing(fields: Vec<(&'static str, bool)>) -> Vec<&'static str> {
    fields
        .into_iter()
        .filter(|(_, same)| !same)
        .map(|(name, _)| name)
        .collect()
}

fn with_grid(bpm: f64) -> DeckSongFacts {
    DeckSongFacts {
        grid: Some(BeatGrid {
            bpm,
            first_beat: 0.0,
        }),
        ..facts(Default::default(), Some("fp"))
    }
}

/// Controls that move every field of the decks and the mixer away from where a new engine has
/// them, on one deck or the other, with songs of 120 and 128 BPM on decks one and two.
fn every_field_moved() -> [Control; 25] {
    let (one, two) = (Deck::One, Deck::Two);
    [
        Control::Crossfader {
            position: Position::MAX,
        },
        Control::EffectDepth {
            position: Position::new(0.9),
        },
        Control::EffectBeats { steps: 2 },
        Control::EffectChannel {
            channel: EffectChannel::Two,
        },
        Control::EffectToggle,
        Control::Trim {
            deck: one,
            position: Position::new(0.3),
        },
        Control::ChannelFader {
            deck: one,
            position: Position::new(0.4),
        },
        Control::Filter {
            deck: one,
            position: Position::new(0.2),
        },
        Control::Equaliser {
            deck: one,
            band: Band::Low,
            position: Position::MIN,
        },
        Control::KeyLock { deck: one },
        Control::HeadphoneCue { deck: two },
        // Deck one's slider asks for 1.04, then SYNC on and off leaves it at deck two's tempo.
        Control::Tempo {
            deck: one,
            position: Position::new(0.75),
        },
        Control::Sync { deck: one },
        Control::Sync { deck: one },
        Control::Sync { deck: two },
        // A cue point away from the start, and a loop that was left.
        Control::Seek {
            deck: one,
            position: 5.0,
        },
        Control::Cue {
            deck: one,
            button: Button::Pressed,
        },
        Control::Cue {
            deck: one,
            button: Button::Released,
        },
        Control::BeatLoop {
            deck: one,
            beats: 4.0,
        },
        Control::LoopToggle { deck: one },
        // Deck two stopped in a loop it goes round.
        Control::Seek {
            deck: two,
            position: 10.0,
        },
        Control::Cue {
            deck: two,
            button: Button::Pressed,
        },
        Control::Cue {
            deck: two,
            button: Button::Released,
        },
        Control::BeatLoop {
            deck: two,
            beats: 2.0,
        },
        Control::Play { deck: one },
    ]
}

/// Every field a deck and the mixer show, moved away from where a new engine has it on one deck
/// or the other, then the decks moved to a new engine: each field stands there as it stood.
#[test]
fn a_new_engine_is_put_back_as_the_old_one_stood() {
    let mut session = Session::default();
    let (mut old, old_lines) = callback::wire(Engine::new(RATE), RATE);
    for (deck, bpm) in [(Deck::One, 120.0), (Deck::Two, 128.0)] {
        session
            .load(deck, song(60), with_grid(bpm), &old_lines.to_engine)
            .expect("room on the line");
    }
    let moved = every_field_moved().map(ToEngine::Control).into();
    run(&mut old, &old_lines, moved, 1.0);
    let then = run(
        &mut old,
        &old_lines,
        vec![ToEngine::Control(Control::HotCue {
            deck: Deck::One,
            pad: pad(2),
            button: Button::Pressed,
        })],
        0.1,
    );
    written(&mut session, &then);
    drop(old);
    let then = then.snapshot;

    let fresh_engine = Engine::new(RATE);
    let fresh = fresh_engine.snapshot();
    let moved_on_some_deck = |name: &str| {
        Deck::BOTH.into_iter().any(|deck| {
            differing(deck_fields(
                then.decks[deck.index()],
                fresh.decks[deck.index()],
            ))
            .contains(&name)
        })
    };
    let all_fields = deck_fields(fresh.decks[0], fresh.decks[0]);
    let never_moved: Vec<&str> = all_fields
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| !moved_on_some_deck(name))
        .collect();
    assert_eq!(
        never_moved,
        Vec::<&str>::new(),
        "the test moves every field"
    );
    assert_eq!(
        differing(mixer_fields(&then, &fresh)).len(),
        mixer_fields(&then, &fresh).len(),
        "the test moves every mixer field"
    );

    let (mut new, new_lines) = callback::wire(fresh_engine, RATE);
    let now = run(&mut new, &new_lines, session.restore(&fresh), 0.05).snapshot;
    for deck in Deck::BOTH {
        let i = deck.index();
        assert_eq!(
            differing(deck_fields(then.decks[i], now.decks[i])),
            Vec::<&str>::new(),
            "deck {deck:?}: then {:#?}\nnow {:#?}",
            then.decks[i],
            now.decks[i],
        );
    }
    assert_eq!(differing(mixer_fields(&then, &now)), Vec::<&str>::new());
}

#[test]
fn a_song_loaded_from_the_library_brings_its_cues_and_writes_new_ones_back() {
    let mut conn: Connection = db::open(Path::new(":memory:")).expect("db");
    conn.execute_batch(
        "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp)
             VALUES (7, '/a.mp3', 'a', 'b', 't', 1, 'fp-a');
         INSERT INTO analysis (audio_fp, version, analyzed_at, grid_bpm, first_beat)
             VALUES ('fp-a', 1, 0, 120.0, 0.0);",
    )
    .expect("song");
    let edits: Vec<crate::libsync::cues::CueEdit> = serde_json::from_value(serde_json::json!([
        {"kind": "pad", "pad": 0, "cue": {"start": 4.0, "name": "Intro"}},
        {"kind": "memory", "cues": [{"start": 2.0, "main": true}]},
    ]))
    .expect("edits");
    crate::libsync::cues::edit(&mut conn, "fp-a", &edits).expect("cues");

    let mut session = Session::default();
    let (mut thread, lines) = callback::wire(Engine::new(RATE), RATE);
    let facts = deck_song_facts(&conn, 7).expect("facts");
    let number = session
        .load(Deck::Two, song(60), facts, &lines.to_engine)
        .expect("room on the line");
    let first = run(&mut thread, &lines, vec![], 0.1);
    let arrived: Vec<LoadNumber> = lines
        .released
        .try_iter()
        .map(|released| released.number)
        .collect();
    assert_eq!(arrived, vec![number]);
    let deck = first.snapshot.decks[1];
    assert!(
        (deck.position - 2.0).abs() < 1e-6,
        "at the start cue: {}",
        deck.position
    );
    assert_eq!(deck.hot_cues[0], Some(4.0));
    assert_eq!(deck.bpm, Some(120.0));
    assert_eq!(session.tracks(), [None, Some(7)]);
    assert_eq!(written(&mut session, &first), vec![], "as loaded");

    let after = run(
        &mut thread,
        &lines,
        vec![
            ToEngine::Control(Control::HotCue {
                deck: Deck::Two,
                pad: pad(5),
                button: Button::Pressed,
            }),
            ToEngine::Control(Control::ClearHotCue {
                deck: Deck::Two,
                pad: pad(0),
            }),
        ],
        0.1,
    );
    let writes = written(&mut session, &after);
    assert_eq!(writes.len(), 1, "{writes:?}");
    for write in &writes {
        library::write_hot_cues(&mut conn, &write.audio_print, &write.changes).expect("write");
    }
    let kept = deck_song_facts(&conn, 7).expect("facts");
    assert_eq!(kept.hot_cues[0], None);
    assert_eq!(kept.hot_cues[5].as_ref().map(|cue| cue.start), Some(2.0));
    assert_eq!(kept.start, 2.0);
}

/// The page reads the same file with its own schema (`src/lib/perform-api.test.ts`), so the two
/// sides cannot drift apart unseen.
#[test]
fn the_state_sent_to_the_page_is_the_one_its_schema_is_tested_on() {
    let (session, _) = loaded_with_pad_one_at_ten(Some("fp"));
    let state = session.state(
        &Engine::new(RATE).snapshot(),
        Some("DDJ-400".into()),
        Some(OutputInfo {
            name: "MacBook Pro Speakers".into(),
            headphones: false,
            unplugged: Some("Studio Monitors".into()),
        }),
    );
    let sent = serde_json::to_value(&state).expect("json");
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("perform-state.json")).expect("the fixture is json");
    assert_eq!(sent, fixture, "now sent:\n{sent:#}");
}

/// The output choices the page sends and the outputs it lists, in the file the page's schema
/// tests read too (`src/lib/perform-api.test.ts`).
#[test]
fn the_output_choices_and_devices_are_the_ones_the_page_is_tested_on() {
    #[derive(serde::Deserialize)]
    struct Wire {
        outputs: Vec<serde_json::Value>,
        devices: serde_json::Value,
    }
    let wire: Wire = serde_json::from_str(include_str!("../wire.json")).expect("reads");
    let read: Vec<OutputChoice> = wire
        .outputs
        .iter()
        .map(|sent| serde_json::from_value(sent.clone()).expect("an output choice"))
        .collect();
    assert_eq!(
        read,
        [
            OutputChoice::Automatic,
            OutputChoice::Named {
                name: "MacBook Pro Speakers".into()
            },
        ]
    );
    for (choice, sent) in read.iter().zip(&wire.outputs) {
        assert_eq!(serde_json::to_value(choice).ok().as_ref(), Some(sent));
    }
    let devices = [
        OutputDevice {
            name: "DDJ-400".into(),
            system_default: false,
            headphones: true,
        },
        OutputDevice {
            name: "MacBook Pro Speakers".into(),
            system_default: true,
            headphones: false,
        },
    ];
    assert_eq!(serde_json::to_value(devices).ok(), Some(wire.devices));
}

#[test]
fn an_output_choice_of_another_shape_is_refused() {
    let refused = [
        r#"{"kind":"named"}"#,
        r#"{"kind":"named","name":3}"#,
        r#"{"kind":"speakers"}"#,
        r#""automatic""#,
    ];
    for json in refused {
        assert!(
            serde_json::from_str::<OutputChoice>(json).is_err(),
            "{json}"
        );
    }
}
