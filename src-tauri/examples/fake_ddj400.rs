//! A made-up Pioneer DDJ-400 on virtual MIDI ports, for trying performance mode without one.
//!
//! It opens two ports named "DDJ-400", which the app finds as it would the real controller.
//! It waits for the app to greet it, answers with where its knobs stand, then plays a short set
//! with its own hands (LOAD after browse turns, PLAY, EQ, headphone cue, sync, the crossfader,
//! a hot cue, a loop, a scratch, the echo) and checks each light the app sends back. Every check
//! prints `ok` or `FAIL`; it exits with an error when one failed. It has no sound card: the app
//! plays through the computer's own.
//!
//! The hot cue it sets on deck two, on a pad the song has none on, is cleared again before it
//! ends, but it goes through the library's cue log like any hot cue: it is in the History of
//! whatever song is on that deck.
//!
//! Run it next to the app (`bun run tauri dev`, then open Perform):
//!
//! ```text
//! cargo run --manifest-path src-tauri/Cargo.toml --example fake_ddj400            # the set, then exit
//! cargo run --manifest-path src-tauri/Cargo.toml --example fake_ddj400 -- --hold  # then keep playing
//! cargo run --manifest-path src-tauri/Cargo.toml --example fake_ddj400 -- --flx4  # as a DDJ-FLX4
//! ```
//!
//! `--hold` leaves both decks playing and moves the crossfader and EQs gently until Ctrl+C, for
//! looking at the page. macOS and Linux only: Windows has no virtual MIDI ports.

#[cfg(unix)]
#[allow(dead_code)] // the fake has a hand for every control; this script moves some of them
#[path = "../src/perform/midi/fake_ddj400.rs"]
mod fake_ddj400;

#[cfg(unix)]
fn main() {
    if let Err(e) = unix::run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

#[cfg(not(unix))]
fn main() {
    eprintln!("The fake DDJ-400 needs virtual MIDI ports, which only macOS and Linux have.");
    std::process::exit(1);
}

#[cfg(unix)]
mod unix {
    use std::error::Error;
    use std::sync::mpsc::{Receiver, channel};
    use std::thread::sleep;
    use std::time::{Duration, Instant};

    use midir::os::unix::{VirtualInput, VirtualOutput};
    use midir::{Ignore, MidiInput, MidiOutput, MidiOutputConnection};

    use super::fake_ddj400::{EqBand, FakeDdj400, Message, PadMode, Side};

    type Outcome<T> = Result<T, Box<dyn Error>>;

    /// What the app sends a DDJ-400 first: a question about where its knobs stand.
    const DDJ400_GREETING: [u8; 12] = [
        0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x02, 0x06, 0x00, 0x03, 0x01, 0xF7,
    ];
    /// What it sends a DDJ-FLX4 first and then every 200 ms.
    const FLX4_GREETING: [u8; 12] = [
        0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7,
    ];
    /// Songs can take a few seconds to decode.
    const LOAD_WAIT: Duration = Duration::from_secs(20);
    const LIGHT_WAIT: Duration = Duration::from_secs(2);
    const APP_WAIT: Duration = Duration::from_secs(300);
    /// One turn of a record at 33⅓.
    const TURN: Duration = Duration::from_millis(1800);
    const TICKS_PER_TURN: i32 = 720;

    struct Controller {
        hands: FakeDdj400,
        to_app: MidiOutputConnection,
        from_app: Receiver<Vec<u8>>,
        failures: u32,
    }

    impl Controller {
        fn send(&mut self, messages: Vec<Message>) -> Outcome<()> {
            for message in messages {
                self.to_app.send(&message)?;
            }
            Ok(())
        }

        /// Sends each message apart, as a hand moving a control over `spread`.
        fn send_over(&mut self, messages: Vec<Message>, spread: Duration) -> Outcome<()> {
            let count = u32::try_from(messages.len().max(1)).unwrap_or(u32::MAX);
            for message in messages {
                self.to_app.send(&message)?;
                sleep(spread / count);
            }
            Ok(())
        }

        /// Takes what the app sent so far into the fake's lights.
        fn listen(&mut self) {
            while let Ok(message) = self.from_app.try_recv() {
                self.hands.receive(&message);
            }
        }

        /// Waits until the lights say `what`; counts a failure when they never do.
        fn expect(&mut self, what: &str, within: Duration, lit: impl Fn(&FakeDdj400) -> bool) {
            let until = Instant::now() + within;
            loop {
                self.listen();
                if lit(&self.hands) {
                    println!("ok    {what}");
                    return;
                }
                if Instant::now() >= until {
                    println!("FAIL  {what}");
                    self.failures += 1;
                    return;
                }
                sleep(Duration::from_millis(10));
            }
        }

        /// Waits for the app's greeting, ignoring everything else.
        fn wait_for_greeting(&mut self, greeting: &[u8]) -> bool {
            let until = Instant::now() + APP_WAIT;
            while let Some(left) = until.checked_duration_since(Instant::now()) {
                match self.from_app.recv_timeout(left) {
                    Ok(message) if message == greeting => return true,
                    Ok(message) => self.hands.receive(&message),
                    Err(_) => return false,
                }
            }
            false
        }
    }

    pub fn run() -> Outcome<()> {
        let arguments: Vec<String> = std::env::args().skip(1).collect();
        let hold = arguments.iter().any(|a| a == "--hold");
        let flx4 = arguments.iter().any(|a| a == "--flx4");
        let (port_name, greeting) = if flx4 {
            ("DDJ-FLX4", FLX4_GREETING)
        } else {
            ("DDJ-400", DDJ400_GREETING)
        };

        let (heard, from_app) = channel();
        let mut input = MidiInput::new("fake controller lights")?;
        input.ignore(Ignore::None);
        let _lights = input
            .create_virtual(
                port_name,
                move |_, message, ()| {
                    let _ = heard.send(message.to_vec());
                },
                (),
            )
            .map_err(|e| e.to_string())?;
        let to_app = MidiOutput::new("fake controller")?
            .create_virtual(port_name)
            .map_err(|e| e.to_string())?;
        let mut controller = Controller {
            hands: FakeDdj400::new(),
            to_app,
            from_app,
            failures: 0,
        };

        println!("A fake {port_name} is plugged in. Open Perform in dubpl8.");
        if !controller.wait_for_greeting(&greeting) {
            return Err("the app never greeted the controller".into());
        }
        println!("ok    the app greeted the controller");
        let positions = controller.hands.answer_positions();
        controller.send(positions)?;
        controller.expect("every light set at the start", LIGHT_WAIT, |c| {
            c.was_told(0x90, 0x0B) && c.was_told(0x91, 0x0B) && c.was_told(0x94, 0x47)
        });

        play_the_set(&mut controller)?;

        if controller.failures > 0 {
            return Err(format!("{} checks failed", controller.failures).into());
        }
        println!("Every check passed.");
        if hold {
            keep_playing(&mut controller)?;
        }
        Ok(())
    }

    fn play_the_set(c: &mut Controller) -> Outcome<()> {
        let second = Duration::from_secs(1);

        let hand = c.hands.turn_browse(1);
        c.send(hand)?;
        let hand = c.hands.press_load(Side::Left);
        c.send(hand)?;
        c.expect("deck one loaded", LOAD_WAIT, |c| c.loaded_lit(Side::Left));
        let hand = c.hands.turn_browse(1);
        c.send(hand)?;
        let hand = c.hands.press_load(Side::Right);
        c.send(hand)?;
        c.expect("deck two loaded", LOAD_WAIT, |c| c.loaded_lit(Side::Right));
        c.expect("CUE lit on a loaded deck", LIGHT_WAIT, |c| {
            c.cue_lit(Side::Left)
        });

        let hand = c.hands.move_crossfader(0.0);
        c.send(hand)?;
        let hand = c.hands.press_play(Side::Left);
        c.send(hand)?;
        c.expect("deck one plays", LIGHT_WAIT, |c| c.play_lit(Side::Left));
        c.expect("its level lights move", LIGHT_WAIT, |c| {
            c.level(Side::Left) > 0
        });
        sleep(second);

        let hand = c.hands.turn_eq(Side::Left, EqBand::High, 0.8);
        c.send_over(hand, second / 2)?;
        let hand = c.hands.press_headphone_cue(Side::Right);
        c.send(hand)?;
        c.expect("deck two in the headphones", LIGHT_WAIT, |c| {
            c.headphone_cue_lit(Side::Right)
        });
        let hand = c.hands.press_play(Side::Right);
        c.send(hand)?;
        c.expect("deck two plays", LIGHT_WAIT, |c| c.play_lit(Side::Right));
        let hand = c.hands.press_sync(Side::Right);
        c.send(hand)?;
        c.expect("deck two follows deck one", LIGHT_WAIT, |c| {
            c.sync_lit(Side::Right)
        });
        sleep(second);

        let hand = c.hands.turn_eq(Side::Left, EqBand::Low, 0.0);
        c.send_over(hand, second / 2)?;
        for step in 1..=20_u8 {
            let hand = c.hands.move_crossfader(f32::from(step) / 20.0);
            c.send(hand)?;
            sleep(Duration::from_millis(150));
        }

        // A pad the song already has a hot cue on is left alone: pressing it would not set one,
        // and clearing it afterwards would delete a cue from the library.
        c.listen();
        let free_pad = (0..8).find(|pad| !c.hands.pad_lit(Side::Right, PadMode::HotCue, *pad));
        if let Some(pad) = free_pad {
            let hand = c.hands.press_pad(Side::Right, PadMode::HotCue, pad);
            c.send(hand)?;
            c.expect("a hot cue set on deck two", LIGHT_WAIT, |c| {
                c.pad_lit(Side::Right, PadMode::HotCue, pad)
            });
            sleep(second);
            let hand = c.hands.press_pad(Side::Right, PadMode::HotCue, pad);
            c.send(hand)?;
            sleep(second);
        } else {
            println!("skip  the song has all eight hot cues: none set or cleared");
        }

        let hand = c.hands.press_pad(Side::Right, PadMode::BeatLoop, 4);
        c.send(hand)?;
        c.expect("in a 4-beat loop", LIGHT_WAIT, |c| {
            c.reloop_lit(Side::Right) && c.pad_lit(Side::Right, PadMode::BeatLoop, 4)
        });
        sleep(2 * second);
        let hand = c.hands.press_reloop(Side::Right);
        c.send(hand)?;
        c.expect("out of the loop", LIGHT_WAIT, |c| {
            !c.reloop_lit(Side::Right)
        });

        let hand = c.hands.turn_jog(Side::Right, -TICKS_PER_TURN / 4, true);
        c.send_over(hand, TURN / 4)?;
        let hand = c.hands.turn_jog(Side::Right, TICKS_PER_TURN / 4, true);
        c.send_over(hand, TURN / 4)?;

        let hand = c.hands.turn_effect_depth(0.6);
        c.send(hand)?;
        let hand = c.hands.press_effect_on_off();
        c.send(hand)?;
        c.expect("the echo on", LIGHT_WAIT, FakeDdj400::effect_lit);
        sleep(2 * second);
        let hand = c.hands.press_effect_on_off();
        c.send(hand)?;
        c.expect("the echo off", LIGHT_WAIT, |c| !c.effect_lit());

        if let Some(pad) = free_pad {
            let hand = c
                .hands
                .press_pad_with_shift(Side::Right, PadMode::HotCue, pad);
            c.send(hand)?;
            c.expect("the hot cue cleared", LIGHT_WAIT, |c| {
                !c.pad_lit(Side::Right, PadMode::HotCue, pad)
            });
        }

        let hand = c.hands.press_play(Side::Left);
        c.send(hand)?;
        c.expect("deck one stops", LIGHT_WAIT, |c| !c.play_lit(Side::Left));
        Ok(())
    }

    /// Both decks playing, the crossfader and the EQs moving slowly, until Ctrl+C.
    fn keep_playing(c: &mut Controller) -> Outcome<()> {
        println!("Holding: both decks play until Ctrl+C.");
        c.listen();
        for side in [Side::Left, Side::Right] {
            if !c.hands.play_lit(side) {
                let hand = c.hands.press_play(side);
                c.send(hand)?;
            }
        }
        let started = Instant::now();
        loop {
            let at = started.elapsed().as_secs_f32();
            let crossfader = 0.5 + 0.4 * (at / 8.0).sin();
            let hand = c.hands.move_crossfader(crossfader);
            c.send(hand)?;
            let hand = c
                .hands
                .turn_eq(Side::Left, EqBand::Low, 0.5 + 0.3 * (at / 5.0).sin());
            c.send(hand)?;
            let hand = c
                .hands
                .turn_eq(Side::Right, EqBand::High, 0.5 + 0.3 * (at / 3.0).cos());
            c.send(hand)?;
            c.listen();
            sleep(Duration::from_millis(100));
        }
    }
}
