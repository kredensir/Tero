use base64::{engine::general_purpose::STANDARD, Engine as _};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct PtyManager {
    pub sessions: Mutex<HashMap<String, PtySession>>,
}

#[derive(Clone, Serialize)]
struct PtyOutput {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct PtyExit {
    id: String,
}

pub struct SpawnOptions<'a> {
    pub program: &'a str,
    pub args: Vec<String>,
    pub cwd: &'a str,
    pub cols: u16,
    pub rows: u16,
}

pub fn spawn(
    app: &AppHandle,
    manager: &PtyManager,
    options: SpawnOptions<'_>,
) -> Result<String, String> {
    let cwd = Path::new(options.cwd);
    if !cwd.is_dir() {
        return Err("La carpeta del proyecto ya no existe.".into());
    }

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: options.rows.clamp(5, 200),
            cols: options.cols.clamp(20, 400),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("No se pudo crear la terminal: {e}"))?;

    let mut cmd = CommandBuilder::new(options.program);
    cmd.cwd(cwd);
    for arg in &options.args {
        cmd.arg(arg);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERO_APP", "1");

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("No se pudo iniciar el proceso: {e}"))?;
    drop(pair.slave);

    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("No se pudo leer la terminal: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("No se pudo escribir en la terminal: {e}"))?;

    let id = format!("pty_{}", uuid::Uuid::new_v4().simple());
    let session = PtySession {
        master: pair.master,
        writer,
        child,
    };
    manager
        .sessions
        .lock()
        .map_err(|_| "La terminal está bloqueada.".to_string())?
        .insert(id.clone(), session);

    let app_handle = app.clone();
    let thread_id = id.clone();
    std::thread::spawn(move || {
        let mut reader = reader;
        let mut buffer = [0u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let data = STANDARD.encode(&buffer[..n]);
                    let _ = app_handle.emit(
                        "pty-output",
                        PtyOutput {
                            id: thread_id.clone(),
                            data,
                        },
                    );
                }
                Err(_) => break,
            }
        }
        let _ = app_handle.emit(
            "pty-exit",
            PtyExit {
                id: thread_id.clone(),
            },
        );
        if let Ok(mut sessions) = app_handle.state::<PtyManager>().sessions.lock() {
            sessions.remove(&thread_id);
        }
    });

    Ok(id)
}

pub fn write(manager: &PtyManager, id: &str, data: &str) -> Result<(), String> {
    let mut sessions = manager
        .sessions
        .lock()
        .map_err(|_| "La terminal está bloqueada.".to_string())?;
    let session = sessions
        .get_mut(id)
        .ok_or_else(|| "La terminal ya no está activa.".to_string())?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("No se pudo enviar texto a la terminal: {e}"))?;
    session
        .writer
        .flush()
        .map_err(|e| format!("No se pudo enviar texto a la terminal: {e}"))?;
    Ok(())
}

pub fn resize(manager: &PtyManager, id: &str, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = manager
        .sessions
        .lock()
        .map_err(|_| "La terminal está bloqueada.".to_string())?;
    let session = sessions
        .get(id)
        .ok_or_else(|| "La terminal ya no está activa.".to_string())?;
    session
        .master
        .resize(PtySize {
            rows: rows.clamp(5, 200),
            cols: cols.clamp(20, 400),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("No se pudo redimensionar la terminal: {e}"))?;
    Ok(())
}

fn terminate(session: &mut PtySession) {
    // En Windows matamos el árbol completo para no dejar servidores hijos huérfanos.
    #[cfg(windows)]
    if let Some(pid) = session.child.process_id() {
        let mut cmd = std::process::Command::new("taskkill.exe");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.status();
    }
    let _ = session.child.kill();
}

pub fn kill(app: &AppHandle, manager: &PtyManager, id: &str) -> Result<(), String> {
    let mut session = manager
        .sessions
        .lock()
        .map_err(|_| "La terminal está bloqueada.".to_string())?
        .remove(id)
        .ok_or_else(|| "La terminal ya no está activa.".to_string())?;
    terminate(&mut session);
    drop(session);
    let _ = app.emit(
        "pty-exit",
        PtyExit {
            id: id.to_string(),
        },
    );
    Ok(())
}

pub fn active_ids(manager: &PtyManager) -> Vec<String> {
    manager
        .sessions
        .lock()
        .map(|sessions| sessions.keys().cloned().collect())
        .unwrap_or_default()
}

pub fn kill_all(manager: &PtyManager) {
    if let Ok(mut sessions) = manager.sessions.lock() {
        for (_, mut session) in sessions.drain() {
            terminate(&mut session);
        }
    }
}
