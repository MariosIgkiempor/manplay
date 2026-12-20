//! Performance mode: two decks and a mixer for playing the library with a DJ controller.
//!
//! Everything a person does is a `Control`, whether it comes from the controller or from the
//! page. The `Engine` takes controls and gives sound, and knows nothing of sound cards or MIDI,
//! so tests play it into a buffer.
// The iPhone has no performance mode, so nearly all of this goes unused there; on a computer
// only `LoadedSong::new` does, which only the engine's tests call.
#![allow(dead_code)]

mod callback;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub mod commands;
#[cfg(any(target_os = "ios", target_os = "android"))]
#[path = "perform/commands_phone.rs"]
pub mod commands;
mod control;
mod echo;
mod engine;
mod equaliser;
mod filter;
mod jog;
mod levels;
mod library;
mod midi;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod output;
#[cfg(test)]
mod set_tests;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod runtime;
mod session;
mod song;
mod state;
mod stretch;
mod transport;
