use crate::models::{Config, Project};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn config_dir() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Tero")
}

pub fn data_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("TeroData")
}

pub fn opencode_dir() -> PathBuf {
    data_dir().join("opencode")
}

pub fn config_path() -> PathBuf {
    config_dir().join("config.json")
}

pub fn ensure_dirs() -> Result<(), String> {
    fs::create_dir_all(config_dir()).map_err(|e| format!("No se pudo crear la carpeta de configuración: {e}"))?;
    fs::create_dir_all(data_dir()).map_err(|e| format!("No se pudo crear la carpeta de datos: {e}"))?;
    migrate_legacy_data();
    Ok(())
}

// La primera versión de Tero guardaba OpenCode dentro de su carpeta de instalación
// (%LOCALAPPDATA%\Tero). Ahora usamos %LOCALAPPDATA%\TeroData para no mezclar la
// aplicación instalada con los datos descargados.
fn migrate_legacy_data() {
    let Some(local) = dirs::data_local_dir() else { return; };
    let legacy_dir = local.join("Tero").join("opencode");
    let legacy_exe = legacy_dir.join("opencode.exe");
    if !legacy_exe.is_file() {
        return;
    }

    let target_dir = data_dir().join("opencode");
    let target_exe = target_dir.join("opencode.exe");
    if target_exe.is_file() {
        let _ = fs::remove_file(&legacy_exe);
        let _ = fs::remove_dir(&legacy_dir);
        return;
    }
    if fs::create_dir_all(&target_dir).is_err() {
        return;
    }
    if fs::copy(&legacy_exe, &target_exe).is_ok() {
        let _ = fs::remove_file(&legacy_exe);
        let _ = fs::remove_dir(&legacy_dir);
    }
}

pub fn load_config(path: &Path) -> Config {
    let Ok(text) = fs::read_to_string(path) else {
        return Config::default();
    };
    match serde_json::from_str::<Config>(&text) {
        Ok(mut config) => {
            if config.scrollback == 0 {
                config.scrollback = 5000;
            }
            config
        }
        Err(_) => {
            // No perdemos la configuración del usuario si el archivo quedó corrupto.
            let backup = path.with_extension(format!("corrupt-{}.json", now_ms()));
            let _ = fs::rename(path, backup);
            Config::default()
        }
    }
}

pub fn save_config(path: &Path, config: &Config) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("No se pudo crear la carpeta de configuración: {e}"))?;
    }
    let json = serde_json::to_string_pretty(config).map_err(|e| format!("No se pudo serializar la configuración: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("No se pudo escribir la configuración: {e}"))?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("No se pudo reemplazar la configuración: {e}"))?;
    }
    fs::rename(&tmp, path).map_err(|e| format!("No se pudo guardar la configuración: {e}"))?;
    Ok(())
}

pub fn clean_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

pub fn normalize_existing_dir(path: &str) -> Result<String, String> {
    let p = PathBuf::from(path);
    if !p.is_dir() {
        return Err("La carpeta seleccionada no existe.".into());
    }
    let canonical = fs::canonicalize(&p).unwrap_or(p);
    Ok(clean_path(&canonical))
}

pub fn project_name_from_path(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| path.to_string())
}

pub fn add_project(config: &mut Config, path: &str) -> Result<Project, String> {
    let normalized = normalize_existing_dir(path)?;
    if let Some(existing) = config
        .projects
        .iter()
        .find(|p| p.path.eq_ignore_ascii_case(&normalized))
    {
        return Ok(existing.clone());
    }
    let now = now_ms();
    let project = Project {
        id: format!("p_{}", uuid::Uuid::new_v4().simple()),
        name: project_name_from_path(&normalized),
        path: normalized,
        color: "#0A84FF".into(),
        icon: "folder".into(),
        pinned: false,
        created_at: now,
        last_opened_at: now,
        shell: None,
    };
    config.projects.push(project.clone());
    Ok(project)
}

pub fn opencode_db_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push(home.join(".local").join("share").join("opencode").join("opencode.db"));
        out.push(home.join(".opencode").join("opencode.db"));
    }
    if let Some(local) = dirs::data_local_dir() {
        out.push(local.join("opencode").join("opencode.db"));
    }
    if let Some(roaming) = dirs::config_dir() {
        out.push(roaming.join("opencode").join("opencode.db"));
    }
    out
}

pub fn opencode_db_path() -> Option<PathBuf> {
    opencode_db_candidates().into_iter().find(|p| p.is_file())
}
