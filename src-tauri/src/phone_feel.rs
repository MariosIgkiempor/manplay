//! What the page asks of the phone it runs on so the app looks and feels like the phone's own: the
//! launch screen going once there is something to show, taps under the finger, and the status bar
//! and keyboard in the app's theme. On a computer there is nothing to do, and that is no error.

use serde::Deserialize;

use crate::error::Error;

/// What a tap under the finger means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Feel {
    /// Something opened under a long press.
    Press,
    /// A drag went far enough that letting go acts, or a choice moved on by one.
    Tick,
    Done,
    Failed,
}

/// The theme picked in Settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[cfg(target_os = "ios")]
impl From<Feel> for manplay_phone::Feel {
    fn from(feel: Feel) -> Self {
        match feel {
            Feel::Press => Self::Press,
            Feel::Tick => Self::Tick,
            Feel::Done => Self::Done,
            Feel::Failed => Self::Failed,
        }
    }
}

#[cfg(target_os = "ios")]
impl From<Theme> for manplay_phone::Theme {
    fn from(theme: Theme) -> Self {
        match theme {
            Theme::System => Self::System,
            Theme::Light => Self::Light,
            Theme::Dark => Self::Dark,
        }
    }
}

/// The page has something to show, so the launch screen goes.
#[tauri::command]
pub async fn phone_page_shown() -> Result<(), Error> {
    #[cfg(target_os = "ios")]
    manplay_phone::page_shown().await?;
    Ok(())
}

#[tauri::command]
pub async fn phone_haptic(feel: Feel) -> Result<(), Error> {
    #[cfg(target_os = "ios")]
    manplay_phone::haptic(feel.into()).await?;
    #[cfg(not(target_os = "ios"))]
    let _ = feel;
    Ok(())
}

#[tauri::command]
pub async fn phone_set_theme(theme: Theme) -> Result<(), Error> {
    #[cfg(target_os = "ios")]
    manplay_phone::set_appearance(theme.into()).await?;
    #[cfg(not(target_os = "ios"))]
    let _ = theme;
    Ok(())
}
