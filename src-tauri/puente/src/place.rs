//! Dónde está el enlace. La app lo pone en su carpeta de datos; el ayudante, sin decirle nada, busca en la de siempre.

use std::path::{Path, PathBuf};

/// El de tauri.conf.json (una prueba los compara).
pub const IDENTIFIER: &str = "app.cuadra.desktop";
pub const KEY_ENV: &str = "CUADRA_CLAVE";
/// Dónde está el enlace si no es el de siempre: otra carpeta de datos u otra compilación.
pub const LINK_ENV: &str = "CUADRA_ENLACE";

/// La carpeta del puente dentro de la de datos: el socket, la clave de la terminal y, si hace falta, el ayudante.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("puente")
}

#[cfg(unix)]
pub fn link_in(data_dir: &Path, _identifier: &str) -> String {
    folder(data_dir)
        .join("cuadra.sock")
        .to_string_lossy()
        .into_owned()
}
/// Las tuberías de Windows no viven en una carpeta: una por usuario.
#[cfg(windows)]
pub fn link_in(_data_dir: &Path, identifier: &str) -> String {
    let user: String = std::env::var("USERNAME")
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    format!(r"\\.\pipe\{identifier}.{user}")
}

pub fn home() -> Option<PathBuf> {
    let name = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    absolute(std::env::var_os(name)?)
}
fn absolute(path: impl Into<PathBuf>) -> Option<PathBuf> {
    let path = path.into();
    path.is_absolute().then_some(path)
}

/// La de siempre, sin mirar variables: el programa que arranca el ayudante puede no tener las de la sesión.
pub fn standard_data_dir(home: &Path) -> PathBuf {
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else if cfg!(windows) {
        std::env::var_os("APPDATA")
            .and_then(absolute)
            .unwrap_or_else(|| home.join(r"AppData\Roaming"))
    } else {
        home.join(".local/share")
    };
    base.join(IDENTIFIER)
}

/// Las carpetas donde puede estar Cuadra, por orden.
pub fn data_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(all(unix, not(target_os = "macos")))]
    dirs.extend(
        std::env::var_os("XDG_DATA_HOME")
            .and_then(absolute)
            .map(|d| d.join(IDENTIFIER)),
    );
    dirs.extend(home().map(|h| standard_data_dir(&h)));
    dirs
}

/// La clave de la terminal. La escribe la app al conectarla, solo para este usuario.
pub fn terminal_key_file(data_dir: &Path) -> PathBuf {
    folder(data_dir).join("terminal.clave")
}
