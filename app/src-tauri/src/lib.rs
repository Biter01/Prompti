//! Prompti has no backend logic of its own: the PromptLang core runs in the web view.
//! Rust only hosts the window and the file system and dialog plugins.

use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

/// Lets the user pick a `.plang` file. Its folder (with everything below it) becomes accessible,
/// because the layout, status and prompt files live next to the spec.
#[tauri::command]
async fn pick_spec(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Open spec")
        .add_filter("PromptLang spec", &["plang"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let folder = path.parent().ok_or_else(|| "The file has no folder".to_string())?;
    app.fs_scope().allow_directory(folder, true).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![pick_spec])
        .run(tauri::generate_context!())
        .expect("error while running Prompti");
}
