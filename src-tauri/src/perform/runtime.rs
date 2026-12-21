//! A performance running. One thread of its own owns the sound card and the controller's ports:
//! it passes songs to the engine, tells the page and the controller's lights how the decks stand
//! about thirty times a second, keeps hot cues set on a deck in the library, and plays through
//! the output the DJ chose, moving the decks to another card when that one comes or goes.

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use tokio::sync::oneshot;

use super::callback::{Lines, LoadNumber, ToEngine};
use super::control::{Action, Browse, Control, Deck};
use super::engine::Engine;
use super::library::DeckSongFacts;
use super::midi::ports::{ActionSink, Change, ControllerLink};
use super::output::{self, Output, Target};
use super::session::{HotCueChanges, OutputChoice, OutputInfo, PerformState, Session};
use super::song::Song;
use super::state::Snapshot;
use crate::error::Error;

/// What a performance needs from the app around it.
pub trait Surroundings: Send + Sync + 'static {
    /// Tells the page how the decks stand (`perform-state`).
    fn show(&self, state: &PerformState);
    /// Passes the browse knob and LOAD on to the page (`perform-browse`).
    fn browse(&self, browse: Browse);
    /// Keeps hot cues set on a deck in the library.
    fn keep_hot_cues(&self, changes: &HotCueChanges);
}

/// How often the session's thread wakes when nothing is sent to it.
const TICK: Duration = Duration::from_millis(5);
/// How often the page and the lights are told how the decks stand.
const SHOW_EVERY: Duration = Duration::from_millis(33);
/// How often a missing sound card, or a better one than the card playing, is looked for again.
const RETRY_OUTPUT_EVERY: Duration = Duration::from_secs(2);
/// How long starting, or choosing another output, waits for the sound card to open.
const START_WAIT: Duration = Duration::from_secs(10);
/// The rate of the engine the page sees before a sound card is open.
const RATE_WITHOUT_OUTPUT: u32 = 48_000;

type LoadReply = oneshot::Sender<Result<(), Error>>;
type OutputReply = mpsc::Sender<Result<PerformState, Error>>;

/// Where controls go: the engine of the sound card playing now, swapped when the card changes.
#[derive(Clone, Default)]
struct EngineInbox(Arc<RwLock<Option<SyncSender<ToEngine>>>>);

impl EngineInbox {
    fn set(&self, to_engine: Option<SyncSender<ToEngine>>) {
        if let Ok(mut inbox) = self.0.write() {
            *inbox = to_engine;
        }
    }

    /// Drops the control when no card plays or the engine is too far behind to take it.
    fn send(&self, control: Control) {
        let Ok(inbox) = self.0.read() else {
            return;
        };
        if let Some(to_engine) = inbox.as_ref()
            && let Err(TrySendError::Full(_)) = to_engine.try_send(ToEngine::Control(control))
        {
            log::debug!("the engine is behind; a control was dropped");
        }
    }
}

enum ToSession {
    Load(Box<LoadRequest>),
    /// Plays through what the choice comes to; answers how the decks stand then.
    Output(OutputChoice, OutputReply),
    Stop,
}

struct LoadRequest {
    deck: Deck,
    song: Arc<Song>,
    facts: DeckSongFacts,
    reply: LoadReply,
}

struct Running {
    to_session: mpsc::Sender<ToSession>,
    inbox: EngineInbox,
    thread: JoinHandle<()>,
}

impl Running {
    fn choose_output(&self, choice: OutputChoice) -> Result<PerformState, Error> {
        let (reply, answer) = mpsc::channel();
        self.to_session
            .send(ToSession::Output(choice, reply))
            .map_err(|_| not_started())?;
        answer
            .recv_timeout(START_WAIT)
            .map_err(|_| Error::Msg("The sound output did not open in time.".to_owned()))?
    }
}

/// The performance, when one is running; one per app.
#[derive(Default)]
pub struct Performance {
    running: Mutex<Option<Running>>,
}

impl Performance {
    /// Opens the output `choice` comes to and looks for a controller. Again while running, plays
    /// through what `choice` comes to and says how the decks stand.
    pub fn start(
        &self,
        surroundings: Arc<dyn Surroundings>,
        choice: OutputChoice,
    ) -> Result<PerformState, Error> {
        let mut running = self.running.lock().map_err(|_| Error::Lock)?;
        if let Some(running) = running.as_ref()
            && !running.thread.is_finished()
        {
            return running.choose_output(choice);
        }
        let (to_session, commands) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let inbox = EngineInbox::default();
        let thread = SessionThread::new(surroundings, inbox.clone(), choice);
        let thread = std::thread::Builder::new()
            .name("perform".to_owned())
            .spawn(move || thread.run(&commands, &ready))?;
        let state = started
            .recv_timeout(START_WAIT)
            .map_err(|_| Error::Msg("The sound output did not open in time.".to_owned()))?;
        *running = Some(Running {
            to_session,
            inbox,
            thread,
        });
        Ok(state)
    }

    /// Moves the decks to the output `choice` comes to, as they stand, playing or not. Fails
    /// with the reason when that output would not open; the computer's own plays then.
    pub fn set_output(&self, choice: OutputChoice) -> Result<PerformState, Error> {
        let running = self.running.lock().map_err(|_| Error::Lock)?;
        running
            .as_ref()
            .ok_or_else(not_started)?
            .choose_output(choice)
    }

    /// Closes the sound card and lets go of the controller, its lights out.
    pub fn stop(&self) -> Result<(), Error> {
        let running = self.running.lock().map_err(|_| Error::Lock)?.take();
        if let Some(running) = running {
            let _ = running.to_session.send(ToSession::Stop);
            if running.thread.join().is_err() {
                log::warn!("the performance's thread ended in a panic");
            }
        }
        Ok(())
    }

    pub fn control(&self, control: Control) -> Result<(), Error> {
        let running = self.running.lock().map_err(|_| Error::Lock)?;
        let running = running.as_ref().ok_or_else(not_started)?;
        running.inbox.send(control);
        Ok(())
    }

    /// Sends a decoded song to a deck; the answer comes when the deck has it.
    pub fn load(
        &self,
        deck: Deck,
        song: Arc<Song>,
        facts: DeckSongFacts,
    ) -> Result<oneshot::Receiver<Result<(), Error>>, Error> {
        let running = self.running.lock().map_err(|_| Error::Lock)?;
        let running = running.as_ref().ok_or_else(not_started)?;
        let (reply, answer) = oneshot::channel();
        running
            .to_session
            .send(ToSession::Load(Box::new(LoadRequest {
                deck,
                song,
                facts,
                reply,
            })))
            .map_err(|_| not_started())?;
        Ok(answer)
    }
}

fn not_started() -> Error {
    Error::Msg("Performance mode is not on.".to_owned())
}

struct SessionThread {
    session: Session,
    surroundings: Arc<dyn Surroundings>,
    inbox: EngineInbox,
    choice: OutputChoice,
    output: Option<(Output, Lines)>,
    /// The chosen output when it was not plugged in, the last time the outputs were listed.
    unplugged: Option<String>,
    output_tried_at: Instant,
    controller: ControllerLink,
    waiting: Vec<(LoadNumber, LoadReply)>,
    snapshot: Snapshot,
    shown_at: Instant,
}

impl SessionThread {
    fn new(surroundings: Arc<dyn Surroundings>, inbox: EngineInbox, choice: OutputChoice) -> Self {
        let sink_inbox = inbox.clone();
        let sink_surroundings = Arc::clone(&surroundings);
        let sinks = Box::new(move || -> ActionSink {
            let inbox = sink_inbox.clone();
            let surroundings = Arc::clone(&sink_surroundings);
            Box::new(move |action| match action {
                Action::Control(control) => inbox.send(control),
                Action::Browse(browse) => surroundings.browse(browse),
            })
        });
        let now = Instant::now();
        Self {
            session: Session::default(),
            surroundings,
            inbox,
            choice,
            output: None,
            unplugged: None,
            output_tried_at: now,
            controller: ControllerLink::new(sinks),
            waiting: Vec::new(),
            snapshot: Engine::new(RATE_WITHOUT_OUTPUT).snapshot(),
            shown_at: now,
        }
    }

    fn run(mut self, commands: &Receiver<ToSession>, ready: &mpsc::Sender<PerformState>) {
        self.controller.poll(Instant::now());
        let _ = self.follow_choice();
        let _ = ready.send(self.state());
        loop {
            match commands.recv_timeout(TICK) {
                Ok(ToSession::Load(request)) => self.load(*request),
                Ok(ToSession::Output(choice, reply)) => {
                    self.choice = choice;
                    let opened = self.follow_choice();
                    self.show();
                    let _ = reply.send(opened.map(|()| self.state()));
                }
                Ok(ToSession::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) => {}
            }
            let now = Instant::now();
            self.take_from_engine();
            // A controller's card usually comes with its MIDI ports: look for it at once.
            let controller_came = matches!(self.controller.poll(now), Some(Change::Connected(_)));
            let unsettled = self.output.as_ref().is_none_or(|(output, _)| {
                output.is_gone() || !self.choice.settled_on(&output.target)
            });
            if unsettled
                && (controller_came
                    || now.duration_since(self.output_tried_at) >= RETRY_OUTPUT_EVERY)
            {
                let _ = self.follow_choice();
            }
            if now.duration_since(self.shown_at) >= SHOW_EVERY {
                self.shown_at = now;
                self.show();
            }
        }
        self.controller.darken();
        self.inbox.set(None);
        self.output = None;
        for (_, reply) in self.waiting.drain(..) {
            let _ = reply.send(Err(not_started()));
        }
    }

    fn state(&self) -> PerformState {
        self.session.state(
            &self.snapshot,
            self.controller.model().map(|model| model.name().to_owned()),
            self.output.as_ref().map(|(output, _)| OutputInfo {
                unplugged: self.unplugged.clone(),
                ..output.info.clone()
            }),
        )
    }

    fn show(&mut self) {
        self.surroundings.show(&self.state());
        self.controller.show(&self.snapshot);
    }

    fn load(&mut self, request: LoadRequest) {
        let LoadRequest {
            deck,
            song,
            facts,
            reply,
        } = request;
        let Some((_, lines)) = self.output.as_ref() else {
            let _ = reply.send(Err(Error::Msg(
                "There is no sound output to play the song on.".to_owned(),
            )));
            return;
        };
        let (command, number) = self.session.load(deck, song, facts);
        match lines.to_engine.try_send(command) {
            Ok(()) => self.waiting.push((number, reply)),
            Err(_) => {
                let _ = reply.send(Err(Error::Msg("The decks are busy; try again.".to_owned())));
            }
        }
    }

    fn take_from_engine(&mut self) {
        let Some((_, lines)) = self.output.as_ref() else {
            return;
        };
        let arrived: Vec<LoadNumber> = lines
            .released
            .try_iter()
            .map(|released| {
                // The song a load replaced is let go of here, away from the sound card's thread.
                drop(released.replaced);
                released.number
            })
            .collect();
        let published = lines.published.try_iter().last();
        for number in arrived {
            self.answer(number);
        }
        if let Some(published) = published {
            self.snapshot = published.snapshot;
            for changes in self.session.published(&published) {
                self.surroundings.keep_hot_cues(&changes);
            }
        }
    }

    fn answer(&mut self, number: LoadNumber) {
        if let Some(at) = self
            .waiting
            .iter()
            .position(|(waiting, _)| *waiting == number)
        {
            let (_, reply) = self.waiting.swap_remove(at);
            let _ = reply.send(Ok(()));
        }
    }

    /// Lists the outputs plugged in and plays through what the choice comes to, when that is not
    /// the card playing or the card went away. Fails when that output would not open.
    fn follow_choice(&mut self) -> Result<(), Error> {
        self.output_tried_at = Instant::now();
        let plugged_in = output::plugged_in();
        self.unplugged = self.choice.unplugged(&plugged_in);
        let target = self.choice.target(&plugged_in);
        let playing = self
            .output
            .as_ref()
            .is_some_and(|(output, _)| !output.is_gone() && output.target == target);
        if playing {
            return Ok(());
        }
        self.open_output(&target)
    }

    /// Plays through a new card, the decks and mixer put back as they stood. When a named
    /// output would not open, the computer's own plays and the reason is given back.
    fn open_output(&mut self, target: &Target) -> Result<(), Error> {
        // The latest snapshot, so the songs go back where they are now.
        self.take_from_engine();
        self.inbox.set(None);
        self.output = None;
        let (opened, refused) = match output::open(target) {
            Ok(opened) => (opened, None),
            Err(refused) if *target != Target::ComputerDefault => {
                log::warn!("{target:?} would not open: {refused}");
                let (mut output, lines, fresh) = output::open(&Target::ComputerDefault)
                    .inspect_err(|e| log::warn!("no sound output: {e}"))?;
                output.target = target.clone();
                ((output, lines, fresh), Some(refused))
            }
            Err(refused) => {
                log::warn!("no sound output: {refused}");
                return Err(refused);
            }
        };
        let (output, lines, fresh) = opened;
        for command in self.session.restore(&fresh) {
            if lines.to_engine.try_send(command).is_err() {
                log::warn!("a control was lost putting the decks back");
            }
        }
        // Loads on the old card come back as part of the decks put back.
        for (_, reply) in self.waiting.drain(..) {
            let _ = reply.send(Ok(()));
        }
        log::info!("playing through {}", output.info.name);
        self.inbox.set(Some(lines.to_engine.clone()));
        self.output = Some((output, lines));
        refused.map_or(Ok(()), Err)
    }
}

#[cfg(all(test, unix))]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod tests {
    use std::sync::mpsc::Receiver;

    use midir::os::unix::{VirtualInput, VirtualOutput};
    use midir::{Ignore, MidiInput, MidiOutput, MidiOutputConnection};

    use super::super::control::Pad;
    use super::super::library::AudioPrint;
    use super::super::midi::fake_ddj400::{FakeDdj400, Message, PadMode, Side};
    use super::*;

    #[derive(Default)]
    struct Recorded {
        states: Mutex<Vec<PerformState>>,
        browsed: Mutex<Vec<Browse>>,
        kept: Mutex<Vec<HotCueChanges>>,
    }

    impl Surroundings for Recorded {
        fn show(&self, state: &PerformState) {
            self.states.lock().expect("lock").push(state.clone());
        }
        fn browse(&self, browse: Browse) {
            self.browsed.lock().expect("lock").push(browse);
        }
        fn keep_hot_cues(&self, changes: &HotCueChanges) {
            self.kept.lock().expect("lock").push(changes.clone());
        }
    }

    impl Recorded {
        fn last_state(&self) -> PerformState {
            self.states
                .lock()
                .expect("lock")
                .last()
                .cloned()
                .expect("told the page")
        }
    }

    /// The fake on virtual ports, as the example puts it there.
    struct PluggedIn {
        hands: FakeDdj400,
        to_app: MidiOutputConnection,
        from_app: Receiver<Vec<u8>>,
        _lights: midir::MidiInputConnection<()>,
    }

    impl PluggedIn {
        fn new() -> Self {
            let (heard, from_app) = mpsc::channel();
            let mut input = MidiInput::new("fake ddj-400 lights").expect("midi");
            input.ignore(Ignore::None);
            let lights = input
                .create_virtual(
                    "DDJ-400",
                    move |_, message, ()| {
                        let _ = heard.send(message.to_vec());
                    },
                    (),
                )
                .expect("a virtual input");
            let to_app = MidiOutput::new("fake ddj-400")
                .expect("midi")
                .create_virtual("DDJ-400")
                .expect("a virtual output");
            Self {
                hands: FakeDdj400::new(),
                to_app,
                from_app,
                _lights: lights,
            }
        }

        fn send(&mut self, messages: Vec<Message>) {
            for message in messages {
                self.to_app.send(&message).expect("sent");
            }
        }

        /// Takes what the app sent for a while; true once a message was the greeting.
        fn listen(&mut self, for_how_long: Duration) -> bool {
            let mut greeted = false;
            let until = Instant::now() + for_how_long;
            while let Some(left) = until.checked_duration_since(Instant::now()) {
                match self.from_app.recv_timeout(left) {
                    Ok(message) => {
                        greeted |= message.first() == Some(&0xF0);
                        self.hands.receive(&message);
                    }
                    Err(_) => break,
                }
            }
            greeted
        }
    }

    fn quiet_tone(seconds: u32) -> Arc<Song> {
        const RATE: u32 = 44_100;
        #[allow(clippy::cast_precision_loss)] // a few seconds of frames
        let frames = (0..RATE * seconds)
            .map(|n| {
                let sample = (n as f32 / RATE as f32 * 440.0 * std::f32::consts::TAU).sin() * 0.02;
                [sample, sample]
            })
            .collect();
        Arc::new(Song::new(RATE, frames))
    }

    /// Opens real virtual MIDI ports with the fake DDJ-400 on them and plays a quiet tone through
    /// the computer's sound output for about a second: the ports, the mapping, the lights, the
    /// sound card and the session's thread together, as in the app. Needs a sound output and
    /// MIDI, so it only runs when asked:
    ///
    /// `cargo test --manifest-path src-tauri/Cargo.toml perform::runtime -- --ignored`
    #[test]
    #[ignore = "opens virtual MIDI ports and the sound card"]
    fn a_fake_controller_plays_through_the_sound_card() {
        let mut fake = PluggedIn::new();
        let recorded = Arc::new(Recorded::default());
        let performance = Performance::default();
        let started = performance
            .start(recorded.clone(), OutputChoice::Automatic)
            .expect("started");
        assert_eq!(started.controller.as_deref(), Some("DDJ-400"));
        let output = started.output.expect("a sound output");
        println!(
            "playing through {} (headphones: {})",
            output.name, output.headphones
        );
        assert!(
            fake.listen(Duration::from_millis(500)),
            "the app greeted the controller"
        );
        assert!(fake.hands.was_told(0x90, 0x0B), "every light set once");

        let positions = fake.hands.answer_positions();
        fake.send(positions);
        let facts = DeckSongFacts {
            track_id: 1,
            audio_print: Some(AudioPrint::from("a test tone".to_owned())),
            start: 0.0,
            hot_cues: Default::default(),
            grid: None,
        };
        performance
            .load(Deck::One, quiet_tone(5), facts)
            .expect("sent")
            .blocking_recv()
            .expect("answered")
            .expect("loaded");

        let hand = fake.hands.press_load(Side::Right);
        fake.send(hand);
        let hand = fake.hands.move_crossfader(0.0);
        fake.send(hand);
        let hand = fake.hands.press_play(Side::Left);
        fake.send(hand);
        fake.listen(Duration::from_millis(600));
        assert!(fake.hands.loaded_lit(Side::Left));
        assert!(
            fake.hands.play_lit(Side::Left),
            "the play light came back over MIDI"
        );
        let playing = recorded.last_state();
        assert!(playing.snapshot.decks[0].playing);
        assert!(
            playing.snapshot.decks[0].position > 0.3,
            "{}",
            playing.snapshot.decks[0].position
        );
        assert_eq!(playing.tracks, [Some(1), None]);
        assert_eq!(
            *recorded.browsed.lock().expect("lock"),
            vec![Browse::Load { deck: Deck::Two }]
        );

        let hand = fake.hands.press_pad(Side::Left, PadMode::HotCue, 3);
        fake.send(hand);
        fake.listen(Duration::from_millis(300));
        assert!(fake.hands.pad_lit(Side::Left, PadMode::HotCue, 3));
        let kept = recorded.kept.lock().expect("lock").clone();
        assert_eq!(kept.len(), 1, "{kept:?}");
        assert_eq!(kept[0].changes[0].0, Pad::new(3).expect("a pad"));

        performance.stop().expect("stopped");
        fake.listen(Duration::from_millis(200));
        assert!(!fake.hands.play_lit(Side::Left), "the lights go out");
        assert!(!fake.hands.pad_lit(Side::Left, PadMode::HotCue, 3));
    }

    /// Unplugs the fake and plugs it back in while a performance runs. Run as the test above.
    #[test]
    #[ignore = "opens virtual MIDI ports and the sound card"]
    fn a_controller_unplugged_and_plugged_back_in_is_found_again() {
        let recorded = Arc::new(Recorded::default());
        let performance = Performance::default();
        let started = performance
            .start(recorded.clone(), OutputChoice::Automatic)
            .expect("started");
        assert_eq!(started.controller, None, "nothing plugged in yet");

        let mut fake = PluggedIn::new();
        assert!(
            fake.listen(Duration::from_secs(3)),
            "found and greeted once plugged in"
        );
        assert_eq!(recorded.last_state().controller.as_deref(), Some("DDJ-400"));

        drop(fake);
        std::thread::sleep(Duration::from_secs(3));
        assert_eq!(
            recorded.last_state().controller,
            None,
            "gone once unplugged"
        );

        let mut fake = PluggedIn::new();
        assert!(fake.listen(Duration::from_secs(3)), "greeted again");
        assert!(fake.hands.was_told(0x90, 0x0B), "every light set again");
        assert_eq!(recorded.last_state().controller.as_deref(), Some("DDJ-400"));
        performance.stop().expect("stopped");
    }

    /// Plays a quiet tone, moves it to the computer's own output chosen by name and on to one
    /// that is not plugged in, and checks the deck plays on through each move. Run as the tests
    /// above.
    #[test]
    #[ignore = "opens the sound card"]
    fn a_playing_deck_moves_to_the_output_chosen() {
        let computers = output::devices()
            .into_iter()
            .find(|device| device.system_default)
            .expect("the computer's own output")
            .name;
        let recorded = Arc::new(Recorded::default());
        let performance = Performance::default();
        performance
            .start(recorded.clone(), OutputChoice::Automatic)
            .expect("started");
        let facts = DeckSongFacts {
            track_id: 1,
            audio_print: None,
            start: 0.0,
            hot_cues: Default::default(),
            grid: None,
        };
        performance
            .load(Deck::One, quiet_tone(5), facts)
            .expect("sent")
            .blocking_recv()
            .expect("answered")
            .expect("loaded");
        performance
            .control(Control::Play { deck: Deck::One })
            .expect("played");
        std::thread::sleep(Duration::from_millis(500));
        let before = recorded.last_state().snapshot.decks[0].position;

        let listing = Instant::now();
        let plugged_in = output::plugged_in();
        println!("listed {plugged_in:?} in {:?}", listing.elapsed());
        let moving = Instant::now();
        let moved = performance
            .set_output(OutputChoice::Named {
                name: computers.clone(),
            })
            .expect("moved");
        let output = moved.output.expect("an output");
        println!(
            "moved to {} (headphones: {}) in {:?}",
            output.name,
            output.headphones,
            moving.elapsed()
        );
        assert_eq!(output.name, computers);
        assert_eq!(output.unplugged, None);
        std::thread::sleep(Duration::from_millis(500));
        let after = recorded.last_state().snapshot.decks[0];
        assert!(after.playing, "still playing after the move");
        assert!(
            after.position > before + 0.3,
            "{before} then {}",
            after.position
        );
        assert_eq!(recorded.last_state().tracks, [Some(1), None]);

        let fell_back = performance
            .set_output(OutputChoice::Named {
                name: "Not plugged in".into(),
            })
            .expect("fell back");
        let output = fell_back.output.expect("an output");
        assert_eq!(output.unplugged.as_deref(), Some("Not plugged in"));
        std::thread::sleep(Duration::from_millis(300));
        assert!(recorded.last_state().snapshot.decks[0].playing);
        performance.stop().expect("stopped");
    }

    /// A tone of `seconds`, heard only for its first second and a half so a long run stays
    /// quiet.
    fn tone_that_fades_out(seconds: u32) -> Arc<Song> {
        const RATE: u32 = 44_100;
        let heard_for = RATE * 3 / 2;
        #[allow(clippy::cast_precision_loss)] // a few seconds of frames
        let frames = (0..RATE * seconds)
            .map(|n| {
                if n >= heard_for {
                    return [0.0; 2];
                }
                let sample = (n as f32 / RATE as f32 * 440.0 * std::f32::consts::TAU).sin() * 0.02;
                [sample, sample]
            })
            .collect();
        Arc::new(Song::new(RATE, frames))
    }

    /// Runs `examples/fake_ddj400.rs` against a session whose page loads a tone on LOAD: the
    /// example's whole script and checks, over real virtual ports. Build the example first:
    ///
    /// `cargo build --manifest-path src-tauri/Cargo.toml --example fake_ddj400`, then
    /// `cargo test --manifest-path src-tauri/Cargo.toml perform::runtime -- --ignored`
    #[test]
    #[ignore = "opens virtual MIDI ports and the sound card, and needs the example built"]
    fn the_example_fake_plays_its_set_against_a_session() {
        let this_test = std::env::current_exe().expect("this test");
        let example = this_test
            .ancestors()
            .map(|folder| folder.join("examples").join("fake_ddj400"))
            .find(|example| example.is_file())
            .expect("the example, built next to this test");

        let recorded = Arc::new(Recorded::default());
        let performance = Performance::default();
        performance
            .start(recorded.clone(), OutputChoice::Automatic)
            .expect("started");
        let mut fake = std::process::Command::new(&example)
            .spawn()
            .expect("the example runs");
        let mut loads_seen = 0;
        let finished = loop {
            if let Some(status) = fake.try_wait().expect("the example") {
                break status;
            }
            let loads: Vec<Deck> = recorded
                .browsed
                .lock()
                .expect("lock")
                .iter()
                .filter_map(|browse| match browse {
                    Browse::Load { deck } => Some(*deck),
                    _ => None,
                })
                .collect();
            for deck in loads.into_iter().skip(loads_seen) {
                loads_seen += 1;
                let facts = DeckSongFacts {
                    track_id: i64::from(u8::try_from(loads_seen).expect("a few")),
                    audio_print: None,
                    start: 0.0,
                    hot_cues: Default::default(),
                    grid: Some(super::super::engine::BeatGrid {
                        bpm: 120.0 + f64::from(u8::try_from(loads_seen).expect("a few")),
                        first_beat: 0.0,
                    }),
                };
                let answer = performance
                    .load(deck, tone_that_fades_out(120), facts)
                    .expect("sent");
                answer.blocking_recv().expect("answered").expect("loaded");
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        performance.stop().expect("stopped");
        assert!(finished.success(), "the example's checks: {finished}");
    }
}
