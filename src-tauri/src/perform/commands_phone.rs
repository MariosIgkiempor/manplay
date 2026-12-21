//! Performance mode needs a computer for its controller and sound card: on a phone the page's
//! commands answer that.

use crate::error::Error;

fn not_on_this_device() -> Error {
    Error::Msg("Performance mode needs a computer.".to_owned())
}

#[tauri::command]
pub fn perform_start() -> Result<(), Error> {
    Err(not_on_this_device())
}

#[tauri::command]
pub fn perform_outputs() -> Result<(), Error> {
    Err(not_on_this_device())
}

#[tauri::command]
pub fn perform_set_output() -> Result<(), Error> {
    Err(not_on_this_device())
}

#[tauri::command]
pub fn perform_stop() -> Result<(), Error> {
    Ok(())
}

#[tauri::command]
pub fn perform_control() -> Result<(), Error> {
    Err(not_on_this_device())
}

#[tauri::command]
pub fn perform_load() -> Result<(), Error> {
    Err(not_on_this_device())
}
