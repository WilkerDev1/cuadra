//! Dejar el ayudante donde se pueda usar: una ruta que no cambie, para los programas, y el comando `cuadra` en la
//! terminal, con su clave y una nota corta para los agentes que la usan.

use crate::place;
use crate::programs::write_like;
use serde::Serialize;
use std::io;
use std::path::{Path, PathBuf};

const NAME: &str = if cfg!(windows) {
    "cuadra.exe"
} else {
    "cuadra"
};
const SKILL: &str = include_str!("../SKILL.md");

/// El que viaja al lado de la app.
fn bundled() -> io::Result<PathBuf> {
    let app = std::env::current_exe()?;
    let helper = app.with_file_name(NAME);
    if helper.is_file() {
        Ok(helper)
    } else {
        Err(io::ErrorKind::NotFound.into())
    }
}

/// En AppImage la ruta cambia en cada arranque, y en Windows un programa que lo tenga abierto impediría actualizar la
/// app: ahí se usa una copia en la carpeta de datos.
fn needs_copy() -> bool {
    cfg!(windows) || std::env::var_os("APPIMAGE").is_some()
}
fn copy_in(data_dir: &Path) -> PathBuf {
    place::folder(data_dir).join("bin").join(NAME)
}

/// La ruta que se escribe en los programas, sin tocar nada todavía.
pub fn helper_path(data_dir: &Path) -> io::Result<PathBuf> {
    bundled().map(|helper| {
        if needs_copy() {
            copy_in(data_dir)
        } else {
            helper
        }
    })
}
/// Pone la copia si hace falta, o la pone al día. Se llama al conectar y en cada arranque con algo conectado.
pub fn ready(data_dir: &Path) -> io::Result<PathBuf> {
    let helper = bundled()?;
    if !needs_copy() {
        return Ok(helper);
    }
    let copy = copy_in(data_dir);
    renew(&helper, &copy)?;
    Ok(copy)
}

fn renew(from: &Path, to: &Path) -> io::Result<()> {
    let new = std::fs::read(from)?;
    if std::fs::read(to).is_ok_and(|old| old == new) {
        return Ok(());
    }
    std::fs::create_dir_all(to.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    let fresh = to.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&fresh, new)?;
    std::fs::set_permissions(&fresh, std::fs::metadata(from)?.permissions())?;
    // Windows no deja pisar uno que está corriendo, pero sí apartarlo.
    let aside = to.with_extension("anterior");
    let _ = std::fs::remove_file(&aside);
    let done = std::fs::rename(&fresh, to)
        .or_else(|_| std::fs::rename(to, &aside).and_then(|()| std::fs::rename(&fresh, to)));
    if done.is_err() {
        let _ = std::fs::remove_file(&fresh);
    }
    done
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandState {
    /// `cuadra` ya funciona en una terminal.
    Ready,
    /// Se pondrá al conectar.
    Missing,
    /// Ya hay otro `cuadra` que no es este.
    Taken,
}

#[derive(Debug, Serialize)]
pub struct Terminal {
    pub state: CommandState,
    /// Con qué se llama: `cuadra`, o la ruta entera si no está en el PATH.
    pub command: String,
    /// Lo que se escribirá al conectarla.
    pub files: Vec<PathBuf>,
}

/// El primero que encontraría la terminal.
fn on_path() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(NAME))
        .find(|p| p.is_file())
}
fn same(a: &Path, b: &Path) -> bool {
    matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}
/// Donde un usuario pone sus comandos sin permisos de administrador. En Windows no hay un sitio así.
fn link_place(home: &Path) -> Option<PathBuf> {
    (!cfg!(windows)).then(|| home.join(".local/bin").join(NAME))
}

/// Las carpetas donde los agentes con terminal buscan sus notas, si usan alguna.
fn skill_files(home: &Path) -> Vec<PathBuf> {
    let shared = [".agents", ".codex", ".gemini"]
        .iter()
        .any(|d| home.join(d).is_dir())
        .then(|| home.join(".agents"));
    let claude = Some(home.join(".claude")).filter(|d| d.is_dir());
    shared
        .into_iter()
        .chain(claude)
        .map(|d| d.join("skills/cuadra/SKILL.md"))
        .collect()
}

fn state(home: &Path, helper: &Path) -> (CommandState, String) {
    let full = helper.to_string_lossy().into_owned();
    match (on_path(), link_place(home)) {
        (Some(found), _) if same(&found, helper) => (CommandState::Ready, "cuadra".into()),
        (Some(_), _) => (CommandState::Taken, full),
        (None, Some(link)) if link.symlink_metadata().is_err() || same(&link, helper) => {
            (CommandState::Missing, "cuadra".into())
        }
        _ => (CommandState::Taken, full),
    }
}

pub fn terminal(home: &Path, data_dir: &Path, skill: bool) -> io::Result<Terminal> {
    let helper = helper_path(data_dir)?;
    let (state, command) = state(home, &helper);
    let link = link_place(home).filter(|_| state == CommandState::Missing);
    let files = std::iter::once(place::terminal_key_file(data_dir))
        .chain(link)
        .chain(skill.then(|| skill_files(home)).into_iter().flatten())
        .collect();
    Ok(Terminal {
        state,
        command,
        files,
    })
}

pub fn connect_terminal(
    home: &Path,
    data_dir: &Path,
    key: &str,
    skill: bool,
) -> io::Result<Terminal> {
    let helper = ready(data_dir)?;
    let plan = terminal(home, data_dir, skill)?;
    if plan.state == CommandState::Missing {
        if let Some(link) = link_place(home) {
            std::fs::create_dir_all(link.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
            if link.symlink_metadata().is_err() {
                #[cfg(unix)]
                std::os::unix::fs::symlink(&helper, &link)?;
            }
        }
    }
    if skill {
        for file in skill_files(home) {
            std::fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
            std::fs::write(file, SKILL)?;
        }
    }
    let file = place::terminal_key_file(data_dir);
    std::fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    write_like(&file, &format!("{key}\n"), None)?;
    // El enlace puede estar puesto y su carpeta no: entonces se dice la ruta entera.
    let command = if on_path().is_some_and(|p| same(&p, &helper)) {
        "cuadra".into()
    } else {
        helper.to_string_lossy().into_owned()
    };
    Ok(Terminal { command, ..plan })
}

/// Quita la clave, el enlace que puso Cuadra y sus notas. Lo que no es suyo se queda.
pub fn disconnect_terminal(home: &Path, data_dir: &Path) -> io::Result<()> {
    if let (Some(link), Ok(helper)) = (link_place(home), helper_path(data_dir)) {
        if link.is_symlink() && std::fs::read_link(&link).is_ok_and(|to| to == helper) {
            let _ = std::fs::remove_file(&link);
        }
    }
    for file in skill_files(home) {
        if std::fs::read_to_string(&file).is_ok_and(|text| text == SKILL) {
            let _ = std::fs::remove_file(&file);
            let _ = file.parent().map(std::fs::remove_dir);
        }
    }
    match std::fs::remove_file(place::terminal_key_file(data_dir)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn place_for(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("cuadra-instalar-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_copy_is_renewed_only_when_it_changed() {
        let dir = place_for("copia");
        let (from, to) = (dir.join("nuevo"), dir.join("bin/cuadra"));
        std::fs::write(&from, "uno").unwrap();
        std::fs::set_permissions(&from, std::fs::Permissions::from_mode(0o755)).unwrap();
        renew(&from, &to).unwrap();
        let first = std::fs::metadata(&to).unwrap();
        assert_eq!(first.permissions().mode() & 0o777, 0o755);
        renew(&from, &to).unwrap();
        assert_eq!(
            std::fs::metadata(&to).unwrap().modified().unwrap(),
            first.modified().unwrap()
        );
        std::fs::write(&from, "dos").unwrap();
        renew(&from, &to).unwrap();
        assert_eq!(std::fs::read_to_string(&to).unwrap(), "dos");
        assert_eq!(
            std::fs::read_dir(dir.join("bin")).unwrap().count(),
            1,
            "no quedan temporales"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn someone_elses_command_is_not_replaced() {
        let home = place_for("ajeno");
        let helper = home.join("app/cuadra");
        std::fs::create_dir_all(home.join("app")).unwrap();
        std::fs::create_dir_all(home.join(".local/bin")).unwrap();
        std::fs::write(&helper, "x").unwrap();
        // Sin nada puesto, se pondrá; con otro en su sitio, se dice la ruta entera.
        let link = link_place(&home).unwrap();
        if on_path().is_none() {
            assert_eq!(state(&home, &helper).0, CommandState::Missing);
        }
        std::fs::write(&link, "otro").unwrap();
        assert_eq!(
            state(&home, &helper),
            (CommandState::Taken, helper.to_string_lossy().into_owned())
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn the_skill_names_no_tool() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/core/agent/catalogo.json")).unwrap();
        for tool in catalog["tools"].as_array().unwrap() {
            assert!(
                !SKILL.contains(tool["name"].as_str().unwrap()),
                "los nombres salen del catálogo"
            );
        }
    }
}
