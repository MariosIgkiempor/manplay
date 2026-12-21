//! A performance running. One thread of its own owns the sound card and the controller's ports:
//! it passes songs to the engine, tells the page and the controller's lights how the decks stand
//! about thirty times a second, keeps hot cues set on a deck in the library, and plays through
//! the output the DJ chose, moving the decks to another card when that one comes or goes.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{JoinHandle, ThreadId};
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
    /// Keeps hot cues set on a deck in the library. Called on a thread of its own, one change
    /// after another in the order they were set, so it may wait for the database.
    fn keep_hot_cues(&self, changes: &HotCueChanges) -> Result<(), Error>;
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
    thread: JoinHandle<()>,
    /// Told to stop after it did not start in time; the next start waits for it to end.
    stopping: bool,
}

impl Running {
    /// Tells the session's thread to stop and waits for it to end.
    fn end(self) {
        let _ = self.to_session.send(ToSession::Stop);
        if self.thread.join().is_err() {
            log::warn!("the performance's thread ended in a panic");
        }
    }
}

/// The session's own end of its lines, as its thread is started with.
struct SessionLines {
    inbox: EngineInbox,
    choice: OutputChoice,
    commands: Receiver<ToSession>,
    ready: mpsc::Sender<Result<PerformState, Error>>,
}

fn not_in_time() -> Error {
    Error::Msg("The sound output did not open in time.".to_owned())
}

/// The performance, when one is running; one per app. Starting, stopping and moving the decks
/// to another output wait for the sound card without holding anything a control or a load
/// needs.
pub struct Performance {
    running: Mutex<Option<Running>>,
    /// Where the page's controls go while a performance is on.
    controls: RwLock<Option<EngineInbox>>,
    /// How long starting, or choosing another output, waits for the sound card to open.
    wait: Duration,
    /// The last load asked for on each deck, by `ask_to_load`.
    loads_asked: [AtomicU64; 2],
}

impl Default for Performance {
    fn default() -> Self {
        Self {
            running: Mutex::default(),
            controls: RwLock::default(),
            wait: START_WAIT,
            loads_asked: [AtomicU64::new(0), AtomicU64::new(0)],
        }
    }
}

/// A load asked for on a deck, before its song is read: only the latest asked for each deck, in
/// the performance it was asked in, goes on the deck.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoadAsked {
    deck: Deck,
    number: u64,
}

impl Performance {
    /// Opens the output `choice` comes to and looks for a controller. Again while running, plays
    /// through what `choice` comes to and says how the decks stand.
    pub fn start(
        &self,
        surroundings: Arc<dyn Surroundings>,
        choice: OutputChoice,
    ) -> Result<PerformState, Error> {
        self.start_with(choice, move |lines| {
            match SessionThread::new(surroundings, lines.inbox, lines.choice) {
                Ok(thread) => thread.run(&lines.commands, &lines.ready),
                Err(e) => {
                    let _ = lines.ready.send(Err(e));
                }
            }
        })
    }

    /// Starts `session` on a thread of its own, unless one runs: never more than one at a time.
    fn start_with(
        &self,
        choice: OutputChoice,
        session: impl FnOnce(SessionLines) + Send + 'static,
    ) -> Result<PerformState, Error> {
        let mut running = self.running.lock().map_err(|_| Error::Lock)?;
        if let Some(on) = running.as_ref()
            && !on.stopping
            && !on.thread.is_finished()
        {
            let to_session = on.to_session.clone();
            drop(running);
            return self.choose_output(&to_session, choice);
        }
        // One that ended, or that was told to stop and may still be opening a sound card.
        if let Some(old) = running.take() {
            old.end();
        }
        let (to_session, commands) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let inbox = EngineInbox::default();
        let lines = SessionLines {
            inbox: inbox.clone(),
            choice,
            commands,
            ready,
        };
        self.forget_loads_asked();
        let thread = std::thread::Builder::new()
            .name("perform".to_owned())
            .spawn(move || session(lines))?;
        let this_one = thread.thread().id();
        *running = Some(Running {
            to_session,
            thread,
            stopping: false,
        });
        self.set_controls(Some(inbox));
        drop(running);
        let started = started
            .recv_timeout(self.wait)
            .map_err(|_| not_in_time())
            .flatten();
        if started.is_err() {
            self.give_up_on(this_one);
        }
        started
    }

    /// Tells a session that did not start, or not in time, to stop, keeping it for the next
    /// start or stop to wait for.
    fn give_up_on(&self, thread: ThreadId) {
        let Ok(mut running) = self.running.lock() else {
            return;
        };
        if let Some(on) = running.as_mut()
            && on.thread.thread().id() == thread
        {
            on.stopping = true;
            let _ = on.to_session.send(ToSession::Stop);
            self.set_controls(None);
        }
    }

    fn set_controls(&self, inbox: Option<EngineInbox>) {
        if let Ok(mut controls) = self.controls.write() {
            *controls = inbox;
        }
    }

    /// The running session's line, taken without waiting for anything else.
    fn to_session(&self) -> Result<mpsc::Sender<ToSession>, Error> {
        let running = self.running.lock().map_err(|_| Error::Lock)?;
        running
            .as_ref()
            .filter(|on| !on.stopping)
            .map(|on| on.to_session.clone())
            .ok_or_else(not_started)
    }

    fn choose_output(
        &self,
        to_session: &mpsc::Sender<ToSession>,
        choice: OutputChoice,
    ) -> Result<PerformState, Error> {
        let (reply, answer) = mpsc::channel();
        to_session
            .send(ToSession::Output(choice, reply))
            .map_err(|_| not_started())?;
        match answer.recv_timeout(self.wait) {
            Ok(opened) => opened,
            Err(RecvTimeoutError::Timeout) => Err(not_in_time()),
            Err(RecvTimeoutError::Disconnected) => Err(not_started()),
        }
    }

    /// Moves the decks to the output `choice` comes to, as they stand, playing or not. Fails
    /// with the reason when that output would not open; the computer's own plays then.
    pub fn set_output(&self, choice: OutputChoice) -> Result<PerformState, Error> {
        let to_session = self.to_session()?;
        self.choose_output(&to_session, choice)
    }

    /// Closes the sound card and lets go of the controller, its lights out. A start asked
    /// meanwhile waits for this to end.
    pub fn stop(&self) -> Result<(), Error> {
        let mut running = self.running.lock().map_err(|_| Error::Lock)?;
        self.set_controls(None);
        self.forget_loads_asked();
        if let Some(old) = running.take() {
            old.end();
        }
        Ok(())
    }

    /// Loads asked for before now go nowhere.
    fn forget_loads_asked(&self) {
        for asked in &self.loads_asked {
            asked.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// Asks for a load on `deck`, before its song is read; loads asked for on the deck before
    /// this one no longer go on it.
    pub fn ask_to_load(&self, deck: Deck) -> LoadAsked {
        let number = self.loads_asked[deck.index()].fetch_add(1, Ordering::SeqCst) + 1;
        LoadAsked { deck, number }
    }

    pub fn control(&self, control: Control) -> Result<(), Error> {
        let controls = self.controls.read().map_err(|_| Error::Lock)?;
        controls.as_ref().ok_or_else(not_started)?.send(control);
        Ok(())
    }

    /// Sends a decoded song to the deck it was asked for on; the answer comes when the deck has
    /// it. Refused when another load was asked for on the deck since, or the performance it was
    /// asked in has stopped.
    pub fn load(
        &self,
        asked: LoadAsked,
        song: Arc<Song>,
        facts: DeckSongFacts,
    ) -> Result<oneshot::Receiver<Result<(), Error>>, Error> {
        let LoadAsked { deck, number } = asked;
        // Held while sending, so a later load asked for is sent after this one.
        let running = self.running.lock().map_err(|_| Error::Lock)?;
        if self.loads_asked[deck.index()].load(Ordering::SeqCst) != number {
            return Err(Error::Msg(
                "Another song was asked for on this deck since.".to_owned(),
            ));
        }
        let to_session = running
            .as_ref()
            .filter(|on| !on.stopping)
            .map(|on| &on.to_session)
            .ok_or_else(not_started)?;
        let (reply, answer) = oneshot::channel();
        to_session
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

/// Keeps hot cues set on a deck in the library on a thread of its own, in the order they were
/// set, so a slow database never holds up the decks or the lights. Dropped, it finishes the
/// writes asked for before it ends.
struct CueWriter {
    to_writer: Option<mpsc::Sender<HotCueChanges>>,
    answers: Receiver<(HotCueChanges, Result<(), Error>)>,
    thread: Option<JoinHandle<()>>,
}

impl CueWriter {
    fn start(surroundings: Arc<dyn Surroundings>) -> Result<Self, Error> {
        let (to_writer, writes) = mpsc::channel::<HotCueChanges>();
        let (answer, answers) = mpsc::channel();
        let thread = std::thread::Builder::new()
            .name("perform-cues".to_owned())
            .spawn(move || {
                for write in writes {
                    let kept = surroundings.keep_hot_cues(&write);
                    let _ = answer.send((write, kept));
                }
            })?;
        Ok(Self {
            to_writer: Some(to_writer),
            answers,
            thread: Some(thread),
        })
    }

    /// Asks for `write` without waiting for it; its answer comes from `answered`.
    fn ask(&self, write: HotCueChanges) -> Result<(), (HotCueChanges, Error)> {
        let gone = || Error::Msg("the hot cue writer stopped".to_owned());
        match &self.to_writer {
            Some(to_writer) => to_writer.send(write).map_err(|unsent| (unsent.0, gone())),
            None => Err((write, gone())),
        }
    }

    fn answered(&self) -> impl Iterator<Item = (HotCueChanges, Result<(), Error>)> + '_ {
        self.answers.try_iter()
    }
}

impl Drop for CueWriter {
    fn drop(&mut self) {
        // Closing its line lets the writer finish what it was asked, then end.
        self.to_writer.take();
        if let Some(thread) = self.thread.take()
            && thread.join().is_err()
        {
            log::warn!("the hot cue writer ended in a panic");
        }
    }
}

struct SessionThread {
    session: Session,
    surroundings: Arc<dyn Surroundings>,
    cues: CueWriter,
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
    fn new(
        surroundings: Arc<dyn Surroundings>,
        inbox: EngineInbox,
        choice: OutputChoice,
    ) -> Result<Self, Error> {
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
        Ok(Self {
            session: Session::default(),
            cues: CueWriter::start(Arc::clone(&surroundings))?,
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
        })
    }

    fn run(
        mut self,
        commands: &Receiver<ToSession>,
        ready: &mpsc::Sender<Result<PerformState, Error>>,
    ) {
        self.controller.poll(Instant::now());
        let _ = self.follow_choice();
        let _ = ready.send(Ok(self.state()));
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
        match self.session.load(deck, song, facts, &lines.to_engine) {
            Ok(number) => self.waiting.push((number, reply)),
            Err(refused) => {
                let _ = reply.send(Err(refused));
            }
        }
    }

    fn take_from_engine(&mut self) {
        let now = Instant::now();
        for (write, answer) in self.cues.answered() {
            self.session.kept(&write, answer, now);
        }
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
            for write in self.session.published(&published, now) {
                if let Err((write, gone)) = self.cues.ask(write) {
                    self.session.kept(&write, Err(gone), now);
                }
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

/// Starting, stopping and choosing an output, with a stand-in for the session's thread that
/// opens no sound card.
#[cfg(test)]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod lifecycle_tests {
    use std::sync::atomic::AtomicUsize;

    use super::super::library::TrackId;
    use super::*;

    fn state() -> PerformState {
        Session::default().state(&Engine::new(RATE_WITHOUT_OUTPUT).snapshot(), None, None)
    }

    /// How many stand-in sessions run at once, and the most there ever were.
    #[derive(Default)]
    struct Count {
        now: AtomicUsize,
        most: AtomicUsize,
    }

    /// A session whose sound card takes `opening` to open at the start and `moving` to open
    /// when another output is chosen, and which answers nothing meanwhile.
    fn stand_in(
        count: &Arc<Count>,
        opening: Duration,
        moving: Duration,
    ) -> impl FnOnce(SessionLines) + Send + 'static {
        let count = Arc::clone(count);
        move |lines| {
            let now = count.now.fetch_add(1, Ordering::SeqCst) + 1;
            count.most.fetch_max(now, Ordering::SeqCst);
            std::thread::sleep(opening);
            let _ = lines.ready.send(Ok(state()));
            loop {
                match lines.commands.recv() {
                    Ok(ToSession::Output(_, reply)) => {
                        std::thread::sleep(moving);
                        let _ = reply.send(Ok(state()));
                    }
                    Ok(ToSession::Load(request)) => {
                        let _ = request.reply.send(Ok(()));
                    }
                    Ok(ToSession::Stop) | Err(_) => break,
                }
            }
            count.now.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn waiting(wait: Duration) -> Arc<Performance> {
        Arc::new(Performance {
            wait,
            ..Performance::default()
        })
    }

    const PLAY: Control = Control::Play { deck: Deck::One };

    #[test]
    fn a_control_is_sent_at_once_while_another_output_opens() {
        let count = Arc::new(Count::default());
        let performance = waiting(Duration::from_secs(5));
        performance
            .start_with(
                OutputChoice::Automatic,
                stand_in(&count, Duration::ZERO, Duration::from_secs(1)),
            )
            .expect("started");
        let moving = std::thread::spawn({
            let performance = Arc::clone(&performance);
            move || performance.set_output(OutputChoice::Automatic)
        });
        std::thread::sleep(Duration::from_millis(100));
        let sent_at = Instant::now();
        performance.control(PLAY).expect("sent");
        assert!(
            sent_at.elapsed() < Duration::from_millis(200),
            "the control waited {:?}",
            sent_at.elapsed()
        );
        moving.join().expect("joined").expect("moved");
        performance.stop().expect("stopped");
    }

    #[test]
    fn a_start_that_timed_out_is_stopped_before_the_next_one_starts() {
        let count = Arc::new(Count::default());
        let performance = waiting(Duration::from_millis(100));
        let slow = stand_in(&count, Duration::from_millis(500), Duration::ZERO);
        assert!(
            performance
                .start_with(OutputChoice::Automatic, slow)
                .is_err()
        );
        assert!(
            performance.control(PLAY).is_err(),
            "not on after it timed out"
        );
        let quick = stand_in(&count, Duration::ZERO, Duration::ZERO);
        performance
            .start_with(OutputChoice::Automatic, quick)
            .expect("started again");
        assert_eq!(count.most.load(Ordering::SeqCst), 1, "never two at once");
        assert_eq!(count.now.load(Ordering::SeqCst), 1);
        performance.stop().expect("stopped");
        assert_eq!(count.now.load(Ordering::SeqCst), 0, "stop waits for it");
    }

    /// A stand-in session that keeps the track of every load it was sent.
    fn keeping_loads(
        loaded: &Arc<Mutex<Vec<TrackId>>>,
    ) -> impl FnOnce(SessionLines) + Send + 'static {
        let loaded = Arc::clone(loaded);
        move |lines| {
            let _ = lines.ready.send(Ok(state()));
            while let Ok(command) = lines.commands.recv() {
                match command {
                    ToSession::Load(request) => {
                        loaded.lock().expect("lock").push(request.facts.track_id);
                        let _ = request.reply.send(Ok(()));
                    }
                    ToSession::Output(_, reply) => {
                        let _ = reply.send(Ok(state()));
                    }
                    ToSession::Stop => break,
                }
            }
        }
    }

    fn facts_of(track_id: TrackId) -> DeckSongFacts {
        DeckSongFacts {
            track_id,
            audio_print: None,
            start: 0.0,
            hot_cues: Default::default(),
            grid: None,
        }
    }

    fn song() -> Arc<Song> {
        Arc::new(Song::new(1000, vec![[0.0; 2]; 10]))
    }

    #[test]
    fn only_the_latest_load_asked_for_a_deck_goes_on_it() {
        let loaded = Arc::new(Mutex::new(Vec::new()));
        let performance = waiting(Duration::from_secs(5));
        performance
            .start_with(OutputChoice::Automatic, keeping_loads(&loaded))
            .expect("started");
        let first = performance.ask_to_load(Deck::One);
        let second = performance.ask_to_load(Deck::One);
        let other_deck = performance.ask_to_load(Deck::Two);
        // The second song was read first.
        performance
            .load(second, song(), facts_of(2))
            .expect("sent")
            .blocking_recv()
            .expect("answered")
            .expect("loaded");
        assert!(performance.load(first, song(), facts_of(1)).is_err());
        performance
            .load(other_deck, song(), facts_of(3))
            .expect("sent")
            .blocking_recv()
            .expect("answered")
            .expect("loaded");

        let before_a_stop = performance.ask_to_load(Deck::One);
        performance.stop().expect("stopped");
        performance
            .start_with(OutputChoice::Automatic, keeping_loads(&loaded))
            .expect("started again");
        assert!(
            performance
                .load(before_a_stop, song(), facts_of(4))
                .is_err(),
            "asked in a performance that stopped"
        );
        performance.stop().expect("stopped");
        assert_eq!(*loaded.lock().expect("lock"), [2, 3]);
    }

    /// A library that takes a while for each write and refuses the song "refused".
    #[derive(Default)]
    struct SlowLibrary {
        kept: Mutex<Vec<String>>,
    }

    impl Surroundings for SlowLibrary {
        fn show(&self, _: &PerformState) {}
        fn browse(&self, _: Browse) {}
        fn keep_hot_cues(&self, changes: &HotCueChanges) -> Result<(), Error> {
            std::thread::sleep(Duration::from_millis(100));
            let print = changes.audio_print.as_str().to_owned();
            if print == "refused" {
                return Err(Error::Msg("refused".to_owned()));
            }
            self.kept.lock().expect("lock").push(print);
            Ok(())
        }
    }

    fn changes_to(print: &str) -> HotCueChanges {
        HotCueChanges {
            deck: Deck::One,
            audio_print: super::super::library::AudioPrint::from(print.to_owned()),
            changes: Vec::new(),
        }
    }

    #[test]
    fn hot_cues_are_kept_in_order_without_holding_up_the_session() {
        let library = Arc::new(SlowLibrary::default());
        let writer = CueWriter::start(library.clone()).expect("started");
        let asked_at = Instant::now();
        for print in ["a", "refused", "b"] {
            writer.ask(changes_to(print)).expect("asked");
        }
        assert!(asked_at.elapsed() < Duration::from_millis(50));
        let mut answers = Vec::new();
        while answers.len() < 3 && asked_at.elapsed() < Duration::from_secs(5) {
            answers.extend(
                writer
                    .answered()
                    .map(|(write, kept)| (write.audio_print.as_str().to_owned(), kept.is_ok())),
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(
            answers,
            [
                ("a".into(), true),
                ("refused".into(), false),
                ("b".into(), true)
            ]
        );
    }

    #[test]
    fn writes_asked_for_are_finished_before_the_writer_ends() {
        let library = Arc::new(SlowLibrary::default());
        let writer = CueWriter::start(library.clone()).expect("started");
        writer.ask(changes_to("a")).expect("asked");
        writer.ask(changes_to("b")).expect("asked");
        drop(writer);
        assert_eq!(*library.kept.lock().expect("lock"), ["a", "b"]);
    }

    #[test]
    fn a_start_that_timed_out_is_waited_for_by_stop() {
        let count = Arc::new(Count::default());
        let performance = waiting(Duration::from_millis(100));
        let slow = stand_in(&count, Duration::from_millis(300), Duration::ZERO);
        assert!(
            performance
                .start_with(OutputChoice::Automatic, slow)
                .is_err()
        );
        performance.stop().expect("stopped");
        assert_eq!(count.now.load(Ordering::SeqCst), 0);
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
        fn keep_hot_cues(&self, changes: &HotCueChanges) -> Result<(), Error> {
            self.kept.lock().expect("lock").push(changes.clone());
            Ok(())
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
            .load(performance.ask_to_load(Deck::One), quiet_tone(5), facts)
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
            .load(performance.ask_to_load(Deck::One), quiet_tone(5), facts)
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
                    .load(
                        performance.ask_to_load(deck),
                        tone_that_fades_out(120),
                        facts,
                    )
                    .expect("sent");
                answer.blocking_recv().expect("answered").expect("loaded");
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        performance.stop().expect("stopped");
        assert!(finished.success(), "the example's checks: {finished}");
    }
}
