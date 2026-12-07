use crate::models::OpenCodeStatus;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const VERSION_TIMEOUT: Duration = Duration::from_secs(120);
const STATUS_VERSION_TIMEOUT: Duration = Duration::from_secs(10);

fn hidden_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn version_with_timeout(path: &Path, timeout: Duration) -> Option<String> {
    let mut child = hidden_command(path)
        .arg("--version")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + timeout;

    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut text = String::new();
                child.stdout.take()?.read_to_string(&mut text).ok()?;
                let first = text.lines().next().unwrap_or("").trim();
                if first.is_empty() {
                    return None;
                }
                // `opencode --version` devuelve "opencode v2.4.5"; mostramos solo la versión.
                let cleaned = first
                    .strip_prefix("opencode")
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(first);
                return Some(cleaned.to_string());
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    // Un binario bloqueado no debe impedir que arranque Tero.
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(_) => return None,
        }
    }
}

pub fn version_of(path: &Path) -> Option<String> {
    version_with_timeout(path, VERSION_TIMEOUT)
}

fn version_of_quick(path: &Path) -> Option<String> {
    version_with_timeout(path, STATUS_VERSION_TIMEOUT)
}

fn find_in_path() -> Option<PathBuf> {
    let output = Command::new("where.exe")
        .arg("opencode")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

pub fn find_installed(data_dir: &Path) -> Option<(PathBuf, String, bool)> {
    let managed = data_dir.join("opencode").join("opencode.exe");
    if managed.is_file() {
        return Some((managed, "Tero".into(), true));
    }

    // Versiones anteriores guardaban la copia administrada dentro de la carpeta de instalación.
    if let Some(local) = dirs::data_local_dir() {
        let legacy = local.join("Tero").join("opencode").join("opencode.exe");
        if legacy.is_file() {
            return Some((legacy, "Tero".into(), true));
        }
    }

    if let Some(home) = dirs::home_dir() {
        let user_path = home.join(".opencode").join("bin").join("opencode.exe");
        if user_path.is_file() {
            return Some((user_path, "Instalación existente".into(), false));
        }
    }

    if let Some(local) = dirs::data_local_dir() {
        let local_path = local.join("Programs").join("opencode").join("opencode.exe");
        if local_path.is_file() {
            return Some((local_path, "Instalación existente".into(), false));
        }
    }

    find_in_path().map(|p| (p, "PATH".into(), false))
}

pub fn status(data_dir: &Path, downloading: bool, error: Option<String>) -> OpenCodeStatus {
    match find_installed(data_dir) {
        Some((path, source, managed)) => OpenCodeStatus {
            installed: true,
            version: version_of_quick(&path),
            path: Some(path.to_string_lossy().to_string()),
            source,
            managed,
            downloading,
            error,
        },
        None => OpenCodeStatus {
            installed: false,
            path: None,
            version: None,
            source: "No instalado".into(),
            managed: false,
            downloading,
            error,
        },
    }
}

pub fn download_url() -> String {
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86_64") {
        #[cfg(target_arch = "x86_64")]
        {
            if std::arch::is_x86_feature_detected!("avx2") {
                "x64"
            } else {
                // Equipos antiguos sin AVX2 (por ejemplo Celeron de gama baja).
                "x64-baseline"
            }
        }
        #[cfg(not(target_arch = "x86_64"))]
        {
            "x64"
        }
    } else {
        "x64"
    };
    format!("https://opencode.ai/update/api/latest/cli/opencode/opencode-windows-{arch}.zip")
}

fn emit_progress(app: &AppHandle, phase: &str, received: u64, total: u64) {
    let percent = if total > 0 {
        ((received as f64 / total as f64) * 100.0).round() as u32
    } else {
        0
    };
    let _ = app.emit(
        "opencode-progress",
        serde_json::json!({
            "phase": phase,
            "received": received,
            "total": total,
            "percent": percent
        }),
    );
}

pub fn download(app: &AppHandle, data_dir: &Path) -> Result<PathBuf, String> {
    let dir = data_dir.join("opencode");
    fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear la carpeta de OpenCode: {e}"))?;

    let url = download_url();
    let zip_path = dir.join("opencode-download.zip");
    emit_progress(app, "download", 0, 0);

    // Límites de espera para no quedar bloqueados si la red se cuelga.
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_per_read(Some(Duration::from_secs(45)))
        .build()
        .into();
    let response = agent
        .get(&url)
        .call()
        .map_err(|e| format!("No se pudo descargar OpenCode: {e}"))?;
    let total = response.body().content_length().unwrap_or(0);
    let mut reader = response.into_body().into_reader();
    let mut file = File::create(&zip_path).map_err(|e| format!("No se pudo crear el archivo temporal: {e}"))?;
    let mut buffer = [0u8; 64 * 1024];
    let mut received: u64 = 0;
    let mut last_emit = Instant::now();

    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|e| format!("Se interrumpió la descarga: {e}"))?;
        if read == 0 {
            break;
        }
        file.write_all(&buffer[..read])
            .map_err(|e| format!("No se pudo escribir la descarga: {e}"))?;
        received += read as u64;
        if last_emit.elapsed() > Duration::from_millis(120) {
            emit_progress(app, "download", received, total);
            last_emit = Instant::now();
        }
    }
    file.flush().ok();
    drop(file);
    emit_progress(app, "download", received, total);

    if received == 0 {
        let _ = fs::remove_file(&zip_path);
        return Err("La descarga de OpenCode llegó vacía. Revisa tu conexión.".into());
    }

    emit_progress(app, "extract", 0, 0);
    let archive_file = File::open(&zip_path).map_err(|e| format!("No se pudo abrir el paquete descargado: {e}"))?;
    let mut archive = zip::ZipArchive::new(archive_file).map_err(|e| format!("El paquete descargado no es válido: {e}"))?;

    let mut index = None;
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("No se pudo leer el paquete descargado: {e}"))?;
        let name = entry
            .name()
            .map_err(|e| format!("No se pudo leer el paquete descargado: {e}"))?;
        if name.to_ascii_lowercase().ends_with("opencode.exe") {
            index = Some(i);
            break;
        }
    }
    let index = index.ok_or_else(|| "El paquete no contiene opencode.exe.".to_string())?;

    let target = dir.join("opencode.exe");
    let temp_exe = dir.join("opencode.exe.new");
    {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("No se pudo extraer OpenCode: {e}"))?;
        let mut out = File::create(&temp_exe).map_err(|e| format!("No se pudo crear opencode.exe: {e}"))?;
        std::io::copy(&mut entry, &mut out).map_err(|e| format!("No se pudo extraer opencode.exe: {e}"))?;
        out.flush().ok();
    }
    drop(archive);
    let _ = fs::remove_file(&zip_path);

    if target.exists() {
        fs::remove_file(&target)
            .map_err(|e| format!("No se pudo reemplazar OpenCode (¿está abierto en una terminal?): {e}"))?;
    }
    fs::rename(&temp_exe, &target).map_err(|e| format!("No se pudo activar OpenCode: {e}"))?;

    emit_progress(app, "verify", 0, 0);
    let version = version_of(&target).ok_or_else(|| {
        let _ = fs::remove_file(&target);
        "OpenCode se descargó pero no pudo ejecutarse. Prueba de nuevo o descarga el binario manualmente.".to_string()
    })?;
    let _ = app.emit(
        "opencode-installed",
        serde_json::json!({
            "path": target.to_string_lossy(),
            "version": version
        }),
    );
    Ok(target)
}

