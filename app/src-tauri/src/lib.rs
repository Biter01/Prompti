//! Prompti has no backend logic of its own: the PromptLang core runs in the web view.
//! Rust only hosts the window and the file system and dialog plugins.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .expect("error while running Prompti");
}
