//! What becomes of a removed song's file, as a table, and what a device remembers about it.

use super::*;

fn said(change: impl FnOnce(&mut Said)) -> LogSays {
    let mut said = Said {
        who: WhyRemoved::DeletedOn {
            device: "Laptop".to_owned(),
            at: 100,
        },
        on_purpose: true,
        edited: None,
        earlier: false,
        answer: Answer::NotAsked,
    };
    change(&mut said);
    LogSays::Removed(said)
}

fn here(change: impl FnOnce(&mut Here)) -> Here {
    let mut here = Here::default();
    change(&mut here);
    here
}

const ONE: Moment = Moment {
    remote_library: true,
    clock_wrong: false,
    unasked: 1,
};

#[test]
#[allow(clippy::too_many_lines)] // a table
fn a_file_goes_only_when_someone_deleted_the_song_and_nothing_speaks_against_it() {
    use Verdict::{Belongs, Stays};
    let goes = || {
        Verdict::Goes(WhyRemoved::DeletedOn {
            device: "Laptop".to_owned(),
            at: 100,
        })
    };
    let edited = |s: &mut Said| s.edited = Some(("Studio".to_owned(), 200));
    let after = || {
        Stays(WhyKept::EditedAfter {
            by: "Studio".to_owned(),
            at: 200,
        })
    };
    let refused = |by| {
        here(|h| {
            h.refused = Some(Refused {
                by,
                said: "no".to_owned(),
            });
        })
    };
    let no = || "no".to_owned();
    let many = |unasked| Moment { unasked, ..ONE };
    let unread = || here(|h| h.unread = true);
    let nowhere = Moment {
        remote_library: false,
        ..ONE
    };
    let wrong = Moment {
        clock_wrong: true,
        ..ONE
    };
    let plain = Here::default;
    let deleted = || said(|_| {});
    let cases = [
        ("deleted elsewhere", deleted(), plain(), ONE, goes()),
        ("25 at once", deleted(), plain(), many(25), goes()),
        (
            "26 at once",
            deleted(),
            plain(),
            many(26),
            Stays(WhyKept::TooMany { count: 26 }),
        ),
        (
            "once held, held until someone answers",
            said(|s| s.answer = Answer::Awaited),
            plain(),
            many(3),
            Stays(WhyKept::TooMany { count: 3 }),
        ),
        (
            "26 at once, let through",
            said(|s| s.answer = Answer::Allowed),
            plain(),
            many(26),
            goes(),
        ),
        (
            "the log never heard of it",
            LogSays::Nothing,
            plain(),
            ONE,
            Stays(WhyKept::NoLogEntry),
        ),
        ("in the library", LogSays::Present, plain(), ONE, Belongs),
        (
            "an unplugged drive",
            LogSays::Present,
            here(|h| h.missing = true),
            ONE,
            Stays(WhyKept::InGrace),
        ),
        (
            "only missing elsewhere",
            said(|s| s.on_purpose = false),
            plain(),
            ONE,
            Stays(WhyKept::MissingOnly),
        ),
        (
            "only missing elsewhere, let through",
            said(|s| {
                s.on_purpose = false;
                s.answer = Answer::Allowed;
            }),
            plain(),
            ONE,
            goes(),
        ),
        (
            "waiting when this version came",
            said(|s| s.earlier = true),
            plain(),
            ONE,
            Stays(WhyKept::AlreadyWaiting),
        ),
        ("edited after", said(edited), plain(), ONE, after()),
        (
            "edited after, let through before the edit",
            said(|s| {
                edited(s);
                s.answer = Answer::Allowed;
            }),
            plain(),
            ONE,
            after(),
        ),
        (
            "a file nobody read since it changed",
            deleted(),
            unread(),
            ONE,
            Stays(WhyKept::NotReadYet),
        ),
        (
            "unread, let through",
            said(|s| s.answer = Answer::Allowed),
            unread(),
            ONE,
            Stays(WhyKept::NotReadYet),
        ),
        (
            "a wrong clock",
            deleted(),
            plain(),
            wrong,
            Stays(WhyKept::ClockWrong),
        ),
        (
            "no Remote Library",
            deleted(),
            plain(),
            nowhere,
            Stays(WhyKept::NoCopyKept),
        ),
        (
            "the last file there is",
            deleted(),
            here(|h| h.last_copy = true),
            ONE,
            Stays(WhyKept::NoCopyKept),
        ),
        (
            "the last file there is, let through",
            said(|s| s.answer = Answer::Allowed),
            here(|h| h.last_copy = true),
            ONE,
            goes(),
        ),
        (
            "the Trash refused",
            deleted(),
            refused(Refuser::Trash),
            ONE,
            Stays(WhyKept::TrashRefused { said: no() }),
        ),
        (
            "the Remote Library refused, though let through",
            said(|s| s.answer = Answer::Allowed),
            refused(Refuser::RemoteLibrary),
            ONE,
            Stays(WhyKept::RemoteRefused { said: no() }),
        ),
    ];
    for (name, log, here, moment, expected) in cases {
        assert_eq!(decide(&log, &here, moment), expected, "{name}");
    }
}

#[test]
fn nothing_but_a_deletion_on_purpose_ever_goes_unasked() {
    let flags = |bits: u32, n: u32| bits & (1 << n) != 0;
    for bits in 0..1_u32 << 10 {
        let log = said(|s| {
            s.on_purpose = flags(bits, 0);
            s.earlier = flags(bits, 1);
            s.answer = if flags(bits, 2) {
                Answer::Awaited
            } else {
                Answer::NotAsked
            };
            s.edited = flags(bits, 3).then(|| ("Studio".to_owned(), 200));
        });
        let here = here(|h| {
            h.unread = flags(bits, 4);
            h.refused = flags(bits, 5).then(|| Refused {
                by: Refuser::Trash,
                said: String::new(),
            });
            h.last_copy = flags(bits, 9);
        });
        let moment = Moment {
            remote_library: flags(bits, 6),
            clock_wrong: flags(bits, 7),
            unasked: if flags(bits, 8) { LIMIT + 1 } else { LIMIT },
        };
        // On purpose, kept for 30 days, and nothing else.
        let sure = bits == 0b00_0100_0001;
        assert_eq!(
            matches!(decide(&log, &here, moment), Verdict::Goes(_)),
            sure,
            "{bits:#b}"
        );
    }
}

fn open_db() -> Connection {
    db::open(Path::new(":memory:")).expect("db")
}

fn fps(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).to_owned()).collect()
}

#[test]
fn a_refused_file_rests_longer_each_time_and_a_taken_one_is_forgotten() {
    let conn = open_db();
    let wait = |conn: &Connection| {
        let now = clock::now_ms();
        let ledger = Ledger::read(conn, now).expect("ledger");
        ledger.refused.get("fp1").map(|r| r.again_at - now / 1000)
    };
    let hour = 3600;
    for hours in [1, 2, 4, 8, 16, 24, 24] {
        leaving(&conn, &fps(&["fp1", "fp2"])).expect("leaving");
        assert_eq!(cut_short(&conn).expect("cut short"), ["fp1", "fp2"]);
        left(&conn, &[("fp1".to_owned(), "no".to_owned())]).expect("left");
        assert_eq!(cut_short(&conn).expect("cut short"), Vec::<String>::new());
        let waits = wait(&conn).expect("refused");
        assert!(
            (hours * hour - 5..=hours * hour).contains(&waits),
            "{waits}"
        );
    }
    leaving(&conn, &fps(&["fp1"])).expect("leaving");
    left(&conn, &[]).expect("left");
    assert_eq!(wait(&conn), None);
}

#[test]
fn a_ledger_of_another_library_or_one_that_cannot_be_read_holds_everything_again() {
    let now = clock::now_ms();
    for stored in [
        "not json",
        r#"{"library":"another","since":5,"allowed":{"fp1":"c"}}"#,
    ] {
        let conn = open_db();
        db::set_setting(&conn, SETTING_LEDGER, Some(stored)).expect("setting");
        let ledger = Ledger::read(&conn, now).expect("ledger");
        assert_eq!((ledger.since, ledger.allowed.len()), (now, 0), "{stored}");
    }
    let conn = open_db();
    let old = r#"{"library":"","since":5}"#;
    db::set_setting(&conn, SETTING_LEDGER, Some(old)).expect("setting");
    assert_eq!(Ledger::read(&conn, now).expect("ledger").since, 5);
    // A clock that was ahead when the ledger began and was put right since.
    let ahead = format!(r#"{{"library":"","since":{}}}"#, now + 86_400_000);
    db::set_setting(&conn, SETTING_LEDGER, Some(&ahead)).expect("setting");
    assert_eq!(Ledger::read(&conn, now).expect("ledger").since, now);
}

#[test]
fn a_day_of_the_trash_is_kept_for_thirty_whole_days() {
    let day = |text: &str| files::trash_day(text);
    for name in [
        "",
        "2026-13-01",
        "2026-1-2",
        "._2026-12-18",
        "20261218",
        "2026-12-18x",
    ] {
        assert_eq!(day(name), None, "{name}");
    }
    let until = kept_until(day("2026-12-18").expect("a day")).expect("until");
    // Moved in the last second of the day, it is still kept for 30 times 24 hours.
    let last_second = jiff::civil::date(2026, 12, 18)
        .at(23, 59, 59, 0)
        .to_zoned(jiff::tz::TimeZone::UTC)
        .expect("time")
        .timestamp()
        .as_second();
    assert_eq!(until - last_second, KEPT_DAYS * DAY_SECS + 1);
}

#[test]
fn a_question_reaches_the_window_with_who_removed_the_song_and_why_it_waits() {
    let cases = [
        (
            WhyKept::TooMany { count: 30 },
            serde_json::json!({"why": "tooMany", "count": 30}),
        ),
        (
            WhyKept::EditedAfter {
                by: "Studio".to_owned(),
                at: 5,
            },
            serde_json::json!({"why": "editedAfter", "editedBy": "Studio", "editedAt": 5}),
        ),
        (
            WhyKept::AlreadyWaiting,
            serde_json::json!({"why": "alreadyWaiting"}),
        ),
        (
            WhyKept::MissingOnly,
            serde_json::json!({"why": "missingOnly"}),
        ),
        (
            WhyKept::NoCopyKept,
            serde_json::json!({"why": "noCopyKept"}),
        ),
        (
            WhyKept::ClockWrong,
            serde_json::json!({"why": "clockWrong"}),
        ),
        (
            WhyKept::TrashRefused {
                said: "no".to_owned(),
            },
            serde_json::json!({"why": "trashRefused", "said": "no"}),
        ),
        (
            WhyKept::RemoteRefused {
                said: "no".to_owned(),
            },
            serde_json::json!({"why": "remoteRefused", "said": "no"}),
        ),
    ];
    for (why, mut expected) in cases {
        let question = Question {
            song: Removal {
                audio_fp: "fp".to_owned(),
                title: "Glue".to_owned(),
                artist: "Bicep".to_owned(),
                path: "Bicep/Glue.flac".to_owned(),
                by: "Laptop".to_owned(),
                here: false,
                on_this_device: OnThisDevice::Nothing,
                at: 3,
            },
            why,
        };
        let song = serde_json::json!({
            "audioFp": "fp", "title": "Glue", "artist": "Bicep", "path": "Bicep/Glue.flac",
            "by": "Laptop", "here": false, "onThisDevice": "nothing", "at": 3,
        });
        let fields = expected.as_object_mut().expect("an object");
        fields.extend(song.as_object().expect("an object").clone());
        // Through text, where a name written twice would lose one of its two values.
        let sent = serde_json::to_string(&question).expect("json");
        let read: serde_json::Value = serde_json::from_str(&sent).expect("json");
        assert_eq!(read, expected);
    }
}
