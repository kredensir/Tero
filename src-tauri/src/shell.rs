use std::path::Path;

#[cfg(windows)]
fn shell_execute(verb: &str, target: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb: Vec<u16> = verb.encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err(format!(
            "Windows no pudo abrir el archivo con una aplicación asociada (código {}).",
            result as isize
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
fn shell_execute(_verb: &str, _target: &str) -> Result<(), String> {
    Err("Abrir archivos externos solo está disponible en Windows.".into())
}

fn native_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
    }
}

pub fn open_path(path: &Path) -> Result<(), String> {
    shell_execute("open", &native_path(path))
}

#[cfg(windows)]
pub fn open_with_dialog(path: &Path) -> Result<(), String> {
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::{
        SHOpenWithDialog, OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OPENASINFO,
    };

    // Windows rechaza rutas verbatim (\\?\) en el diálogo "Abrir con".
    let target: Vec<u16> = native_path(path)
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    // El diálogo se muestra en un hilo STA propio, igual que el shell de Windows.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let com = unsafe {
            CoInitializeEx(
                std::ptr::null(),
                (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
            )
        };
        let info = OPENASINFO {
            pcszFile: target.as_ptr(),
            pcszClass: std::ptr::null(),
            oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_EXEC,
        };
        let result = unsafe { SHOpenWithDialog(std::ptr::null_mut(), &info) };
        if com >= 0 {
            unsafe { CoUninitialize() };
        }
        let _ = tx.send((com, result));
    });
    let (_, result) = rx
        .recv()
        .map_err(|_| "No se pudo abrir el diálogo de aplicaciones.".to_string())?;
    if result < 0 {
        // HRESULT_FROM_WIN32(ERROR_CANCELLED): el usuario cerró el diálogo.
        if result == 0x8007_04C7u32 as i32 {
            return Ok(());
        }
        return Err(format!(
            "Windows no pudo mostrar el diálogo para abrir con otra aplicación (0x{:08X}).",
            result as u32
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn open_with_dialog(_path: &Path) -> Result<(), String> {
    Err("Abrir archivos externos solo está disponible en Windows.".into())
}

pub fn open_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Solo se pueden abrir enlaces web.".into());
    }
    shell_execute("open", url)
}

#[cfg(test)]
mod tests {
    use super::native_path;
    use std::path::Path;

    #[test]
    fn removes_verbatim_prefix_for_shell_paths() {
        assert_eq!(
            native_path(Path::new(r"\\?\C:\Tero\archivo.txt")),
            r"C:\Tero\archivo.txt"
        );
    }

    #[test]
    fn converts_verbatim_unc_paths() {
        assert_eq!(
            native_path(Path::new(r"\\?\UNC\servidor\recurso\archivo.txt")),
            r"\\servidor\recurso\archivo.txt"
        );
    }
}
