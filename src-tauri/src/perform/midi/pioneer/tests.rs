use super::super::super::control::Band;
use super::super::super::engine::Engine;
use super::super::super::state::LoopSnapshot;
use super::super::light_changes;
use super::*;

fn control(control: Control) -> Option<Action> {
    Some(Action::Control(control))
}

fn browse(browse: Browse) -> Option<Action> {
    Some(Action::Browse(browse))
}

fn pad_number(number: u8) -> Pad {
    Pad::new(number).expect("a pad")
}

/// Each message alone, read by a mapping that has heard nothing before.
#[test]
fn every_button_is_read() {
    let one = Deck::One;
    let two = Deck::Two;
    let cases: Vec<(&str, [u8; 3], Option<Action>)> = vec![
        (
            "play",
            [0x90, 0x0B, 0x7F],
            control(Control::Play { deck: one }),
        ),
        (
            "play on deck two",
            [0x91, 0x0B, 0x7F],
            control(Control::Play { deck: two }),
        ),
        ("play let go", [0x90, 0x0B, 0x00], None),
        ("shift play", [0x90, 0x47, 0x7F], None),
        (
            "cue down",
            [0x90, 0x0C, 0x7F],
            control(Control::Cue {
                deck: one,
                button: Button::Pressed,
            }),
        ),
        (
            "cue up",
            [0x90, 0x0C, 0x00],
            control(Control::Cue {
                deck: one,
                button: Button::Released,
            }),
        ),
        (
            "cue up as a note off",
            [0x81, 0x0C, 0x40],
            control(Control::Cue {
                deck: two,
                button: Button::Released,
            }),
        ),
        (
            "shift cue",
            [0x91, 0x48, 0x7F],
            control(Control::Seek {
                deck: two,
                position: 0.0,
            }),
        ),
        (
            "loop in",
            [0x90, 0x10, 0x7F],
            control(Control::LoopIn { deck: one }),
        ),
        (
            "loop out",
            [0x91, 0x11, 0x7F],
            control(Control::LoopOut { deck: two }),
        ),
        (
            "shift loop in: 4 beats",
            [0x90, 0x4C, 0x7F],
            control(Control::BeatLoop {
                deck: one,
                beats: 4.0,
            }),
        ),
        ("shift loop out", [0x90, 0x4E, 0x7F], None),
        (
            "reloop/exit",
            [0x90, 0x4D, 0x7F],
            control(Control::LoopToggle { deck: one }),
        ),
        ("shift reloop", [0x90, 0x50, 0x7F], None),
        (
            "loop call left",
            [0x90, 0x51, 0x7F],
            control(Control::LoopHalve { deck: one }),
        ),
        (
            "loop call right",
            [0x91, 0x53, 0x7F],
            control(Control::LoopDouble { deck: two }),
        ),
        (
            "shift loop call left",
            [0x90, 0x3E, 0x7F],
            control(Control::BeatJump {
                deck: one,
                beats: -32.0,
            }),
        ),
        (
            "shift loop call right",
            [0x91, 0x3D, 0x7F],
            control(Control::BeatJump {
                deck: two,
                beats: 32.0,
            }),
        ),
        (
            "headphone cue",
            [0x91, 0x54, 0x7F],
            control(Control::HeadphoneCue { deck: two }),
        ),
        ("headphone cue let go", [0x91, 0x54, 0x00], None),
        (
            "beat sync",
            [0x90, 0x58, 0x7F],
            control(Control::Sync { deck: one }),
        ),
        ("beat sync held long", [0x90, 0x5C, 0x7F], None),
        (
            "shift beat sync: key lock",
            [0x91, 0x60, 0x7F],
            control(Control::KeyLock { deck: two }),
        ),
        (
            "jog touched",
            [0x90, 0x36, 0x7F],
            control(Control::JogTouch {
                deck: one,
                button: Button::Pressed,
            }),
        ),
        (
            "jog let go",
            [0x91, 0x36, 0x00],
            control(Control::JogTouch {
                deck: two,
                button: Button::Released,
            }),
        ),
        (
            "jog let go with shift",
            [0x90, 0x67, 0x00],
            control(Control::JogTouch {
                deck: one,
                button: Button::Released,
            }),
        ),
        ("shift alone", [0x90, 0x3F, 0x7F], None),
        ("browse press", [0x96, 0x41, 0x7F], browse(Browse::Press)),
        (
            "shift browse press",
            [0x96, 0x42, 0x7F],
            browse(Browse::Press),
        ),
        ("browse let go", [0x96, 0x41, 0x00], None),
        (
            "load one",
            [0x96, 0x46, 0x7F],
            browse(Browse::Load { deck: one }),
        ),
        (
            "load two",
            [0x96, 0x47, 0x7F],
            browse(Browse::Load { deck: two }),
        ),
        ("load let go", [0x96, 0x46, 0x00], None),
        (
            "effect on/off",
            [0x94, 0x47, 0x7F],
            control(Control::EffectToggle),
        ),
        ("effect on/off let go", [0x94, 0x47, 0x00], None),
        ("shift effect on/off", [0x94, 0x43, 0x7F], None),
        (
            "beat left",
            [0x94, 0x4A, 0x7F],
            control(Control::EffectBeats { steps: -1 }),
        ),
        (
            "beat right",
            [0x94, 0x4B, 0x7F],
            control(Control::EffectBeats { steps: 1 }),
        ),
        (
            "effect to deck one",
            [0x94, 0x10, 0x7F],
            control(Control::EffectChannel {
                channel: EffectChannel::One,
            }),
        ),
        (
            "effect to deck two",
            [0x94, 0x11, 0x7F],
            control(Control::EffectChannel {
                channel: EffectChannel::Two,
            }),
        ),
        (
            "effect to master",
            [0x94, 0x14, 0x7F],
            control(Control::EffectChannel {
                channel: EffectChannel::Master,
            }),
        ),
        ("effect select", [0x94, 0x63, 0x7F], None),
    ];
    for (what, bytes, wanted) in cases {
        assert_eq!(Mapping::new(Model::Ddj400).read(&bytes), wanted, "{what}");
    }
}

#[test]
fn every_pad_is_read_in_each_pad_mode() {
    let jumps = [-1.0, 1.0, -2.0, 2.0, -4.0, 4.0, -8.0, 8.0];
    let loops = [0.25, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0];
    for (deck, pads, shifted) in [(Deck::One, 0x97, 0x98), (Deck::Two, 0x99, 0x9A)] {
        for number in 0..8_u8 {
            let pad = pad_number(number);
            let index = usize::from(number);
            let cases = [
                (
                    "hot cue down",
                    [pads, number, 0x7F],
                    control(Control::HotCue {
                        deck,
                        pad,
                        button: Button::Pressed,
                    }),
                ),
                (
                    "hot cue up",
                    [pads, number, 0x00],
                    control(Control::HotCue {
                        deck,
                        pad,
                        button: Button::Released,
                    }),
                ),
                (
                    "shift hot cue",
                    [shifted, number, 0x7F],
                    control(Control::ClearHotCue { deck, pad }),
                ),
                ("shift hot cue up", [shifted, number, 0x00], None),
                (
                    "beat jump",
                    [pads, 0x20 + number, 0x7F],
                    control(Control::BeatJump {
                        deck,
                        beats: jumps[index],
                    }),
                ),
                ("beat jump up", [pads, 0x20 + number, 0x00], None),
                (
                    "beat loop",
                    [pads, 0x60 + number, 0x7F],
                    control(Control::BeatLoop {
                        deck,
                        beats: loops[index],
                    }),
                ),
                ("beat loop up", [pads, 0x60 + number, 0x00], None),
                ("sampler", [pads, 0x30 + number, 0x7F], None),
                ("shift beat loop", [shifted, 0x60 + number, 0x7F], None),
            ];
            for (what, bytes, wanted) in cases {
                assert_eq!(
                    Mapping::new(Model::Ddj400).read(&bytes),
                    wanted,
                    "{what} {deck:?} pad {number}"
                );
            }
        }
    }
}

/// A 14-bit knob: its high half, then its low half, which is when it moves.
fn turn(mapping: &mut Mapping, status: u8, high_number: u8, value: u16) -> Option<Action> {
    let high = u8::try_from(value >> 7).expect("seven bits");
    let low = u8::try_from(value & 0x7F).expect("seven bits");
    assert_eq!(
        mapping.read(&[status, high_number, high]),
        None,
        "the high half alone"
    );
    mapping.read(&[status, high_number + 0x20, low])
}

type Make = fn(Deck, Position) -> Control;

#[test]
fn every_knob_and_fader_is_read_with_its_ends_and_centre() {
    let ends = [
        (0_u16, Position::MIN),
        (0x2000, Position::CENTER),
        (0x3FFF, Position::MAX),
    ];
    let deck_knobs: [(&str, u8, Make); 6] = [
        ("tempo", 0x00, |deck, position| Control::Tempo {
            deck,
            position,
        }),
        ("trim", 0x04, |deck, position| Control::Trim {
            deck,
            position,
        }),
        ("eq high", 0x07, |deck, position| Control::Equaliser {
            deck,
            band: Band::High,
            position,
        }),
        ("eq mid", 0x0B, |deck, position| Control::Equaliser {
            deck,
            band: Band::Mid,
            position,
        }),
        ("eq low", 0x0F, |deck, position| Control::Equaliser {
            deck,
            band: Band::Low,
            position,
        }),
        ("channel fader", 0x13, |deck, position| {
            Control::ChannelFader { deck, position }
        }),
    ];
    for (deck, status) in [(Deck::One, 0xB0), (Deck::Two, 0xB1)] {
        for (what, number, make) in deck_knobs {
            for (value, position) in ends {
                let mut mapping = Mapping::new(Model::Ddj400);
                assert_eq!(
                    turn(&mut mapping, status, number, value),
                    control(make(deck, position)),
                    "{what} {deck:?} at {value:#06X}"
                );
            }
        }
    }
    for (value, position) in ends {
        let mut mapping = Mapping::new(Model::Ddj400);
        assert_eq!(
            turn(&mut mapping, 0xB6, 0x1F, value),
            control(Control::Crossfader { position }),
            "crossfader at {value:#06X}"
        );
        for (deck, number) in [(Deck::One, 0x17), (Deck::Two, 0x18)] {
            assert_eq!(
                turn(&mut mapping, 0xB6, number, value),
                control(Control::Filter { deck, position }),
                "filter {deck:?} at {value:#06X}"
            );
        }
    }
}

#[test]
fn the_tempo_slider_is_fastest_at_its_plus_end() {
    // The DDJ-400's slider sends 0 at its top, marked "−", as Pioneer's players are.
    let mut mapping = Mapping::new(Model::Ddj400);
    let read = turn(&mut mapping, 0xB0, 0x00, 0x3000);
    assert!(
        matches!(read, Some(Action::Control(Control::Tempo { position, .. })) if position.get() > 0.7),
        "{read:?}"
    );
}

#[test]
fn the_halves_of_two_knobs_do_not_mix() {
    let mut mapping = Mapping::new(Model::Ddj400);
    assert_eq!(mapping.read(&[0xB0, 0x13, 0x7F]), None);
    assert_eq!(mapping.read(&[0xB1, 0x13, 0x00]), None);
    assert_eq!(
        mapping.read(&[0xB0, 0x33, 0x7F]),
        control(Control::ChannelFader {
            deck: Deck::One,
            position: Position::MAX
        })
    );
    assert_eq!(
        mapping.read(&[0xB1, 0x33, 0x00]),
        control(Control::ChannelFader {
            deck: Deck::Two,
            position: Position::MIN
        })
    );
}

#[test]
fn turns_are_read_around_their_centre() {
    let cases: Vec<(&str, [u8; 3], Option<Action>)> = vec![
        (
            "jog top forwards",
            [0xB0, 0x22, 0x41],
            control(Control::JogTurn {
                deck: Deck::One,
                surface: JogSurface::Top,
                ticks: 1,
            }),
        ),
        (
            "jog top backwards",
            [0xB1, 0x22, 0x3C],
            control(Control::JogTurn {
                deck: Deck::Two,
                surface: JogSurface::Top,
                ticks: -4,
            }),
        ),
        (
            "jog side",
            [0xB0, 0x21, 0x43],
            control(Control::JogTurn {
                deck: Deck::One,
                surface: JogSurface::Side,
                ticks: 3,
            }),
        ),
        (
            "jog top without vinyl mode",
            [0xB1, 0x23, 0x3F],
            control(Control::JogTurn {
                deck: Deck::Two,
                surface: JogSurface::Side,
                ticks: -1,
            }),
        ),
        ("jog standing still", [0xB0, 0x22, 0x40], None),
        ("shift jog", [0xB0, 0x29, 0x41], None),
        (
            "browse down",
            [0xB6, 0x40, 0x01],
            browse(Browse::Turn {
                steps: 1,
                fast: false,
            }),
        ),
        (
            "browse up",
            [0xB6, 0x40, 0x7F],
            browse(Browse::Turn {
                steps: -1,
                fast: false,
            }),
        ),
        (
            "browse three down",
            [0xB6, 0x40, 0x03],
            browse(Browse::Turn {
                steps: 3,
                fast: false,
            }),
        ),
        (
            "shift browse",
            [0xB6, 0x64, 0x7E],
            browse(Browse::Turn {
                steps: -2,
                fast: true,
            }),
        ),
        ("browse standing still", [0xB6, 0x40, 0x00], None),
        (
            "effect depth",
            [0xB4, 0x02, 0x7F],
            control(Control::EffectDepth {
                position: Position::MAX,
            }),
        ),
        (
            "effect depth off",
            [0xB4, 0x02, 0x00],
            control(Control::EffectDepth {
                position: Position::MIN,
            }),
        ),
        ("headphone level", [0xB6, 0x2D, 0x10], None),
    ];
    for (what, bytes, wanted) in cases {
        assert_eq!(Mapping::new(Model::Ddj400).read(&bytes), wanted, "{what}");
    }
}

#[test]
fn messages_it_does_not_know_are_nothing() {
    let cases: [&[u8]; 14] = [
        &[],
        &[0x90],
        &[0x90, 0x0B],
        &[0x90, 0x0B, 0x7F, 0x00],
        &[
            0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x02, 0x06, 0x00, 0x03, 0x01, 0xF7,
        ],
        &[0xF8],
        &[0x0B, 0x0B, 0x7F],
        &[0x90, 0xFF, 0x7F],
        &[0xA0, 0x0B, 0x7F],
        &[0xC0, 0x0B, 0x7F],
        &[0xE0, 0x00, 0x40],
        &[0x92, 0x0B, 0x7F],
        &[0xBF, 0x1F, 0x7F],
        &[0x9B, 0x00, 0x7F],
    ];
    for bytes in cases {
        let mut mapping = Mapping::new(Model::Ddj400);
        assert_eq!(mapping.read(bytes), None, "{bytes:02X?}");
    }
}

#[test]
fn every_two_byte_pattern_reads_without_panicking() {
    let mut mapping = Mapping::new(Model::DdjFlx4);
    for status in 0x80..=0xFF_u8 {
        for data1 in 0..=0x7F_u8 {
            for data2 in [0x00, 0x01, 0x40, 0x7F] {
                let _ = mapping.read(&[status, data1, data2]);
            }
        }
    }
}

#[test]
fn the_flx4_effect_switch_says_on_or_off_for_each_deck() {
    let mut mapping = Mapping::new(Model::DdjFlx4);
    let steps: [([u8; 3], Option<Action>); 5] = [
        (
            [0x94, 0x10, 0x7F],
            control(Control::EffectChannel {
                channel: EffectChannel::One,
            }),
        ),
        (
            [0x95, 0x11, 0x7F],
            control(Control::EffectChannel {
                channel: EffectChannel::Master,
            }),
        ),
        (
            [0x94, 0x10, 0x00],
            control(Control::EffectChannel {
                channel: EffectChannel::Two,
            }),
        ),
        ([0x95, 0x11, 0x00], None),
        ([0x95, 0x47, 0x7F], control(Control::EffectToggle)),
    ];
    for (bytes, wanted) in steps {
        assert_eq!(mapping.read(&bytes), wanted, "{bytes:02X?}");
    }
}

#[test]
fn the_flx4_reads_the_ddj400s_buttons() {
    let cases: [([u8; 3], Option<Action>); 3] = [
        (
            [0x90, 0x0B, 0x7F],
            control(Control::Play { deck: Deck::One }),
        ),
        (
            [0x99, 0x02, 0x7F],
            control(Control::HotCue {
                deck: Deck::Two,
                pad: pad_number(2),
                button: Button::Pressed,
            }),
        ),
        ([0x96, 0x47, 0x7F], browse(Browse::Load { deck: Deck::Two })),
    ];
    for (bytes, wanted) in cases {
        assert_eq!(
            Mapping::new(Model::DdjFlx4).read(&bytes),
            wanted,
            "{bytes:02X?}"
        );
    }
}

/// Something that happened to the decks.
type Change = Box<dyn Fn(&mut Snapshot)>;

fn quiet() -> Snapshot {
    Engine::new(1000).snapshot()
}

fn changed(change: impl Fn(&mut Snapshot)) -> Vec<[u8; 3]> {
    let before = quiet();
    let mut after = before;
    change(&mut after);
    light_changes(Model::Ddj400, Some(&before), &after)
        .into_iter()
        .map(ShortMessage::bytes)
        .collect()
}

#[test]
fn every_light_follows_the_decks() {
    let cases: Vec<(&str, Change, Vec<[u8; 3]>)> = vec![
        ("nothing", Box::new(|_| {}), vec![]),
        (
            "deck two plays",
            Box::new(|s| {
                s.decks[1].loaded = true;
                s.decks[1].playing = true;
                s.decks[1].position = 3.0;
            }),
            vec![[0x91, 0x0B, 0x7F], [0x91, 0x47, 0x7F], [0x9F, 0x01, 0x7F]],
        ),
        (
            "deck one loaded, at its cue point",
            Box::new(|s| s.decks[0].loaded = true),
            vec![[0x90, 0x0C, 0x7F], [0x90, 0x48, 0x7F], [0x9F, 0x00, 0x7F]],
        ),
        (
            "sync",
            Box::new(|s| s.decks[0].sync = true),
            vec![[0x90, 0x58, 0x7F]],
        ),
        (
            "headphones",
            Box::new(|s| s.decks[1].headphone_cue = true),
            vec![[0x91, 0x54, 0x7F]],
        ),
        (
            "hot cue on pad 3",
            Box::new(|s| s.decks[0].hot_cues[2] = Some(12.0)),
            vec![[0x97, 0x02, 0x7F], [0x98, 0x02, 0x7F]],
        ),
        (
            "hot cue on deck two's pad 8",
            Box::new(|s| s.decks[1].hot_cues[7] = Some(0.0)),
            vec![[0x99, 0x07, 0x7F], [0x9A, 0x07, 0x7F]],
        ),
        (
            "a loop left",
            Box::new(|s| {
                s.decks[0].loop_region = Some(LoopSnapshot {
                    start: 1.0,
                    end: 3.0,
                    active: false,
                });
            }),
            vec![
                [0x90, 0x10, 0x7F],
                [0x90, 0x4C, 0x7F],
                [0x90, 0x11, 0x7F],
                [0x90, 0x4E, 0x7F],
            ],
        ),
        (
            "in a 4-beat loop at 120 BPM",
            Box::new(|s| {
                s.decks[1].bpm = Some(120.0);
                s.decks[1].loop_region = Some(LoopSnapshot {
                    start: 1.0,
                    end: 3.0,
                    active: true,
                });
            }),
            vec![
                [0x91, 0x10, 0x7F],
                [0x91, 0x4C, 0x7F],
                [0x91, 0x11, 0x7F],
                [0x91, 0x4E, 0x7F],
                [0x91, 0x4D, 0x7F],
                [0x91, 0x50, 0x7F],
                [0x99, 0x64, 0x7F],
                [0x9A, 0x64, 0x7F],
            ],
        ),
        (
            "level",
            Box::new(|s| s.decks[0].level = 0.5),
            vec![[0xB0, 0x02, 75]],
        ),
        (
            "clipping",
            Box::new(|s| s.decks[1].level = 3.0),
            vec![[0xB1, 0x02, 0x7F]],
        ),
        (
            "effect on",
            Box::new(|s| s.effect.on = true),
            vec![[0x94, 0x47, 0x7F], [0x94, 0x43, 0x7F]],
        ),
    ];
    for (what, change, wanted) in cases {
        assert_eq!(changed(change), wanted, "{what}");
    }
}

#[test]
fn a_light_goes_out_when_its_reason_does() {
    let mut before = quiet();
    before.decks[0].playing = true;
    before.decks[0].loaded = true;
    before.decks[0].position = 5.0;
    let mut after = before;
    after.decks[0].playing = false;
    let wanted: Vec<[u8; 3]> = vec![[0x90, 0x0B, 0x00], [0x90, 0x47, 0x00]];
    let lit: Vec<[u8; 3]> = light_changes(Model::Ddj400, Some(&before), &after)
        .into_iter()
        .map(ShortMessage::bytes)
        .collect();
    assert_eq!(lit, wanted);
}

#[test]
fn every_light_is_sent_once_when_there_was_nothing_before() {
    let all = light_changes(Model::Ddj400, None, &quiet());
    // Per deck: 12 buttons, 2 × (8 hot cue + 8 beat loop) pads, level, loaded; and the effect.
    assert_eq!(all.len(), 2 * (12 + 32 + 2) + 2);
    assert!(all.iter().all(|light| light.data2 == 0x00), "{all:02X?}");
}

/// What the website's demo reads and lights in the browser (`src/harness/ddj-midi.ts`), written
/// by its test. This mapping has to say the same of every message and every moment in it.
mod browser_cases {
    use serde::Deserialize;

    use super::*;

    const CASES: &str = include_str!("../../../../../src/harness/ddj-cases.json");

    #[derive(Deserialize)]
    struct Cases {
        sweep: Sweep,
        reads: Vec<Read>,
        sequences: Vec<Sequence>,
        lights: Vec<Moment>,
    }

    #[derive(Deserialize)]
    struct Sweep {
        statuses: Vec<u8>,
        values: Vec<u8>,
    }

    #[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
    #[serde(rename_all = "camelCase")]
    enum CaseModel {
        Ddj400,
        DdjFlx4,
    }

    impl CaseModel {
        const ALL: [CaseModel; 2] = [CaseModel::Ddj400, CaseModel::DdjFlx4];

        fn model(self) -> Model {
            match self {
                CaseModel::Ddj400 => Model::Ddj400,
                CaseModel::DdjFlx4 => Model::DdjFlx4,
            }
        }
    }

    #[derive(Deserialize, Clone, Copy)]
    #[serde(rename_all = "camelCase")]
    enum Asked {
        Control(Control),
        Browse(Browse),
    }

    impl Asked {
        fn action(self) -> Action {
            match self {
                Asked::Control(control) => Action::Control(control),
                Asked::Browse(browse) => Action::Browse(browse),
            }
        }
    }

    #[derive(Deserialize)]
    struct Read {
        model: CaseModel,
        message: [u8; 3],
        action: Asked,
    }

    #[derive(Deserialize)]
    struct Sequence {
        name: String,
        model: CaseModel,
        messages: Vec<[u8; 3]>,
        actions: Vec<Option<Asked>>,
    }

    #[derive(Deserialize)]
    struct Moment {
        name: String,
        state: Snapshot,
        lights: Vec<[u8; 3]>,
    }

    fn cases() -> Cases {
        serde_json::from_str(CASES).expect("reads the cases")
    }

    #[test]
    fn every_message_of_the_sweep_reads_as_the_browser_reads_it() {
        let cases = cases();
        let mut listed = 0;
        for model in CaseModel::ALL {
            for &status in &cases.sweep.statuses {
                for data1 in 0..0x80 {
                    for &data2 in &cases.sweep.values {
                        let message = [status, data1, data2];
                        let expected = cases
                            .reads
                            .iter()
                            .find(|read| read.model == model && read.message == message);
                        listed += usize::from(expected.is_some());
                        let expected = expected.map(|read| read.action.action());
                        assert_eq!(
                            Mapping::new(model.model()).read(&message),
                            expected,
                            "{message:02X?}"
                        );
                    }
                }
            }
        }
        assert_eq!(listed, cases.reads.len(), "a read outside the sweep");
    }

    #[test]
    fn messages_in_a_row_read_as_the_browser_reads_them() {
        for sequence in cases().sequences {
            let mut mapping = Mapping::new(sequence.model.model());
            let read: Vec<Option<Action>> = sequence
                .messages
                .iter()
                .map(|message| mapping.read(message))
                .collect();
            let expected: Vec<Option<Action>> = sequence
                .actions
                .into_iter()
                .map(|asked| asked.map(Asked::action))
                .collect();
            assert_eq!(read, expected, "{}", sequence.name);
        }
    }

    #[test]
    fn every_light_is_lit_as_the_browser_lights_it() {
        for case in cases().lights {
            let lit: Vec<[u8; 3]> = lights(&case.state)
                .into_iter()
                .map(ShortMessage::bytes)
                .collect();
            assert_eq!(lit, case.lights, "{}", case.name);
        }
    }
}
