//! The app's identifier was `dev.manplay.app` before it became `app.dubpl8`. The system keeps an
//! app's folders under its identifier, so an install from before would otherwise start with an
//! empty library and lose its tag keys, shortcuts and other per-computer settings. On the first
//! launch with the new identifier each of those folders is renamed to it, before the database or
//! the window opens anything in them.

use std::path::{Path, PathBuf};

use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Runtime};

use crate::device;
use crate::error::Error;

const FORMER_IDENTIFIER: &str = "dev.manplay.app";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Moved,
    NothingToMove,
    AlreadyMoved,
    /// Both folders are there, so the new one is kept and the former one is left as it is.
    BothThere,
}

/// Moves the folders as a plugin because plugins start before Tauri opens the window, and the
/// window's webview storage is one of the folders. A move that fails stops the app from starting:
/// the former folder is untouched and the next launch tries again, where starting anyway would
/// make an empty library in the new folder and leave the old one behind for good.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("former-identifier")
        .setup(|app, _api| {
            move_folders(app)?;
            Ok(())
        })
        .build()
}

fn move_folders<R: Runtime>(app: &AppHandle<R>) -> Result<(), Error> {
    let identifier = &app.config().identifier;
    for base in bases(app) {
        let from = base.join(FORMER_IDENTIFIER);
        let to = base.join(identifier);
        for (from, to) in [(device::beside(&from), device::beside(&to)), (from, to)] {
            match move_folder(&from, &to)? {
                Outcome::Moved => log::info!("moved {} to {}", from.display(), to.display()),
                Outcome::BothThere => log::warn!(
                    "{} and {} are both there: the first is left as it is",
                    from.display(),
                    to.display()
                ),
                Outcome::NothingToMove | Outcome::AlreadyMoved => {}
            }
        }
    }
    Ok(())
}

/// The folders the system names after the identifier.
fn bases<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let path = app.path();
    // The library is in the data folder. On Windows the webview's storage is in the local data
    // folder, which is also the cache folder there; on macOS the first two are one folder.
    let mut bases: Vec<PathBuf> = [path.data_dir(), path.local_data_dir(), path.cache_dir()]
        .into_iter()
        .filter_map(Result::ok)
        .collect();
    // WebKit on macOS keeps a bundled app's webview storage under its own folder. On Linux the
    // webview's storage is named after the program, not the identifier, so nothing moves there.
    if cfg!(target_os = "macos")
        && let Ok(home) = path.home_dir()
    {
        bases.push(home.join("Library/WebKit"));
    }
    bases.sort();
    bases.dedup();
    bases
}

/// Renames `from` to `to`, which sit in the same folder, so the rename never copies.
fn move_folder(from: &Path, to: &Path) -> Result<Outcome, Error> {
    Ok(match (from.try_exists()?, to.try_exists()?) {
        (false, false) => Outcome::NothingToMove,
        (false, true) => Outcome::AlreadyMoved,
        (true, true) => Outcome::BothThere,
        (true, false) => {
            std::fs::rename(from, to)?;
            Outcome::Moved
        }
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)] // tests: panicking is the failure mode
mod tests {
    use super::*;

    struct Case {
        name: &'static str,
        former_there: bool,
        new_there: bool,
        outcome: Outcome,
        /// What `library.db` holds in the new folder afterwards, if it is there.
        new_holds: Option<&'static str>,
        former_left: bool,
    }

    const CASES: [Case; 4] = [
        Case {
            name: "first-launch",
            former_there: true,
            new_there: false,
            outcome: Outcome::Moved,
            new_holds: Some("former"),
            former_left: false,
        },
        Case {
            name: "fresh-install",
            former_there: false,
            new_there: false,
            outcome: Outcome::NothingToMove,
            new_holds: None,
            former_left: false,
        },
        Case {
            name: "later-launch",
            former_there: false,
            new_there: true,
            outcome: Outcome::AlreadyMoved,
            new_holds: Some("new"),
            former_left: false,
        },
        Case {
            name: "both",
            former_there: true,
            new_there: true,
            outcome: Outcome::BothThere,
            new_holds: Some("new"),
            former_left: true,
        },
    ];

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "manplay-former-identifier-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("scratch folder");
        dir
    }

    fn library_in(folder: &Path, holds: &str) {
        std::fs::create_dir_all(folder).expect("folder");
        std::fs::write(folder.join("library.db"), holds).expect("library.db");
    }

    #[test]
    fn the_former_folder_becomes_the_new_one_only_when_the_new_one_is_not_there() {
        for case in CASES {
            let base = scratch(case.name);
            let from = base.join(FORMER_IDENTIFIER);
            let to = base.join("app.dubpl8");
            if case.former_there {
                library_in(&from, "former");
            }
            if case.new_there {
                library_in(&to, "new");
            }

            let outcome = move_folder(&from, &to).expect(case.name);

            assert_eq!(outcome, case.outcome, "{}", case.name);
            let new_holds = std::fs::read_to_string(to.join("library.db")).ok();
            assert_eq!(new_holds.as_deref(), case.new_holds, "{}", case.name);
            assert_eq!(from.exists(), case.former_left, "{}", case.name);
            let _ = std::fs::remove_dir_all(&base);
        }
    }
}
