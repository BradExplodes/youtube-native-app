//! Saved copies of your playlists and Liked Songs, so a list opens (and can be
//! searched) straight away instead of downloading 100 songs at a time first.
//!
//! One JSON file per list in `track-index/` in the app's data folder. Our UI decides
//! what goes in them and when they're refreshed; this side only reads and writes the
//! files, and keeps nothing in memory.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// Far more than a 5,000-song playlist needs; stops a runaway write filling the disk.
const MAX_BYTES: usize = 64 * 1024 * 1024;

/// The file for a list, or None for an id that isn't a plain playlist id (it becomes a
/// file name, so nothing that could leave the folder gets through).
fn file(app: &AppHandle, browse_id: &str) -> Option<PathBuf> {
    let ok = !browse_id.is_empty()
        && browse_id.len() <= 200
        && browse_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok {
        return None;
    }
    let dir = app.path().app_local_data_dir().ok()?.join("track-index");
    Some(dir.join(format!("{browse_id}.json")))
}

/// The saved copy of a list, as the JSON text our UI saved, or None if there isn't one.
#[tauri::command]
pub async fn index_get(app: AppHandle, browse_id: String) -> Option<String> {
    let path = file(&app, &browse_id)?;
    tauri::async_runtime::spawn_blocking(move || std::fs::read_to_string(path).ok())
        .await
        .ok()
        .flatten()
}

/// Save a list's copy, replacing the old one in one step (a crash mid-write leaves
/// the old copy, never half a file).
#[tauri::command]
pub async fn index_put(app: AppHandle, browse_id: String, data: String) -> Result<(), String> {
    let path = file(&app, &browse_id).ok_or("not a list id")?;
    if data.len() > MAX_BYTES {
        return Err("too big to save".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, data)?;
        std::fs::rename(&tmp, &path)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

/// Delete a list's copy (the playlist was deleted).
#[tauri::command]
pub async fn index_forget(app: AppHandle, browse_id: String) {
    if let Some(path) = file(&app, &browse_id) {
        let _ = tauri::async_runtime::spawn_blocking(move || std::fs::remove_file(path)).await;
    }
}
