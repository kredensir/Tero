use crate::models::GithubStatus;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const TOKEN_FILE: &str = "github-token.bin";
const ACCOUNT_FILE: &str = "github-account.json";

#[derive(Debug, Deserialize)]
struct ApiUser {
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

fn token_path(data_dir: &Path) -> PathBuf {
    data_dir.join(TOKEN_FILE)
}

fn account_path(data_dir: &Path) -> PathBuf {
    data_dir.join(ACCOUNT_FILE)
}

pub fn load_saved_status(data_dir: &Path) -> GithubStatus {
    if !token_path(data_dir).is_file() {
        return GithubStatus::default();
    }
    let Ok(text) = fs::read_to_string(account_path(data_dir)) else {
        return GithubStatus::default();
    };
    let text = text.trim_start_matches('\u{feff}');
    let mut status: GithubStatus = serde_json::from_str(text).unwrap_or_default();
    status.connected = status.login.is_some();
    status
}

pub fn save(data_dir: &Path, status: &GithubStatus, token: &str) -> Result<(), String> {
    let encrypted = protect(token.as_bytes())?;
    fs::write(token_path(data_dir), encrypted)
        .map_err(|e| format!("No se pudo guardar el token de GitHub: {e}"))?;
    let text = serde_json::to_string_pretty(status)
        .map_err(|e| format!("No se pudo guardar la cuenta de GitHub: {e}"))?;
    fs::write(account_path(data_dir), text)
        .map_err(|e| format!("No se pudo guardar la cuenta de GitHub: {e}"))?;
    Ok(())
}

pub fn clear(data_dir: &Path) {
    let _ = fs::remove_file(token_path(data_dir));
    let _ = fs::remove_file(account_path(data_dir));
}

pub fn load_token(data_dir: &Path) -> Result<String, String> {
    let bytes = fs::read(token_path(data_dir))
        .map_err(|_| "No hay una cuenta de GitHub conectada.".to_string())?;
    let raw = unprotect(&bytes)?;
    String::from_utf8(raw).map_err(|_| "El token guardado de GitHub no es válido.".to_string())
}

pub fn validate_token(token: &str) -> Result<GithubStatus, String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Escribe un token de acceso personal de GitHub.".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(12)))
        .timeout_recv_response(Some(Duration::from_secs(20)))
        .timeout_per_read(Some(Duration::from_secs(15)))
        .build()
        .into();
    let response = agent
        .get("https://api.github.com/user")
        .header("Accept", "application/vnd.github+json")
        .header("Authorization", &format!("Bearer {token}"))
        .header("User-Agent", "Tero")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .call();
    let mut response = match response {
        Ok(response) => response,
        Err(ureq::Error::StatusCode(401)) => {
            return Err("El token no es válido o fue revocado.".into())
        }
        Err(ureq::Error::StatusCode(403)) => {
            return Err("GitHub rechazó el token. Revisa sus permisos.".into())
        }
        Err(ureq::Error::StatusCode(code)) => {
            return Err(format!("GitHub respondió con un error ({code})."))
        }
        Err(error) => {
            return Err(format!(
                "No se pudo conectar con GitHub. Revisa tu conexión: {error}"
            ))
        }
    };
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("No se pudo leer la respuesta de GitHub: {e}"))?;
    let user: ApiUser =
        serde_json::from_str(&text).map_err(|_| "GitHub devolvió una respuesta inesperada.".to_string())?;
    Ok(GithubStatus {
        connected: true,
        login: Some(user.login),
        name: user.name,
        avatar_url: user.avatar_url,
    })
}

#[cfg(windows)]
fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};

    let entropy = b"Tero.GitHub.v1";
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            &entropy_blob,
            std::ptr::null(),
            std::ptr::null(),
            1,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "No se pudo cifrar el token de GitHub: {}",
            std::io::Error::last_os_error()
        ));
    }
    let bytes = unsafe {
        std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec()
    };
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(bytes)
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};

    let entropy = b"Tero.GitHub.v1";
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            &entropy_blob,
            std::ptr::null(),
            std::ptr::null(),
            1,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "No se pudo descifrar el token de GitHub: {}",
            std::io::Error::last_os_error()
        ));
    }
    let bytes = unsafe {
        std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec()
    };
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(bytes)
}

#[cfg(not(windows))]
fn protect(_data: &[u8]) -> Result<Vec<u8>, String> {
    Err("El almacenamiento seguro de GitHub solo está disponible en Windows.".into())
}

#[cfg(not(windows))]
fn unprotect(_data: &[u8]) -> Result<Vec<u8>, String> {
    Err("El almacenamiento seguro de GitHub solo está disponible en Windows.".into())
}

#[cfg(all(test, windows))]
mod tests {
    use super::{protect, unprotect};

    #[test]
    fn protects_and_unprotects_token() {
        let raw = b"github_pat_tero_test";
        let encrypted = protect(raw).expect("cifrar");
        assert_ne!(encrypted.as_slice(), raw.as_slice());
        let decrypted = unprotect(&encrypted).expect("descifrar");
        assert_eq!(decrypted.as_slice(), raw.as_slice());
    }
}
