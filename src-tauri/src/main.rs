#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod document;
mod github;
mod models;
mod opencode;
mod pty;
mod shell;
mod state;
mod store;
mod telemetry;
mod workspace;

use pty::PtyManager;
use state::AppState;
use tauri::Manager;

fn main() {
    let app_state = AppState::new().expect("No se pudo iniciar la configuración de Tero");

    let app = tauri::Builder::default()
        .manage(app_state)
        .manage(PtyManager::default())
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::project_pick_folder,
            commands::project_add,
            commands::project_update,
            commands::project_remove,
            commands::project_touch,
            commands::settings_update,
            commands::set_autostart,
            commands::opencode_status,
            commands::opencode_install,
            commands::opencode_open_folder,
            commands::open_path,
            commands::open_url,
            commands::github_status,
            commands::github_connect,
            commands::github_refresh,
            commands::github_disconnect,
            commands::pty_spawn,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_kill,
            commands::pty_active,
            commands::workspace_list,
            commands::workspace_read_file,
            commands::workspace_save,
            commands::workspace_open,
            commands::workspace_git_status,
            commands::workspace_git_diff,
            commands::workspace_reveal,
            commands::sessions_list,
            commands::usage_get,
        ])
        .setup(|app| {
            telemetry::start_watcher(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Error al compilar la aplicación Tero");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let manager = app_handle.state::<PtyManager>();
            pty::kill_all(&manager);
        }
    });
}
