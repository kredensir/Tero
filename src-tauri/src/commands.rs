use crate::github;
use crate::models::{
    Bootstrap, Config, FilePreview, FsListing, GitDiff, GitStatus, GithubStatus, ProjectUpdate,
    SessionRow, SettingsUpdate, UsageSummary,
};
use crate::opencode;
use crate::pty::{self, PtyManager};
use crate::shell;
use crate::state::AppState;
use crate::store;
use crate::telemetry;
use crate::workspace;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn with_config<F>(state: &AppState, mutate: F) -> Result<Config, String>
where
    F: FnOnce(&mut Config),
{
    with_config_result(state, |config| {
        mutate(config);
        Ok(())
    })
}

fn with_config_result<F>(state: &AppState, mutate: F) -> Result<Config, String>
where
    F: FnOnce(&mut Config) -> Result<(), String>,
{
    let mut guard = state
        .config
        .lock()
        .map_err(|_| "No se pudo acceder a la configuración.".to_string())?;
    mutate(&mut guard)?;
    let config = guard.clone();
    drop(guard);
    state.save(&config)?;
    Ok(config)
}

#[tauri::command]
pub fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    let config = state.config_snapshot();
    let opencode = state.opencode_status();
    let usage = telemetry::usage();
    let sessions = telemetry::sessions(None, 6).unwrap_or_default();
    let db = store::opencode_db_path().map(|p| p.to_string_lossy().to_string());
    Ok(Bootstrap {
        config,
        opencode,
        github: state.github_snapshot(),
        usage,
        sessions,
        app_version: env!("CARGO_PKG_VERSION").into(),
        config_dir: store::config_dir().to_string_lossy().to_string(),
        data_dir: state.data_dir.to_string_lossy().to_string(),
        opencode_db: db,
    })
}

#[tauri::command]
pub fn project_pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Elegir carpeta del proyecto")
        .pick_folder()
        .map(|p| store::clean_path(&p))
}

#[tauri::command]
pub fn project_add(state: State<'_, AppState>, path: String) -> Result<Config, String> {
    with_config_result(&state, |config| {
        store::add_project(config, &path).map(|_| ())
    })
}

#[tauri::command]
pub fn project_update(
    state: State<'_, AppState>,
    id: String,
    patch: ProjectUpdate,
) -> Result<Config, String> {
    with_config(&state, |config| {
        if let Some(project) = config.projects.iter_mut().find(|p| p.id == id) {
            if let Some(name) = patch.name {
                let trimmed = name.trim();
                if !trimmed.is_empty() {
                    project.name = trimmed.to_string();
                }
            }
            if let Some(color) = patch.color {
                project.color = color;
            }
            if let Some(icon) = patch.icon {
                project.icon = icon;
            }
            if let Some(pinned) = patch.pinned {
                project.pinned = pinned;
            }
            if let Some(shell) = patch.shell {
                project.shell = if shell.is_empty() { None } else { Some(shell) };
            }
        }
    })
}

#[tauri::command]
pub fn project_remove(state: State<'_, AppState>, id: String) -> Result<Config, String> {
    with_config(&state, |config| {
        config.projects.retain(|p| p.id != id);
    })
}

#[tauri::command]
pub fn project_touch(state: State<'_, AppState>, id: String) -> Result<Config, String> {
    with_config(&state, |config| {
        if let Some(project) = config.projects.iter_mut().find(|p| p.id == id) {
            project.last_opened_at = store::now_ms();
        }
    })
}

#[tauri::command]
pub fn settings_update(
    state: State<'_, AppState>,
    patch: SettingsUpdate,
) -> Result<Config, String> {
    with_config(&state, |config| {
        if let Some(theme) = patch.theme {
            config.theme = theme;
        }
        if let Some(language) = patch.language {
            config.language = language;
        }
        if let Some(shell) = patch.default_shell {
            config.default_shell = shell;
        }
        if let Some(scrollback) = patch.scrollback {
            config.scrollback = scrollback.clamp(500, 20000);
        }
        if let Some(done) = patch.onboarding_done {
            config.onboarding_done = done;
        }
        if let Some(start) = patch.start_with_windows {
            config.start_with_windows = start;
        }
    })
}

fn run_hidden(program: &str, args: &[&str]) -> Result<(), String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("No se pudo ejecutar {program}: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("{program} terminó con un error.")
        } else {
            err
        })
    }
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("No se pudo obtener la ruta de Tero: {e}"))?;
    let exe = exe.to_string_lossy().to_string();
    if enabled {
        let value = format!("\"{exe}\"");
        run_hidden(
            "reg.exe",
            &[
                "add",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "Tero",
                "/t",
                "REG_SZ",
                "/d",
                &value,
                "/f",
            ],
        )
    } else {
        let _ = run_hidden(
            "reg.exe",
            &[
                "delete",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "Tero",
                "/f",
            ],
        );
        Ok(())
    }
}

#[tauri::command]
pub fn opencode_status(state: State<'_, AppState>) -> crate::models::OpenCodeStatus {
    state.opencode_status()
}

#[tauri::command]
pub fn opencode_install(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("Ya hay una descarga de OpenCode en curso.".into());
    }
    if let Ok(mut error) = state.download_error.lock() {
        *error = None;
    }
    let data_dir = state.data_dir.clone();
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let result = opencode::download(&app_handle, &data_dir);
        let state = app_handle.state::<AppState>();
        state.downloading.store(false, Ordering::SeqCst);
        match result {
            Ok(_) => {
                if let Ok(mut error) = state.download_error.lock() {
                    *error = None;
                }
            }
            Err(error) => {
                if let Ok(mut slot) = state.download_error.lock() {
                    *slot = Some(error.clone());
                }
                let _ = app_handle.emit("opencode-install-error", error);
            }
        }
        let _ = app_handle.emit("opencode-changed", state.opencode_status());
    });
    Ok(())
}

#[tauri::command]
pub fn opencode_open_folder(state: State<'_, AppState>) -> Result<(), String> {
    std::fs::create_dir_all(&state.opencode_dir)
        .map_err(|e| format!("No se pudo crear la carpeta de OpenCode: {e}"))?;
    let path = state.opencode_dir.to_string_lossy().to_string();
    let mut cmd = Command::new("explorer.exe");
    cmd.arg(path);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("La ruta ya no existe.".into());
    }
    let mut cmd = Command::new("explorer.exe");
    cmd.arg(path);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    shell::open_url(&url)
}

#[tauri::command]
pub fn github_status(state: State<'_, AppState>) -> GithubStatus {
    state.github_snapshot()
}

#[tauri::command(async)]
pub fn github_connect(state: State<'_, AppState>, token: String) -> Result<GithubStatus, String> {
    let token = token.trim().to_string();
    let status = github::validate_token(&token)?;
    github::save(&state.data_dir, &status, &token)?;
    state.set_github(status.clone());
    Ok(status)
}

#[tauri::command(async)]
pub fn github_refresh(state: State<'_, AppState>) -> Result<GithubStatus, String> {
    let token = github::load_token(&state.data_dir)?;
    let status = github::validate_token(&token)?;
    github::save(&state.data_dir, &status, &token)?;
    state.set_github(status.clone());
    Ok(status)
}

#[tauri::command]
pub fn github_disconnect(state: State<'_, AppState>) -> GithubStatus {
    github::clear(&state.data_dir);
    let status = GithubStatus::default();
    state.set_github(status.clone());
    status
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    manager: State<'_, PtyManager>,
    kind: String,
    project_id: Option<String>,
    cwd: Option<String>,
    args: Option<Vec<String>>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<String, String> {
    let config = state.config_snapshot();
    let project = project_id
        .as_ref()
        .and_then(|id| config.projects.iter().find(|p| &p.id == id).cloned());
    let workdir = project
        .as_ref()
        .map(|p| p.path.clone())
        .or(cwd)
        .ok_or_else(|| "No se indicó una carpeta de trabajo.".to_string())?;

    let (program, mut arguments) = if kind == "opencode" {
        let status = state.opencode_status();
        let path = status.path.ok_or_else(|| {
            "OpenCode aún no está instalado. Descárgalo desde la pantalla de inicio.".to_string()
        })?;
        let mut arguments = args.unwrap_or_default();
        // Servidor privado por terminal: evita conflictos con el servicio en segundo plano
        // que el usuario pueda tener abierto y permite cerrar todo el árbol al salir.
        if !arguments.iter().any(|arg| arg == "--standalone") {
            arguments.insert(0, "--standalone".to_string());
        }
        (path, arguments)
    } else {
        let shell = project
            .as_ref()
            .and_then(|p| p.shell.clone())
            .unwrap_or_else(|| config.default_shell.clone());
        match shell.as_str() {
            "cmd" => ("cmd.exe".to_string(), vec!["/Q".to_string()]),
            _ => ("powershell.exe".to_string(), vec!["-NoLogo".to_string()]),
        }
    };
    if kind == "opencode" {
        arguments.retain(|arg| !arg.is_empty());
    }

    pty::spawn(
        &app,
        &manager,
        pty::SpawnOptions {
            program: &program,
            args: arguments,
            cwd: &workdir,
            cols: cols.unwrap_or(120),
            rows: rows.unwrap_or(30),
        },
    )
}

#[tauri::command]
pub fn pty_write(manager: State<'_, PtyManager>, id: String, data: String) -> Result<(), String> {
    pty::write(&manager, &id, &data)
}

#[tauri::command]
pub fn pty_resize(
    manager: State<'_, PtyManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    pty::resize(&manager, &id, cols, rows)
}

#[tauri::command]
pub fn pty_kill(
    app: AppHandle,
    manager: State<'_, PtyManager>,
    id: String,
) -> Result<(), String> {
    pty::kill(&app, &manager, &id)
}

#[tauri::command]
pub fn pty_active(manager: State<'_, PtyManager>) -> Vec<String> {
    pty::active_ids(&manager)
}

#[tauri::command(async)]
pub fn workspace_list(
    state: State<'_, AppState>,
    project_id: String,
    path: Option<String>,
) -> Result<FsListing, String> {
    workspace::list_dir(&state, &project_id, path.as_deref().unwrap_or(""))
}

#[tauri::command(async)]
pub fn workspace_read_file(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
) -> Result<FilePreview, String> {
    workspace::read_file(&state, &project_id, &path)
}

#[tauri::command(async)]
pub fn workspace_save(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
    content: String,
) -> Result<(), String> {
    workspace::write_file(&state, &project_id, &path, &content)
}

#[tauri::command(async)]
pub fn workspace_open(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
    with_dialog: Option<bool>,
) -> Result<(), String> {
    workspace::open_external(&state, &project_id, &path, with_dialog.unwrap_or(false))
}

#[tauri::command(async)]
pub fn workspace_git_status(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<GitStatus, String> {
    Ok(workspace::git_status(&state, &project_id))
}

#[tauri::command(async)]
pub fn workspace_git_diff(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
    staged: bool,
    untracked: bool,
) -> Result<GitDiff, String> {
    workspace::git_diff(&state, &project_id, &path, staged, untracked)
}

#[tauri::command(async)]
pub fn workspace_reveal(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
) -> Result<(), String> {
    workspace::reveal(&state, &project_id, &path)
}

#[tauri::command]
pub fn sessions_list(search: Option<String>, limit: Option<usize>) -> Result<Vec<SessionRow>, String> {
    telemetry::sessions(search, limit.unwrap_or(100))
}

#[tauri::command]
pub fn usage_get() -> UsageSummary {
    telemetry::usage()
}
