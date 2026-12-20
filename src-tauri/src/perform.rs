//! Performance mode: two decks and a mixer for playing the library with a DJ controller.
//!
//! Everything a person does is a `Control`, whether it comes from the controller or from the
//! page. The `Engine` takes controls and gives sound, and knows nothing of sound cards or MIDI,
//! so tests play it into a buffer.

#![allow(dead_code)] // nothing opens a sound card or a controller for it yet

mod control;
mod engine;
mod equaliser;
mod song;
mod state;
mod transport;
