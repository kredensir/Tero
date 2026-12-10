use crate::document;
use crate::models::{FilePreview, FsEntry, FsListing, GitDiff, GitFile, GitStatus, TablePreview};
use crate::shell;
use crate::state::AppState;
use crate::store;
use base64::Engine;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_ENTRIES: usize = 2000;
const MAX_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_IMAGE_BYTES: u64 = 6 * 1024 * 1024;
const MAX_PDF_BYTES: u64 = 24 * 1024 * 1024;
const MAX_DOCX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_WRITE_BYTES: usize = 2 * 1024 * 1024;
const MAX_DIFF_BYTES: usize = 800 * 1024;
const MAX_DIFF_LINES: usize = 5000;
const MAX_GIT_FILES: usize = 4000;
const GIT_TIMEOUT: Duration = Duration::from_secs(15);

enum RunError {
    Spawn,
    Timeout,
    Other(String),
}

struct Output {
    success: bool,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

enum GitError {
    Missing,
    Command(String),
}

fn project_root(state: &AppState, project_id: &str) -> Result<PathBuf, String> {
    let config = state.config_snapshot();
    let project = config
        .projects
        .iter()
        .find(|p| p.id == project_id)
        .ok_or_else(|| "El proyecto ya no existe.".to_string())?;
    let root = fs::canonicalize(&project.path)
        .map_err(|_| "La carpeta del proyecto no existe o no es accesible.".to_string())?;
    Ok(root)
}

fn sanitize_relative(path: &str) -> Result<PathBuf, String> {
    let text = path.replace('\\', "/");
    let trimmed = text.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(PathBuf::new());
    }
    let mut out = PathBuf::new();
    for part in Path::new(trimmed).components() {
        match part {
            Component::Normal(name) => out.push(name),
            _ => return Err("Ruta no válida.".into()),
        }
    }
    Ok(out)
}

fn relative_string(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(name) => Some(name.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn normalized_relative(path: &str) -> String {
    sanitize_relative(path)
        .map(|value| relative_string(&value))
        .unwrap_or_default()
}

fn resolve_in_root(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let rel = sanitize_relative(relative)?;
    let joined = root.join(&rel);
    let canonical = fs::canonicalize(&joined).unwrap_or(joined);
    if !canonical.starts_with(root) {
        return Err("La ruta está fuera del proyecto.".into());
    }
    Ok(canonical)
}

fn reject_git_internal(relative: &str) -> Result<(), String> {
    if relative
        .split('/')
        .any(|part| part.eq_ignore_ascii_case(".git"))
    {
        return Err("No se puede modificar el contenido interno de Git.".into());
    }
    Ok(())
}

// Cuando el proyecto es una subcarpeta de un repositorio, Git devuelve rutas
// relativas a la raíz del repositorio. Este prefijo permite limitar el estado y
// los diffs a la carpeta registrada por el usuario.
fn project_prefix(top: &Path, root: &Path) -> Option<String> {
    let rel = root.strip_prefix(top).ok()?;
    let prefix = relative_string(rel);
    if prefix.is_empty() {
        None
    } else {
        Some(prefix)
    }
}

fn inside_project(path: &str, prefix: &str) -> bool {
    path == prefix || path.starts_with(&format!("{prefix}/"))
}

fn modified_ms(meta: &fs::Metadata) -> Option<i64> {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
}

pub fn list_dir(state: &AppState, project_id: &str, relative: &str) -> Result<FsListing, String> {
    let root = project_root(state, project_id)?;
    let relative_path = sanitize_relative(relative)?;
    let base = relative_string(&relative_path);
    let dir = resolve_in_root(&root, &base)?;
    if !dir.is_dir() {
        return Err("La carpeta ya no existe.".into());
    }

    let mut entries = Vec::new();
    let reader = fs::read_dir(&dir).map_err(|e| format!("No se pudo leer la carpeta: {e}"))?;
    let mut truncated = false;
    for item in reader.flatten() {
        if entries.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if name == ".git" {
            continue;
        }
        let Ok(meta) = item.metadata() else { continue };
        let is_dir = meta.is_dir();
        let child = if base.is_empty() {
            name.clone()
        } else {
            format!("{base}/{name}")
        };
        entries.push(FsEntry {
            name,
            path: child,
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
            modified: modified_ms(&meta),
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(FsListing {
        path: base,
        entries,
        truncated,
    })
}

fn language_for(name: &str, ext: &str) -> &'static str {
    match ext {
        "rs" => "Rust",
        "js" | "mjs" | "cjs" => "JavaScript",
        "ts" => "TypeScript",
        "tsx" => "TSX",
        "jsx" => "JSX",
        "html" | "htm" => "HTML",
        "css" => "CSS",
        "scss" => "SCSS",
        "json" => "JSON",
        "jsonc" => "JSON",
        "md" | "mdx" => "Markdown",
        "toml" => "TOML",
        "yml" | "yaml" => "YAML",
        "ps1" => "PowerShell",
        "cmd" | "bat" => "Batch",
        "py" => "Python",
        "go" => "Go",
        "c" | "h" => "C",
        "cpp" | "cc" | "cxx" | "hpp" => "C++",
        "cs" => "C#",
        "java" => "Java",
        "php" => "PHP",
        "rb" => "Ruby",
        "sql" => "SQL",
        "sh" | "bash" => "Shell",
        "xml" | "svg" => "XML",
        "txt" | "log" | "ini" | "cfg" | "env" => "Texto",
        _ => {
            if name.eq_ignore_ascii_case(".gitignore")
                || name.eq_ignore_ascii_case(".gitattributes")
            {
                "Git"
            } else {
                "Texto"
            }
        }
    }
}

fn image_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        _ => None,
    }
}

fn truncate_text(text: String, limit: usize, note: &str) -> (String, bool) {
    if text.len() <= limit {
        return (text, false);
    }
    let mut end = limit;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = text[..end].to_string();
    out.push_str("\n\n");
    out.push_str(note);
    (out, true)
}

pub fn read_file(state: &AppState, project_id: &str, relative: &str) -> Result<FilePreview, String> {
    let root = project_root(state, project_id)?;
    let rel = normalized_relative(relative);
    if rel.is_empty() {
        return Err("Selecciona un archivo.".into());
    }
    let full = resolve_in_root(&root, &rel)?;
    let meta = fs::metadata(&full).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    if !meta.is_file() {
        return Err("La ruta no es un archivo.".into());
    }

    let name = full
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| rel.clone());
    let ext = full
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let size = meta.len();
    let modified = modified_ms(&meta);

    if ext == "pdf" {
        if size <= MAX_PDF_BYTES {
            let bytes = fs::read(&full).map_err(|e| format!("No se pudo leer el PDF: {e}"))?;
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            return Ok(FilePreview {
                path: rel,
                name,
                size,
                modified,
                kind: "pdf".into(),
                language: "PDF".into(),
                content: None,
                data_url: Some(format!("data:application/pdf;base64,{encoded}")),
                html: None,
                table: None,
                truncated: false,
                read_only: false,
            });
        }
        return Ok(FilePreview {
            path: rel,
            name,
            size,
            modified,
            kind: "too_large".into(),
            language: "PDF".into(),
            content: None,
            data_url: None,
            html: None,
            table: None,
            truncated: false,
            read_only: false,
        });
    }

    if ext == "docx" {
        if size > MAX_DOCX_BYTES {
            return Ok(FilePreview {
                path: rel,
                name,
                size,
                modified,
                kind: "too_large".into(),
                language: "Word".into(),
                content: None,
                data_url: None,
                html: None,
                table: None,
                truncated: false,
                read_only: false,
            });
        }
        let (html, truncated) = document::docx_preview(&full)?;
        return Ok(FilePreview {
            path: rel,
            name,
            size,
            modified,
            kind: "docx".into(),
            language: "Word".into(),
            content: None,
            data_url: None,
            html: Some(html),
            table: None,
            truncated,
            read_only: false,
        });
    }

    if ext == "csv" || ext == "tsv" || ext == "tab" {
        let tsv = ext != "csv";
        let table: TablePreview = document::csv_preview(&full, tsv)?;
        let truncated = table.truncated;
        return Ok(FilePreview {
            path: rel,
            name,
            size,
            modified,
            kind: "table".into(),
            language: if tsv { "TSV" } else { "CSV" }.into(),
            content: None,
            data_url: None,
            html: None,
            table: Some(table),
            truncated,
            read_only: false,
        });
    }

    let image = image_mime(&ext);
    let language = if image.is_some() {
        "Imagen".to_string()
    } else {
        language_for(&name, &ext).to_string()
    };

    if let Some(mime) = image {
        if size <= MAX_IMAGE_BYTES {
            let bytes = fs::read(&full).map_err(|e| format!("No se pudo leer la imagen: {e}"))?;
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            return Ok(FilePreview {
                path: rel,
                name,
                size,
                modified,
                kind: "image".into(),
                language,
                content: None,
                data_url: Some(format!("data:{mime};base64,{encoded}")),
                html: None,
                table: None,
                truncated: false,
                read_only: false,
            });
        }
        return Ok(FilePreview {
            path: rel,
            name,
            size,
            modified,
            kind: "too_large".into(),
            language,
            content: None,
            data_url: None,
            html: None,
            table: None,
            truncated: false,
            read_only: false,
        });
    }

    let mut file = File::open(&full).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut buffer = Vec::new();
    file.by_ref()
        .take(MAX_PREVIEW_BYTES as u64)
        .read_to_end(&mut buffer)
        .map_err(|e| format!("No se pudo leer el archivo: {e}"))?;
    let truncated = size > buffer.len() as u64;

    if buffer.iter().take(8000).any(|b| *b == 0) {
        return Ok(FilePreview {
            path: rel,
            name,
            size,
            modified,
            kind: "binary".into(),
            language: "Binario".into(),
            content: None,
            data_url: None,
            html: None,
            table: None,
            truncated: false,
            read_only: false,
        });
    }

    let (text, read_only) = match std::str::from_utf8(&buffer) {
        Ok(valid) => (valid.trim_start_matches('\u{feff}').to_string(), false),
        Err(_) => {
            let (decoded, _, _) = encoding_rs::WINDOWS_1252.decode(&buffer);
            (decoded.trim_start_matches('\u{feff}').to_string(), true)
        }
    };
    Ok(FilePreview {
        path: rel,
        name,
        size,
        modified,
        kind: "text".into(),
        language,
        content: Some(text),
        data_url: None,
        html: None,
        table: None,
        truncated,
        read_only,
    })
}

pub fn write_file(
    state: &AppState,
    project_id: &str,
    relative: &str,
    content: &str,
) -> Result<(), String> {
    let root = project_root(state, project_id)?;
    let rel = normalized_relative(relative);
    if rel.is_empty() {
        return Err("Selecciona un archivo.".into());
    }
    reject_git_internal(&rel)?;
    if content.len() > MAX_WRITE_BYTES {
        return Err("El archivo es demasiado grande para editarlo en Tero.".into());
    }
    if content.as_bytes().contains(&0) {
        return Err("El contenido no es un archivo de texto válido.".into());
    }
    let full = resolve_in_root(&root, &rel)?;
    let meta = fs::metadata(&full).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    if !meta.is_file() {
        return Err("La ruta no es un archivo.".into());
    }
    if meta.len() > MAX_WRITE_BYTES as u64 {
        return Err("El archivo es demasiado grande para editarlo en Tero.".into());
    }
    let original = fs::read(&full).map_err(|e| format!("No se pudo leer el archivo: {e}"))?;
    if original.iter().take(8000).any(|byte| *byte == 0) {
        return Err("No se pueden editar archivos binarios.".into());
    }
    if std::str::from_utf8(&original).is_err() {
        return Err(
            "El archivo no está en UTF-8. Ábrelo con otra aplicación para editarlo.".into(),
        );
    }
    let uses_crlf = original.windows(2).any(|pair| pair == b"\r\n");
    let has_bom = original.starts_with(&[0xEF, 0xBB, 0xBF]);
    let normalized = content.replace("\r\n", "\n");
    let output = if uses_crlf {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };
    let mut bytes = Vec::with_capacity(output.len() + if has_bom { 3 } else { 0 });
    if has_bom {
        bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    bytes.extend_from_slice(output.as_bytes());
    fs::write(&full, &bytes).map_err(|e| format!("No se pudo guardar el archivo: {e}"))?;
    Ok(())
}

pub fn open_external(
    state: &AppState,
    project_id: &str,
    relative: &str,
    with_dialog: bool,
) -> Result<(), String> {
    let root = project_root(state, project_id)?;
    let rel = normalized_relative(relative);
    if rel.is_empty() {
        return Err("Selecciona un archivo.".into());
    }
    reject_git_internal(&rel)?;
    let full = resolve_in_root(&root, &rel)?;
    if !full.is_file() {
        return Err("La ruta no es un archivo.".into());
    }
    if with_dialog {
        shell::open_with_dialog(&full)
    } else {
        shell::open_path(&full)
    }
}

fn run(program: &str, args: &[String], cwd: Option<&Path>, timeout: Duration) -> Result<Output, RunError> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let mut child = cmd.spawn().map_err(|_| RunError::Spawn)?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| RunError::Other("No se pudo leer la salida del proceso.".into()))?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| RunError::Other("No se pudo leer la salida del proceso.".into()))?;
    let out_thread = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let err_thread = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        buf
    });

    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout = out_thread.join().unwrap_or_default();
                let stderr = err_thread.join().unwrap_or_default();
                return Ok(Output {
                    success: status.success(),
                    stdout,
                    stderr,
                });
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_thread.join();
                    let _ = err_thread.join();
                    return Err(RunError::Timeout);
                }
                thread::sleep(Duration::from_millis(30));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = out_thread.join();
                let _ = err_thread.join();
                return Err(RunError::Other(format!("No se pudo esperar al proceso: {e}")));
            }
        }
    }
}

fn git(root: &Path, args: &[&str]) -> Result<String, GitError> {
    let mut full = vec![
        "--no-optional-locks".to_string(),
        "-C".to_string(),
        store::clean_path(root),
    ];
    full.extend(args.iter().map(|arg| arg.to_string()));
    match run("git", &full, None, GIT_TIMEOUT) {
        Ok(out) if out.success => Ok(String::from_utf8_lossy(&out.stdout).to_string()),
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(GitError::Command(if text.is_empty() {
                "Git terminó con un error.".into()
            } else {
                text
            }))
        }
        Err(RunError::Spawn) => Err(GitError::Missing),
        Err(RunError::Timeout) => Err(GitError::Command(
            "Git tardó demasiado. El repositorio puede ser muy grande.".into(),
        )),
        Err(RunError::Other(message)) => Err(GitError::Command(message)),
    }
}

fn is_not_repo(message: &str) -> bool {
    message.to_lowercase().contains("not a git repository")
}

fn repo_root(root: &Path) -> Result<PathBuf, String> {
    match git(root, &["rev-parse", "--show-toplevel"]) {
        Ok(text) => {
            let raw = text.trim();
            if raw.is_empty() {
                return Err("Esta carpeta no es un repositorio Git.".into());
            }
            let path = PathBuf::from(raw);
            Ok(fs::canonicalize(&path).unwrap_or(path))
        }
        Err(GitError::Missing) => {
            Err("Git no está instalado. Instálalo para ver los cambios del proyecto.".into())
        }
        Err(GitError::Command(message)) if is_not_repo(&message) => {
            Err("Esta carpeta no es un repositorio Git.".into())
        }
        Err(GitError::Command(message)) => Err(message),
    }
}

fn status_char(value: char) -> &'static str {
    match value {
        'M' => "M",
        'A' => "A",
        'D' => "D",
        'R' => "R",
        'C' => "C",
        'U' => "U",
        'T' => "T",
        _ => "?",
    }
}

fn add_xy(
    staged: &mut Vec<GitFile>,
    unstaged: &mut Vec<GitFile>,
    xy: &str,
    path: &str,
    old_path: Option<&str>,
) {
    let mut chars = xy.chars();
    let x = chars.next().unwrap_or('.');
    let y = chars.next().unwrap_or('.');
    if x != '.' && x != ' ' && x != '?' {
        staged.push(GitFile {
            path: path.to_string(),
            old_path: old_path.map(str::to_string),
            status: status_char(x).into(),
            staged: true,
        });
    }
    if y != '.' && y != ' ' && y != '?' {
        unstaged.push(GitFile {
            path: path.to_string(),
            old_path: old_path.map(str::to_string),
            status: status_char(y).into(),
            staged: false,
        });
    }
}

fn parse_status(raw: &[u8]) -> (Option<String>, u32, u32, Vec<GitFile>, Vec<GitFile>, Vec<GitFile>, bool) {
    let text = String::from_utf8_lossy(raw);
    let mut records = text.split('\0');
    let mut branch = None;
    let mut ahead = 0;
    let mut behind = 0;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();
    let mut truncated = false;

    while let Some(record) = records.next() {
        if record.is_empty() {
            continue;
        }
        if staged.len() + unstaged.len() + untracked.len() >= MAX_GIT_FILES {
            truncated = true;
            break;
        }
        if let Some(value) = record.strip_prefix("# branch.head ") {
            branch = Some(value.to_string());
        } else if let Some(value) = record.strip_prefix("# branch.ab ") {
            let mut parts = value.split_whitespace();
            ahead = parts
                .next()
                .and_then(|v| v.trim_start_matches('+').parse().ok())
                .unwrap_or(0);
            behind = parts
                .next()
                .and_then(|v| v.trim_start_matches('-').parse().ok())
                .unwrap_or(0);
        } else if record.starts_with('#') {
            continue;
        } else if let Some(path) = record.strip_prefix("? ") {
            untracked.push(GitFile {
                path: path.to_string(),
                old_path: None,
                status: "?".into(),
                staged: false,
            });
        } else if record.starts_with("! ") {
            continue;
        } else if record.starts_with("1 ") {
            let fields: Vec<&str> = record.splitn(9, ' ').collect();
            if fields.len() == 9 {
                add_xy(&mut staged, &mut unstaged, fields[1], fields[8], None);
            }
        } else if record.starts_with("2 ") {
            let fields: Vec<&str> = record.splitn(10, ' ').collect();
            let old = records.next();
            if fields.len() == 10 {
                add_xy(&mut staged, &mut unstaged, fields[1], fields[9], old);
            }
        } else if record.starts_with("u ") {
            let fields: Vec<&str> = record.splitn(11, ' ').collect();
            if fields.len() == 11 {
                unstaged.push(GitFile {
                    path: fields[10].to_string(),
                    old_path: None,
                    status: "U".into(),
                    staged: false,
                });
            }
        }
    }

    let sort = |list: &mut Vec<GitFile>| {
        list.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    };
    sort(&mut staged);
    sort(&mut unstaged);
    sort(&mut untracked);

    (branch, ahead, behind, staged, unstaged, untracked, truncated)
}

fn sanitize_remote(url: &str) -> String {
    let trimmed = url.trim();
    if let Some(scheme_end) = trimmed.find("://") {
        let rest = &trimmed[scheme_end + 3..];
        if let Some(at) = rest.find('@') {
            if !rest[..at].contains('/') {
                return format!("{}://{}", &trimmed[..scheme_end], &rest[at + 1..]);
            }
        }
    }
    trimmed.to_string()
}

fn git_remote(top: &Path) -> Option<String> {
    match git(top, &["remote", "get-url", "origin"]) {
        Ok(text) => {
            let remote = sanitize_remote(&text);
            if remote.is_empty() {
                None
            } else {
                Some(remote)
            }
        }
        Err(_) => None,
    }
}

pub fn git_status(state: &AppState, project_id: &str) -> GitStatus {
    let root = match project_root(state, project_id) {
        Ok(root) => root,
        Err(error) => {
            return GitStatus {
                available: true,
                repo: false,
                root: None,
                remote: None,
                branch: None,
                ahead: 0,
                behind: 0,
                staged: Vec::new(),
                unstaged: Vec::new(),
                untracked: Vec::new(),
                truncated: false,
                error: Some(error),
            };
        }
    };

    let top = match repo_root(&root) {
        Ok(top) => top,
        Err(error) => {
            let missing = error.starts_with("Git no está instalado");
            let not_repo = error.starts_with("Esta carpeta no es");
            return GitStatus {
                available: !missing,
                repo: !missing && !not_repo,
                root: None,
                remote: None,
                branch: None,
                ahead: 0,
                behind: 0,
                staged: Vec::new(),
                unstaged: Vec::new(),
                untracked: Vec::new(),
                truncated: false,
                error: if missing || not_repo { None } else { Some(error) },
            };
        }
    };

    let remote = git_remote(&top);
    match git(
        &top,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "--untracked-files=all",
            "-z",
        ],
    ) {
        Ok(text) => {
            let (branch, ahead, behind, mut staged, mut unstaged, mut untracked, truncated) =
                parse_status(text.as_bytes());
            if let Some(prefix) = project_prefix(&top, &root) {
                staged.retain(|file| inside_project(&file.path, &prefix));
                unstaged.retain(|file| inside_project(&file.path, &prefix));
                untracked.retain(|file| inside_project(&file.path, &prefix));
            }
            GitStatus {
                available: true,
                repo: true,
                root: Some(store::clean_path(&top)),
                remote,
                branch,
                ahead,
                behind,
                staged,
                unstaged,
                untracked,
                truncated,
                error: None,
            }
        }
        Err(GitError::Missing) => GitStatus {
            available: false,
            repo: false,
            root: None,
            remote: None,
            branch: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
            untracked: Vec::new(),
            truncated: false,
            error: Some("Git no está instalado.".into()),
        },
        Err(GitError::Command(message)) => GitStatus {
            available: true,
            repo: true,
            root: Some(store::clean_path(&top)),
            remote,
            branch: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
            untracked: Vec::new(),
            truncated: false,
            error: Some(message),
        },
    }
}

fn untracked_diff(top: &Path, path: &str) -> Result<(String, bool), String> {
    let full = resolve_in_root(top, path)?;
    let mut file = File::open(&full).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let size = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let mut buffer = Vec::new();
    file.by_ref()
        .take(MAX_PREVIEW_BYTES as u64)
        .read_to_end(&mut buffer)
        .map_err(|e| format!("No se pudo leer el archivo: {e}"))?;
    if buffer.iter().take(8000).any(|b| *b == 0) {
        return Ok((
            format!("diff --git a/{path} b/{path}\nArchivo binario sin seguimiento.\n"),
            false,
        ));
    }
    let text = String::from_utf8_lossy(&buffer);
    let mut lines: Vec<&str> = text.lines().collect();
    let truncated = size > buffer.len() as u64 || lines.len() > MAX_DIFF_LINES;
    lines.truncate(MAX_DIFF_LINES);
    let mut out = format!(
        "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
        lines.len().max(1)
    );
    if lines.is_empty() {
        out.push_str("+\n");
    } else {
        for line in lines {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
    }
    Ok((out, truncated))
}

pub fn git_diff(
    state: &AppState,
    project_id: &str,
    path: &str,
    staged: bool,
    untracked: bool,
) -> Result<GitDiff, String> {
    let root = project_root(state, project_id)?;
    let top = repo_root(&root)?;
    let rel = normalized_relative(path);
    if rel.is_empty() {
        return Err("Ruta no válida.".into());
    }
    if let Some(prefix) = project_prefix(&top, &root) {
        if !inside_project(&rel, &prefix) {
            return Err("La ruta está fuera del proyecto.".into());
        }
    }

    let (text, mut truncated) = if untracked {
        untracked_diff(&top, &rel)?
    } else {
        let mut args = vec![
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--unified=3",
        ];
        if staged {
            args.push("--cached");
        }
        args.push("--");
        args.push(&rel);
        match git(&top, &args) {
            Ok(text) => (text, false),
            Err(GitError::Missing) => {
                return Err("Git no está instalado. Instálalo para ver los cambios.".into())
            }
            Err(GitError::Command(message)) => return Err(message),
        }
    };

    let (text, cut) = truncate_text(
        text,
        MAX_DIFF_BYTES,
        "… (diff truncado por tamaño)",
    );
    truncated = truncated || cut;
    Ok(GitDiff {
        path: rel,
        staged,
        untracked,
        text,
        truncated,
    })
}

pub fn reveal(state: &AppState, project_id: &str, relative: &str) -> Result<(), String> {
    let root = project_root(state, project_id)?;
    let full = resolve_in_root(&root, relative)?;
    if !full.exists() {
        return Err("La ruta ya no existe.".into());
    }
    let clean = store::clean_path(&full);
    let arg = if full.is_file() {
        format!("/select,{clean}")
    } else {
        clean
    };
    let mut cmd = Command::new("explorer.exe");
    cmd.arg(arg);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| format!("No se pudo abrir el Explorador: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2_status() {
        let raw = b"# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -3\0\
1 .M N... 100644 100644 100644 aaa aaa src/app.js\0\
1 A. N... 000000 100644 100644 000 bbb nuevo archivo.txt\0\
2 R. N... 100644 100644 100644 aaa aaa R100 nuevo.txt\0viejo.txt\0\
u UU N... 100644 100644 100644 100644 aaa bbb ccc conflicto.txt\0\
? sin seguimiento.txt\0";
        let (branch, ahead, behind, staged, unstaged, untracked, truncated) = parse_status(raw);

        assert_eq!(branch.as_deref(), Some("main"));
        assert_eq!((ahead, behind), (2, 3));
        assert!(!truncated);
        assert_eq!(staged.len(), 2);
        assert_eq!(staged[0].path, "nuevo archivo.txt");
        assert_eq!(staged[0].status, "A");
        assert_eq!(staged[1].path, "nuevo.txt");
        assert_eq!(staged[1].old_path.as_deref(), Some("viejo.txt"));
        assert_eq!(staged[1].status, "R");
        assert_eq!(unstaged.len(), 2);
        assert!(unstaged.iter().any(|file| file.path == "src/app.js" && file.status == "M"));
        assert!(unstaged.iter().any(|file| file.path == "conflicto.txt" && file.status == "U"));
        assert_eq!(untracked.len(), 1);
        assert_eq!(untracked[0].path, "sin seguimiento.txt");
        assert_eq!(untracked[0].status, "?");
    }

    #[test]
    fn rejects_paths_outside_project() {
        assert!(sanitize_relative("../secreto.txt").is_err());
        #[cfg(windows)]
        assert!(sanitize_relative(r"C:\Windows\win.ini").is_err());
        assert_eq!(
            normalized_relative(r"src\main.rs"),
            "src/main.rs"
        );
    }

    #[test]
    fn scopes_repository_files_to_project_subfolder() {
        let top = Path::new("repo");
        let root = Path::new("repo/paquete");
        let prefix = project_prefix(top, root).expect("prefijo");
        assert_eq!(prefix, "paquete");
        assert!(inside_project("paquete/src/main.rs", &prefix));
        assert!(!inside_project("otro/archivo.rs", &prefix));
        assert!(!inside_project("paquete2/archivo.rs", &prefix));
        assert!(project_prefix(top, top).is_none());
    }

    #[test]
    fn rejects_git_internal_paths() {
        assert!(reject_git_internal(".git/config").is_err());
        assert!(reject_git_internal("src/.git/hooks/pre-commit").is_err());
        assert!(reject_git_internal("src/app.js").is_ok());
    }

    #[test]
    fn redacts_remote_credentials() {
        assert_eq!(
            sanitize_remote("https://token@github.com/usuario/repo.git"),
            "https://github.com/usuario/repo.git"
        );
        assert_eq!(
            sanitize_remote("git@github.com:usuario/repo.git"),
            "git@github.com:usuario/repo.git"
        );
    }
}
