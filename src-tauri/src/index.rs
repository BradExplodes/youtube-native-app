//! Saved copies of your playlists and Liked Songs, so a list opens (and can be
//! searched) straight away instead of downloading 100 songs at a time first.
//!
//! Each file in track-index/ stores a playlist header and searchable rows.
//! Read one page or scan matching rows without caching the full list in Rust.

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

// Version 2 is one header followed by one JSON search key and track per line.
// A tab separates the two JSON values (embedded tabs are escaped by JSON).
// Legacy one-line JSON files remain readable until the next successful save.
fn read_page(reader: impl std::io::BufRead, start: usize, words: &[String]) -> Option<String> {
    let mut lines = reader.lines();
    let mut result = lines.next()?.ok()?;
    let mut matches = 0;
    for line in lines.skip(start) {
        let line = line.ok()?;
        let (key, track) = line.split_once('\t')?;
        if !words.is_empty() {
            let key: String = serde_json::from_str(key).ok()?;
            if !words.iter().all(|word| key.contains(word)) {
                continue;
            }
        }
        result.push('\n');
        result.push_str(track);
        matches += 1;
        if words.is_empty() && matches == 200 {
            break;
        }
    }
    Some(result)
}

#[tauri::command]
pub async fn index_get(
    app: AppHandle,
    browse_id: String,
    start: usize,
    words: Vec<String>,
) -> Option<String> {
    let path = file(&app, &browse_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let file = std::fs::File::open(path).ok()?;
        read_page(std::io::BufReader::new(file), start, &words)
    })
    .await
    .ok()
    .flatten()
}

// The frontend serializes writes per playlist. Only publish complete snapshots.
fn append(path: &std::path::Path, data: &str, first: bool, last: bool) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("json.tmp");
    if first {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
    }
    let mut out = std::fs::OpenOptions::new()
        .create(first)
        .truncate(first)
        .write(true)
        .append(!first)
        .open(&tmp)?;
    if out.metadata()?.len() + data.len() as u64 > MAX_BYTES as u64 {
        return Err(std::io::Error::other("too big to save"));
    }
    out.write_all(data.as_bytes())?;
    drop(out);
    if last {
        std::fs::rename(tmp, path)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn index_put(
    app: AppHandle,
    browse_id: String,
    data: String,
    first: bool,
    last: bool,
) -> Result<(), String> {
    let path = file(&app, &browse_id).ok_or("not a list id")?;
    tauri::async_runtime::spawn_blocking(move || append(&path, &data, first, last))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Delete a list's copy (the playlist was deleted).
#[tauri::command]
pub async fn index_forget(app: AppHandle, browse_id: String) {
    if let Some(path) = file(&app, &browse_id) {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let _ = std::fs::remove_file(path.with_extension("json.tmp"));
            std::fs::remove_file(path)
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_and_cross_page_filter() {
        let mut data = String::from("header\n");
        for i in 0..205 {
            data.push_str(&format!("\"artist song {i}\"\t{i}\n"));
        }
        assert_eq!(
            read_page(data.as_bytes(), 0, &[]).unwrap().lines().count(),
            201
        );
        assert_eq!(
            read_page(data.as_bytes(), 200, &[]).unwrap(),
            "header\n200\n201\n202\n203\n204"
        );
        assert_eq!(
            read_page(data.as_bytes(), 0, &["204".into(), "artist".into()]).unwrap(),
            "header\n204"
        );
        assert_eq!(read_page(b"legacy".as_slice(), 0, &[]).unwrap(), "legacy");
    }

    #[test]
    fn partial_writes_do_not_replace_saved_copy() {
        let path = std::env::temp_dir().join(format!("ytmn-index-{}.json", std::process::id()));
        append(&path, "old", true, true).unwrap();
        append(&path, "new", true, false).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
        append(&path, " rows", false, true).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new rows");
        std::fs::remove_file(path).unwrap();
    }
}
