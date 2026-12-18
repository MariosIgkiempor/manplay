//! Where background work says how far it is: the app's windows, or nowhere in a test that runs
//! the same functions without an app.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub trait Events: Sync {
    /// Tells every window about `event`. Nobody has to be listening.
    fn emit<P: Serialize + Clone>(&self, event: &str, payload: P) -> tauri::Result<()>;
}

impl Events for AppHandle {
    fn emit<P: Serialize + Clone>(&self, event: &str, payload: P) -> tauri::Result<()> {
        Emitter::emit(self, event, payload)
    }
}
