//! The iPhone's play queue and the position in its song, remembered so the next launch opens
//! paused where the system's player was left, even when that was while the phone was locked and
//! the page asleep. The Rust twin of `SessionSaver` in `player-session.ts`, which does the same on
//! a computer in the page's localStorage.
//!
//! Three small files in `<data dir>/player/`, each with one writer, so none is shared:
//!
//! ```text
//! queue.json      {"ids":[..],"index":n}    this module, when the songs or the loaded one change
//! position.json   {"id":n,"seconds":x}      this module, as the song plays or is moved
//! source.json     [..]                      the page (`player_set_source`): the queue before
//!                                           shuffle; absent when not shuffled
//! ```
//!
//! Not in the database: its one lock is held for long stretches by scans and syncs, and what the
//! system's player says must never wait on it.

use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{PlayerState, Seconds};
use crate::usb_export::write_atomic;

/// How far the position may move from the one stored, while a song plays, before it is stored
/// again (`POSITION_SAVE_STEP` in `player-session.ts`).
const POSITION_SAVE_STEP: Seconds = 5.0;

const QUEUE: &str = "queue.json";
const POSITION: &str = "position.json";
const SOURCE: &str = "source.json";

/// The queue's songs by track id, in the order they play, and the loaded song's place in them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredQueue {
    pub ids: Vec<i64>,
    pub index: usize,
}

/// Where in its song the player was; it names the song so it never lands on another one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredPosition {
    pub id: i64,
    pub seconds: Seconds,
}

/// The queue with the order it had before shuffle, as the page reads it (`storedQueueSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QueueWithSource {
    #[serde(flatten)]
    pub queue: StoredQueue,
    pub source: Option<Vec<i64>>,
}

/// What was remembered, for the page to put back at launch.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stored {
    pub queue: QueueWithSource,
    pub position: Option<StoredPosition>,
}

/// One change to what is remembered.
#[derive(Debug, Clone, PartialEq)]
pub enum Write {
    Queue(StoredQueue),
    Position(StoredPosition),
    /// The player let go of its song: nothing is remembered.
    Forget,
}

/// Decides what to remember as the player changes: the queue when its songs or the loaded one's
/// place change, the position when it moved far enough or the player is still. Until a song has
/// been loaded in this run nothing is written or forgotten, so a launch that could not put the
/// queue back (the library could not be listed) does not lose it.
#[derive(Debug, Default)]
pub struct Saver {
    /// What was last written; `queue` is set once a song has been loaded in this run.
    queue: Option<StoredQueue>,
    position: Option<StoredPosition>,
}

impl Saver {
    /// Takes in the player as it stands now and says what to write.
    pub fn saw(&mut self, state: &PlayerState) -> Vec<Write> {
        let Some(&id) = state.queue.get(state.index) else {
            if self.queue.take().is_some() {
                self.position = None;
                return vec![Write::Forget];
            }
            return Vec::new();
        };
        let mut writes = Vec::new();
        let same_queue = self
            .queue
            .as_ref()
            .is_some_and(|last| last.ids == state.queue && last.index == state.index);
        if !same_queue {
            let queue = StoredQueue {
                ids: state.queue.clone(),
                index: state.index,
            };
            self.queue = Some(queue.clone());
            writes.push(Write::Queue(queue));
        }
        #[allow(clippy::float_cmp)] // a position told again unchanged is the same one
        let moved = self.position.as_ref().is_none_or(|last| {
            last.id != id
                || (state.position - last.seconds).abs() >= POSITION_SAVE_STEP
                || (!state.playing && state.position != last.seconds)
        });
        if moved {
            let position = StoredPosition {
                id,
                seconds: state.position,
            };
            self.position = Some(position.clone());
            writes.push(Write::Position(position));
        }
        writes
    }
}

/// Removes a file; one that is not there is already removed.
fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn write_json(path: &Path, value: &impl Serialize) -> io::Result<()> {
    write_atomic(path, &serde_json::to_vec(value)?)
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Makes one change to the files in `dir`.
pub fn apply(dir: &Path, write: &Write) -> io::Result<()> {
    match write {
        Write::Queue(queue) => write_json(&dir.join(QUEUE), queue),
        Write::Position(position) => write_json(&dir.join(POSITION), position),
        Write::Forget => {
            remove(&dir.join(QUEUE))?;
            remove(&dir.join(POSITION))?;
            remove(&dir.join(SOURCE))
        }
    }
}

/// Remembers the queue before shuffle, or that it is not shuffled.
pub fn set_source(dir: &Path, source: Option<&[i64]>) -> io::Result<()> {
    match source {
        Some(ids) => write_json(&dir.join(SOURCE), &ids),
        None => remove(&dir.join(SOURCE)),
    }
}

/// What is remembered in `dir`; none when the queue is missing or cannot be read. A position or
/// a source that cannot be read is left out.
pub fn read(dir: &Path) -> Option<Stored> {
    Some(Stored {
        queue: QueueWithSource {
            queue: read_json(&dir.join(QUEUE))?,
            source: read_json(&dir.join(SOURCE)),
        },
        position: read_json(&dir.join(POSITION)),
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn at(ids: &[i64], index: usize, playing: bool, position: Seconds) -> PlayerState {
        PlayerState {
            queue: ids.to_vec(),
            index,
            playing,
            position,
            ..PlayerState::default()
        }
    }

    fn queue(ids: &[i64], index: usize) -> Write {
        Write::Queue(StoredQueue {
            ids: ids.to_vec(),
            index,
        })
    }

    fn position(id: i64, seconds: Seconds) -> Write {
        Write::Position(StoredPosition { id, seconds })
    }

    /// Feeds `steps` to one saver and checks what each one wrote.
    fn check(steps: &[(PlayerState, Vec<Write>)]) {
        let mut saver = Saver::default();
        for (step, (state, want)) in steps.iter().enumerate() {
            assert_eq!(&saver.saw(state), want, "step {step}: {state:?}");
        }
    }

    #[test]
    fn stores_the_queue_and_the_position_once_a_song_is_loaded() {
        check(&[(
            at(&[1, 2, 3], 1, false, 30.0),
            vec![queue(&[1, 2, 3], 1), position(2, 30.0)],
        )]);
    }

    #[test]
    fn stores_the_queue_again_only_when_its_songs_or_the_loaded_one_change() {
        check(&[
            (
                at(&[1, 2, 3], 0, true, 0.0),
                vec![queue(&[1, 2, 3], 0), position(1, 0.0)],
            ),
            (at(&[1, 2, 3], 0, true, 1.0), vec![]),
            (
                at(&[1, 2, 3], 2, true, 1.0),
                vec![queue(&[1, 2, 3], 2), position(3, 1.0)],
            ),
            (at(&[1, 3], 1, true, 1.0), vec![queue(&[1, 3], 1)]),
        ]);
    }

    #[test]
    fn stores_the_position_of_a_playing_song_every_few_seconds_either_way() {
        let step = POSITION_SAVE_STEP;
        check(&[
            (
                at(&[1], 0, true, 10.0),
                vec![queue(&[1], 0), position(1, 10.0)],
            ),
            (at(&[1], 0, true, 10.0 + step - 1.0), vec![]),
            (
                at(&[1], 0, true, 10.0 + step),
                vec![position(1, 10.0 + step)],
            ),
            (at(&[1], 0, true, 2.0), vec![position(1, 2.0)]),
        ]);
    }

    #[test]
    fn stores_every_move_of_the_position_while_paused() {
        check(&[
            (
                at(&[1], 0, true, 10.0),
                vec![queue(&[1], 0), position(1, 10.0)],
            ),
            (at(&[1], 0, false, 11.0), vec![position(1, 11.0)]),
            (at(&[1], 0, false, 11.5), vec![position(1, 11.5)]),
            (at(&[1], 0, false, 11.5), vec![]),
            (at(&[1], 0, true, 13.0), vec![]),
        ]);
    }

    #[test]
    fn stores_the_position_of_the_next_song_against_that_song() {
        check(&[
            (
                at(&[1, 2], 0, true, 100.0),
                vec![queue(&[1, 2], 0), position(1, 100.0)],
            ),
            (
                at(&[1, 2], 1, true, 0.0),
                vec![queue(&[1, 2], 1), position(2, 0.0)],
            ),
        ]);
    }

    #[test]
    fn forgets_once_the_player_lets_go_of_its_song_and_stores_the_next_queue() {
        check(&[
            (
                at(&[1, 2], 0, false, 50.0),
                vec![queue(&[1, 2], 0), position(1, 50.0)],
            ),
            (PlayerState::default(), vec![Write::Forget]),
            (PlayerState::default(), vec![]),
            (
                at(&[1, 2], 0, false, 0.0),
                vec![queue(&[1, 2], 0), position(1, 0.0)],
            ),
        ]);
    }

    #[test]
    fn writes_and_forgets_nothing_before_a_song_is_loaded() {
        check(&[
            (PlayerState::default(), vec![]),
            (at(&[1, 2], 5, false, 0.0), vec![]),
        ]);
    }

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("manplay-player-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn what_is_written_reads_back_as_the_page_expects() {
        let dir = scratch("reads-back");
        assert_eq!(read(&dir), None);
        apply(&dir, &queue(&[3, 1, 2], 1)).expect("queue");
        apply(&dir, &position(1, 42.5)).expect("position");
        set_source(&dir, Some(&[1, 2, 3])).expect("source");
        let stored = read(&dir).expect("stored");
        assert_eq!(
            serde_json::to_value(&stored).expect("json"),
            serde_json::json!({
                "queue": { "ids": [3, 1, 2], "index": 1, "source": [1, 2, 3] },
                "position": { "id": 1, "seconds": 42.5 },
            })
        );
        set_source(&dir, None).expect("not shuffled");
        assert_eq!(read(&dir).expect("stored").queue.source, None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn forgetting_removes_everything_and_can_be_done_twice() {
        let dir = scratch("forget");
        apply(&dir, &queue(&[1], 0)).expect("queue");
        apply(&dir, &position(1, 3.0)).expect("position");
        set_source(&dir, Some(&[1])).expect("source");
        apply(&dir, &Write::Forget).expect("forget");
        apply(&dir, &Write::Forget).expect("forget again");
        assert_eq!(read(&dir), None);
        assert!(fs::read_dir(&dir).expect("dir").next().is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unreadable_queue_is_nothing_and_an_unreadable_position_or_source_is_left_out() {
        let dir = scratch("unreadable");
        fs::create_dir_all(&dir).expect("dir");
        fs::write(dir.join(QUEUE), "not json").expect("queue");
        assert_eq!(read(&dir), None);
        apply(&dir, &queue(&[1], 0)).expect("queue");
        fs::write(dir.join(POSITION), r#"{"id":1}"#).expect("position");
        fs::write(dir.join(SOURCE), "[1,").expect("source");
        let stored = read(&dir).expect("stored");
        assert_eq!(stored.position, None);
        assert_eq!(stored.queue.source, None);
        let _ = fs::remove_dir_all(&dir);
    }
}
