//! Saving text the user exported (e.g. the analyzer CSV). The save dialog is
//! opened here, in Rust: the webview never supplies a path, so it can only
//! write where the user chose (the dialog already confirms replacing a file).
use std::fs;
use std::io::Write;
use std::path::Path;

/// Largest export accepted; the analyzer keeps at most a few MiB.
pub const SAVE_TEXT_MAX_BYTES: usize = 32 * 1024 * 1024;

pub fn save_text(path: &Path, content: &str) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("Caminho vazio".into());
    }
    if content.len() > SAVE_TEXT_MAX_BYTES {
        return Err(format!(
            "Conteúdo maior que {} MiB; exportação não realizada",
            SAVE_TEXT_MAX_BYTES / (1024 * 1024)
        ));
    }
    // Write a sibling temp file, then rename: a failure never leaves a
    // truncated file under the chosen name.
    let file_name = path
        .file_name()
        .ok_or_else(|| "Caminho sem nome de arquivo".to_string())?;
    let temp = path.with_file_name(format!(".{}.part", file_name.to_string_lossy()));
    let result = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&temp);
        return Err(format!("Falha ao salvar o arquivo: {error}"));
    }
    Ok(())
}

/// Keeps only a plain file name for the dialog suggestion.
fn suggested_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(120)
        .collect();
    if clean.trim_matches('.').is_empty() { "serialhub.csv".into() } else { clean }
}

/// Asks where to save and writes the CSV there. `Ok(false)` when cancelled.
#[tauri::command]
pub async fn save_text_file(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    if content.len() > SAVE_TEXT_MAX_BYTES {
        return save_text(Path::new("_"), &content).map(|_| false);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .add_filter("CSV", &["csv"])
            .set_file_name(suggested_name(&default_name))
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = chosen.into_path().map_err(|error| error.to_string())?;
        save_text(&path, &content).map(|_| true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "serialhub-save-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn suggested_names_drop_folders_and_reserved_characters() {
        assert_eq!(suggested_name("../../etc/a.csv"), "a.csv");
        assert_eq!(suggested_name("C:\\x\\b:c?.csv"), "bc.csv");
        assert_eq!(suggested_name(".."), "serialhub.csv");
    }

    #[test]
    fn writes_and_replaces_without_leaving_temporary_files() {
        let dir = temp_dir();
        let path = dir.join("plot.csv");
        save_text(&path, "line,temp\n1,23.5\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "line,temp\n1,23.5\n");
        save_text(&path, "line\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "line\n");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_empty_paths_oversized_content_and_missing_folders() {
        assert!(save_text(Path::new(""), "x").is_err());
        let dir = temp_dir();
        let big = "x".repeat(SAVE_TEXT_MAX_BYTES + 1);
        assert!(save_text(&dir.join("big.csv"), &big).unwrap_err().contains("MiB"));
        assert!(save_text(&dir.join("missing").join("a.csv"), "x").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0, "nothing partial is left");
        fs::remove_dir_all(&dir).unwrap();
    }
}
