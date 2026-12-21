use std::path::Path;

use rusqlite::Connection;

use super::super::callback::{self, AudioThread, Lines};
use super::super::control::{Button, Position};
use super::super::engine::Engine;
use super::super::library::{self, deck_song_facts};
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
    let (_, number) = session.load(Deck::One, song(60), facts(hot_cues, print));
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
        let writes = session.published(&published(number, hot_cues));
        let changes: Changes = writes.into_iter().flat_map(|write| write.changes).collect();
        assert_eq!(changes, wanted, "{what}");
    }
}

#[test]
fn nothing_is_written_until_the_engine_shows_the_hot_cues_it_was_loaded_with() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    for _ in 0..3 {
        assert_eq!(session.published(&published(number, at(&[]))), vec![]);
    }
}

#[test]
fn a_snapshot_of_an_earlier_load_says_nothing_about_this_one() {
    let (mut session, number) = loaded_with_pad_one_at_ten(Some("fp"));
    session.published(&published(number, at(&[(0, 10.0)])));
    let earlier = LoadNumber(number.0 - 1);
    assert_eq!(
        session.published(&published(earlier, at(&[(5, 1.0)]))),
        vec![]
    );
}

#[test]
fn a_song_without_an_audio_print_keeps_its_hot_cues_on_the_deck_only() {
    let (mut session, number) = loaded_with_pad_one_at_ten(None);
    session.published(&published(number, at(&[(0, 10.0)])));
    assert_eq!(
        session.published(&published(number, at(&[(1, 3.0)]))),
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
    ] {
        assert!(keys.contains(&key), "{key} in {keys:?}");
    }
    assert_eq!(keys.len(), 7, "{keys:?}");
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

#[test]
fn a_new_engine_is_put_back_as_the_old_one_stood() {
    let mut session = Session::default();
    let (mut old, old_lines) = callback::wire(Engine::new(RATE), RATE);
    let (load, _) = session.load(Deck::One, song(60), facts(Default::default(), Some("fp")));
    let controls = [
        Control::Crossfader {
            position: Position::MAX,
        },
        Control::ChannelFader {
            deck: Deck::One,
            position: Position::new(0.3),
        },
        Control::Equaliser {
            deck: Deck::One,
            band: Band::Low,
            position: Position::MIN,
        },
        Control::Tempo {
            deck: Deck::One,
            position: Position::new(0.75),
        },
        Control::HeadphoneCue { deck: Deck::Two },
        Control::Play { deck: Deck::One },
    ];
    let mut commands = vec![load];
    commands.extend(controls.map(ToEngine::Control));
    run(&mut old, &old_lines, commands, 2.0);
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
    session.published(&then);
    drop(old);

    let fresh_engine = Engine::new(RATE);
    let fresh = fresh_engine.snapshot();
    let (mut new, new_lines) = callback::wire(fresh_engine, RATE);
    let now = run(&mut new, &new_lines, session.restore(&fresh), 0.05).snapshot;
    let (then, now_one) = (then.snapshot.decks[0], now.decks[0]);

    assert!(now_one.loaded && now_one.playing);
    assert!(
        (now_one.position - then.position).abs() < 0.2,
        "{} then {}",
        now_one.position,
        then.position
    );
    assert_eq!(now.crossfader, Position::MAX);
    assert_eq!(now_one.fader, then.fader);
    assert_eq!(now_one.equaliser, then.equaliser);
    assert_eq!(now_one.tempo, then.tempo);
    assert!(now.decks[1].headphone_cue, "a switch is pressed again");
    assert_eq!(now_one.hot_cues, then.hot_cues);
    assert!(
        now_one.hot_cues[2].is_some(),
        "the hot cue set on the old engine"
    );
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
    let (load, number) = session.load(Deck::Two, song(60), facts);
    let first = run(&mut thread, &lines, vec![load], 0.1);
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
    assert_eq!(session.published(&first), vec![], "as loaded");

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
    let writes = session.published(&after);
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
