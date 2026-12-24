//! Dejar el ayudante donde se pueda usar: una ruta que no cambie, para los programas, y el comando `cuadra` en la
//! terminal, con su clave y una nota corta para los agentes que la usan.

use crate::place;
use crate::programs::{quoted, write_like};
use serde::Serialize;
use std::io;
use std::path::{Path, PathBuf};

const NAME: &str = if cfg!(windows) {
    "cuadra.exe"
} else {
    "cuadra"
};
const SKILL: &str = include_str!("../SKILL.md");
/// La línea con la que una nota se reconoce como puesta por Cuadra. Lleva la huella del resto: cambiada a mano, ya es de
/// la persona.
const MARK: &str = "<!-- nota de Cuadra ";

/// FNV-1a: basta para saber si alguien cambió el texto, y aquí no hay nada que esconder.
fn print_of(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}
/// La nota, con la orden que de verdad quedó puesta.
fn note(command: &str) -> String {
    let body = SKILL
        .replace("\r\n", "\n")
        .replace("{cuadra}", &quoted(command));
    // Detrás de la cabecera, que tiene que ser lo primero del archivo.
    let at = body.find("\n---\n").map_or(0, |i| i + 5);
    let (head, rest) = body.split_at(at);
    format!("{head}{MARK}{:016x} -->\n{rest}", print_of(&body))
}
fn is_ours(text: &str) -> bool {
    let Some((head, marked)) = text.split_once(MARK) else {
        return false;
    };
    let Some((said, rest)) = marked.split_once(" -->\n") else {
        return false;
    };
    u64::from_str_radix(said, 16).is_ok_and(|h| h == print_of(&format!("{head}{rest}")))
}

enum Note {
    /// No hay nada: se puede poner.
    Free,
    /// La puso Cuadra y nadie la tocó: se pone al día y se quita.
    Ours(String),
    /// De la persona: ni se pisa ni se borra.
    Theirs,
}
fn note_at(file: &Path) -> Note {
    let linked = |p: &Path| {
        p.symlink_metadata()
            .is_ok_and(|m| m.file_type().is_symlink())
    };
    // A través de un enlace no se escribe ni se borra: lo de detrás lo puso otro.
    if linked(file) || file.parent().is_some_and(linked) {
        return Note::Theirs;
    }
    match std::fs::read_to_string(file) {
        Ok(text) if is_ours(&text) => Note::Ours(text),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Note::Free,
        _ => Note::Theirs,
    }
}
/// Al lado y cambiada de una vez: nunca queda media nota.
fn write_note(file: &Path, text: &str) -> io::Result<()> {
    std::fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    let fresh = file.with_extension(format!("{}.tmp", std::process::id()));
    write_like(&fresh, text, None)?;
    std::fs::rename(&fresh, file)
}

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
    /// Notas «cuadra» de la persona que ya están en su sitio: no se tocan.
    pub kept: Vec<PathBuf>,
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
        // En Windows no hay dónde enlazarlo: no está ocupado, se llama con su ruta.
        (None, None) => (CommandState::Missing, full),
        _ => (CommandState::Taken, full),
    }
}
/// Con qué se llama de verdad ahora mismo. El enlace puede estar puesto y su carpeta no: entonces, la ruta entera.
fn command_now(helper: &Path) -> String {
    if on_path().is_some_and(|p| same(&p, helper)) {
        "cuadra".into()
    } else {
        helper.to_string_lossy().into_owned()
    }
}

pub fn terminal(home: &Path, data_dir: &Path, skill: bool) -> io::Result<Terminal> {
    let helper = helper_path(data_dir)?;
    let (state, command) = state(home, &helper);
    let link = link_place(home).filter(|_| state == CommandState::Missing);
    let notes = if skill { skill_files(home) } else { Vec::new() };
    let (kept, notes): (Vec<_>, Vec<_>) = notes
        .into_iter()
        .partition(|file| matches!(note_at(file), Note::Theirs));
    let files = std::iter::once(place::terminal_key_file(data_dir))
        .chain(link)
        .chain(notes)
        .collect();
    Ok(Terminal {
        state,
        command,
        files,
        kept,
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
    let command = command_now(&helper);
    if skill {
        for file in skill_files(home) {
            if !matches!(note_at(&file), Note::Theirs) {
                write_note(&file, &note(&command))?;
            }
        }
    }
    let file = place::terminal_key_file(data_dir);
    std::fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    write_like(&file, &format!("{key}\n"), None)?;
    Ok(Terminal { command, ..plan })
}

/// Al arrancar con la terminal conectada, las notas de Cuadra dicen la orden de ahora: la app pudo cambiar de sitio.
pub fn refresh_notes(home: &Path, data_dir: &Path) -> io::Result<()> {
    if !place::terminal_key_file(data_dir).is_file() {
        return Ok(());
    }
    let fresh = note(&command_now(&helper_path(data_dir)?));
    for file in skill_files(home) {
        if matches!(note_at(&file), Note::Ours(old) if old != fresh) {
            write_note(&file, &fresh)?;
        }
    }
    Ok(())
}

/// Quita la clave, el enlace que puso Cuadra y sus notas. Lo que no es suyo se queda.
pub fn disconnect_terminal(home: &Path, data_dir: &Path) -> io::Result<()> {
    if let (Some(link), Ok(helper)) = (link_place(home), helper_path(data_dir)) {
        if link.is_symlink() && std::fs::read_link(&link).is_ok_and(|to| to == helper) {
            let _ = std::fs::remove_file(&link);
        }
    }
    for file in skill_files(home) {
        if matches!(note_at(&file), Note::Ours(_)) {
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

    /// `connect_terminal` busca el ayudante al lado del ejecutable: aquí, el de las pruebas. Con una carpeta de agente.
    fn with_agent(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let helper = std::env::current_exe().unwrap().with_file_name(NAME);
        if !helper.is_file() {
            std::fs::write(helper, "x").unwrap();
        }
        let home = place_for(name);
        std::fs::create_dir_all(home.join(".claude/skills")).unwrap();
        let note = home.join(".claude/skills/cuadra/SKILL.md");
        (home.clone(), home.join("datos"), note)
    }
    fn read(file: &Path) -> String {
        std::fs::read_to_string(file).unwrap()
    }

    #[test]
    fn a_note_of_yours_is_neither_replaced_nor_removed() {
        let (home, data, note) = with_agent("nota-propia");
        std::fs::create_dir_all(note.parent().unwrap()).unwrap();
        std::fs::write(&note, "mi nota").unwrap();
        connect_terminal(&home, &data, "cuadra_x", true).unwrap();
        assert_eq!(read(&note), "mi nota");
        disconnect_terminal(&home, &data).unwrap();
        assert_eq!(read(&note), "mi nota");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_linked_note_is_left_alone() {
        let (home, data, note) = with_agent("nota-enlazada");
        std::fs::create_dir_all(home.join("mio")).unwrap();
        std::fs::write(home.join("mio/SKILL.md"), "mío").unwrap();
        std::os::unix::fs::symlink(home.join("mio"), note.parent().unwrap()).unwrap();
        connect_terminal(&home, &data, "cuadra_x", true).unwrap();
        assert_eq!(read(&note), "mío");
        disconnect_terminal(&home, &data).unwrap();
        assert!(note.parent().unwrap().is_symlink() && note.is_file());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn the_note_says_the_command_that_was_left_and_goes_with_it() {
        let (home, data, note) = with_agent("nota-orden");
        let plan = connect_terminal(&home, &data, "cuadra_x", true).unwrap();
        let text = read(&note);
        assert!(text.contains(&format!("{} estado", plan.command)), "{text}");
        disconnect_terminal(&home, &data).unwrap();
        assert!(!note.exists());
        // Editada a mano, ya es de quien la escribió.
        connect_terminal(&home, &data, "cuadra_x", true).unwrap();
        std::fs::write(&note, format!("{}\nlo mío\n", read(&note))).unwrap();
        connect_terminal(&home, &data, "cuadra_x", true).unwrap();
        disconnect_terminal(&home, &data).unwrap();
        assert!(read(&note).ends_with("lo mío\n"));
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
