//! What the library knows about a song that goes on a deck (its start cue, hot cues and beat
//! grid), and the hot cues set on a deck written back through the shared library's cue log,
//! the same way the grid editor saves them.

use rusqlite::{Connection, OptionalExtension, params};

use super::control::{Pad, Seconds};
use super::engine::BeatGrid;
use crate::db;
use crate::error::Error;
use crate::libsync::cues::{self, CueEdit, PadCue};

/// A song's row in the library.
pub type TrackId = i64;

/// The audio print cues are kept under (`tracks.audio_fp`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioPrint(String);

impl AudioPrint {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl From<String> for AudioPrint {
    fn from(print: String) -> Self {
        Self(print)
    }
}

/// What a deck needs from the library about a song besides its sound.
#[derive(Debug, Clone, PartialEq)]
pub struct DeckSongFacts {
    pub track_id: TrackId,
    /// None for a song not fingerprinted yet: it has no cues, and those set on a deck are not
    /// kept.
    pub audio_print: Option<AudioPrint>,
    /// The start cue, where the deck stands after loading; the beginning when there is none.
    pub start: Seconds,
    pub hot_cues: [Option<PadCue>; Pad::COUNT],
    pub grid: Option<BeatGrid>,
}

/// Reads what the library knows of a song for a deck.
pub fn deck_song_facts(conn: &Connection, track_id: TrackId) -> Result<DeckSongFacts, Error> {
    let audio_print = db::audio_fp_of(conn, track_id)?.map(AudioPrint::from);
    let mut facts = DeckSongFacts {
        track_id,
        audio_print: audio_print.clone(),
        start: 0.0,
        hot_cues: Default::default(),
        grid: None,
    };
    let Some(audio_print) = audio_print else {
        return Ok(facts);
    };
    for cue in db::cues_of(conn, audio_print.as_str())?.unwrap_or_default() {
        match cue.slot.and_then(Pad::new) {
            Some(pad) => {
                facts.hot_cues[pad.index()] = Some(PadCue {
                    start: cue.start,
                    name: cue.name,
                    color: cue.color,
                });
            }
            None if cue.slot.is_none() && cue.main => facts.start = cue.start,
            None => {}
        }
    }
    facts.grid = conn
        .query_row(
            "SELECT grid_bpm, first_beat FROM analysis WHERE audio_fp = ?1",
            params![audio_print.as_str()],
            |row| Ok((row.get::<_, Option<f64>>(0)?, row.get::<_, Option<f64>>(1)?)),
        )
        .optional()?
        .and_then(|(bpm, first_beat)| {
            let bpm = bpm.filter(|bpm| bpm.is_finite() && *bpm > 0.0)?;
            Some(BeatGrid {
                bpm,
                first_beat: first_beat.filter(|beat| beat.is_finite()).unwrap_or(0.0),
            })
        });
    Ok(facts)
}

/// Writes changed hot cues as the grid editor does (`edit_track_cues`): through the cue log,
/// which shares them with the other devices.
pub fn write_hot_cues(
    conn: &mut Connection,
    audio_print: &AudioPrint,
    changes: &[(Pad, Option<PadCue>)],
) -> Result<(), Error> {
    let edits = changes
        .iter()
        .map(|(pad, cue)| {
            let pad = cues::Pad::try_from(u8::from(*pad)).map_err(Error::Msg)?;
            Ok(CueEdit::Pad {
                pad,
                cue: cue.clone(),
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    cues::edit(conn, audio_print.as_str(), &edits)
}

#[cfg(test)]
#[allow(clippy::expect_used)] // test fixtures: panicking is the failure mode
mod tests {
    use std::path::Path;

    use super::*;

    fn library() -> Connection {
        let conn = db::open(Path::new(":memory:")).expect("db");
        conn.execute_batch(
            "INSERT INTO tracks (id, path, artist, album, title, size, audio_fp)
                 VALUES (1, '/a.mp3', 'a', 'b', 'with everything', 1, 'fp-a'),
                        (2, '/b.mp3', 'a', 'b', 'never analysed', 1, 'fp-b'),
                        (3, '/c.mp3', 'a', 'b', 'not fingerprinted', 1, NULL);
             INSERT INTO analysis (audio_fp, version, analyzed_at, grid_bpm, first_beat)
                 VALUES ('fp-a', 1, 0, 124.0, 0.31);",
        )
        .expect("songs");
        conn
    }

    fn set_cues(conn: &mut Connection, print: &str, edits: serde_json::Value) {
        let edits: Vec<CueEdit> = serde_json::from_value(edits).expect("edits");
        cues::edit(conn, print, &edits).expect("set");
    }

    fn pad(number: u8) -> Pad {
        Pad::new(number).expect("a pad")
    }

    #[test]
    fn a_song_comes_with_its_start_cue_hot_cues_and_grid() {
        let mut conn = library();
        set_cues(
            &mut conn,
            "fp-a",
            serde_json::json!([
                {"kind": "pad", "pad": 0, "cue": {"start": 32.5, "name": "Drop", "color": "#28e214"}},
                {"kind": "pad", "pad": 7, "cue": {"start": 64.0}},
                {"kind": "memory", "cues": [
                    {"start": 2.0, "name": "", "color": ""},
                    {"start": 8.5, "name": "", "color": "", "main": true},
                ]},
            ]),
        );
        let facts = deck_song_facts(&conn, 1).expect("read");
        assert_eq!(facts.start, 8.5);
        assert_eq!(
            facts.hot_cues[0],
            Some(PadCue {
                start: 32.5,
                name: "Drop".into(),
                color: "#28e214".into()
            })
        );
        assert_eq!(facts.hot_cues[7].as_ref().map(|cue| cue.start), Some(64.0));
        assert!(facts.hot_cues[1..7].iter().all(Option::is_none));
        assert_eq!(
            facts.grid,
            Some(BeatGrid {
                bpm: 124.0,
                first_beat: 0.31
            })
        );
    }

    #[test]
    fn a_song_the_library_knows_little_of_starts_at_its_beginning() {
        let conn = library();
        let cases = [(2, Some("fp-b")), (3, None), (99, None)];
        for (track_id, print) in cases {
            let facts = deck_song_facts(&conn, track_id).expect("read");
            assert_eq!(facts.audio_print.as_ref().map(AudioPrint::as_str), print);
            assert_eq!(facts.start, 0.0);
            assert!(facts.hot_cues.iter().all(Option::is_none));
            assert_eq!(facts.grid, None);
        }
    }

    #[test]
    fn hot_cues_set_on_a_deck_are_written_to_the_cue_log() {
        let mut conn = library();
        set_cues(
            &mut conn,
            "fp-a",
            serde_json::json!([
                {"kind": "pad", "pad": 1, "cue": {"start": 4.0, "name": "Kept"}},
                {"kind": "pad", "pad": 2, "cue": {"start": 9.0}},
                {"kind": "memory", "cues": [{"start": 1.0, "main": true}]},
            ]),
        );
        let print = AudioPrint("fp-a".into());
        write_hot_cues(
            &mut conn,
            &print,
            &[
                (
                    pad(0),
                    Some(PadCue {
                        start: 12.25,
                        name: String::new(),
                        color: String::new(),
                    }),
                ),
                (pad(2), None),
            ],
        )
        .expect("write");

        let facts = deck_song_facts(&conn, 1).expect("read");
        let starts: Vec<Option<f64>> = facts
            .hot_cues
            .iter()
            .map(|cue| cue.as_ref().map(|cue| cue.start))
            .collect();
        assert_eq!(
            starts,
            [Some(12.25), Some(4.0), None, None, None, None, None, None]
        );
        assert_eq!(
            facts.hot_cues[1].as_ref().map(|cue| cue.name.as_str()),
            Some("Kept")
        );
        assert_eq!(facts.start, 1.0, "the start cue is left alone");
    }

    #[test]
    fn a_hot_cue_that_is_no_time_is_refused() {
        let mut conn = library();
        let refused = write_hot_cues(
            &mut conn,
            &AudioPrint("fp-a".into()),
            &[(
                pad(0),
                Some(PadCue {
                    start: f64::NAN,
                    name: String::new(),
                    color: String::new(),
                }),
            )],
        );
        assert!(refused.is_err());
    }
}
