//! Los programas donde Cuadra sabe conectarse sola, y cómo se escribe en el archivo de cada uno: solo la entrada
//! `cuadra`, con copia del anterior y de una vez. La página dice qué programa; la ruta la pone siempre este módulo.

use crate::json_text;
use crate::place::{KEY_ENV, LINK_ENV};
use serde::Serialize;
use serde_json::{json, Value};
use std::io;
use std::path::{Path, PathBuf};
use toml_edit::{DocumentMut, Item, TableLike};

const ENTRY: &str = "cuadra";
/// Un archivo de configuración no pasa de aquí. Uno mayor no es lo que parece.
const MAX_CONFIG: u64 = 4 * 1024 * 1024;

/// Cómo se arranca el ayudante desde el programa.
#[derive(Clone, Debug)]
pub struct Launch {
    pub command: PathBuf,
    pub key: String,
    /// El enlace, cuando no está donde siempre.
    pub link: Option<String>,
}
impl Launch {
    fn env(&self) -> Vec<(&'static str, &str)> {
        std::iter::once((KEY_ENV, self.key.as_str()))
            .chain(self.link.as_deref().map(|l| (LINK_ENV, l)))
            .collect()
    }
    fn command(&self) -> String {
        self.command.to_string_lossy().into_owned()
    }
    fn json(&self) -> Value {
        let env: serde_json::Map<String, Value> = self
            .env()
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect();
        json!({ "command": self.command(), "args": ["mcp"], "env": env })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Program {
    Claude,
    Chatgpt,
    Antigravity,
    ClaudeCode,
    T3code,
}
#[derive(Clone, Copy, PartialEq)]
enum Format {
    Json,
    Toml,
}

/// `mcpServers` en los de JSON; `mcp_servers` en el de Codex.
const JSON_PATH: [&str; 2] = ["mcpServers", ENTRY];
const TOML_TABLE: &str = "mcp_servers";

impl Program {
    pub const ALL: [Self; 5] = [
        Self::Claude,
        Self::Chatgpt,
        Self::Antigravity,
        Self::ClaudeCode,
        Self::T3code,
    ];

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.id() == id)
    }
    pub fn id(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Chatgpt => "chatgpt",
            Self::Antigravity => "antigravity",
            Self::ClaudeCode => "claude_code",
            Self::T3code => "t3code",
        }
    }
    /// La carpeta que deja al instalarse: con ella se sabe que está.
    fn folder(self, home: &Path) -> PathBuf {
        match self {
            Self::Claude if cfg!(target_os = "macos") => {
                home.join("Library/Application Support/Claude")
            }
            Self::Claude if cfg!(windows) => std::env::var_os("APPDATA")
                .map_or_else(|| home.join(r"AppData\Roaming"), PathBuf::from)
                .join("Claude"),
            Self::Claude => home.join(".config/Claude"),
            Self::Chatgpt => home.join(".codex"),
            Self::Antigravity => home.join(".gemini/config"),
            Self::ClaudeCode => home.join(".claude"),
            Self::T3code => home.join(".t3"),
        }
    }
    /// Su archivo, si es de los que se pueden escribir. El de Claude Code y el de T3 Code los llevan ellos.
    fn file(self, home: &Path) -> Option<(PathBuf, Format)> {
        let (name, format) = match self {
            Self::Claude => ("claude_desktop_config.json", Format::Json),
            Self::Chatgpt => ("config.toml", Format::Toml),
            Self::Antigravity => ("mcp_config.json", Format::Json),
            Self::ClaudeCode | Self::T3code => return None,
        };
        Some((self.folder(home).join(name), format))
    }
}

/// Lo que hay en el archivo donde iría la entrada.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Free,
    /// Una que puso Cuadra: se reconoce por su clave.
    Ours,
    /// Otra con el mismo nombre. No se pisa.
    Taken,
    Unreadable,
}

#[derive(Debug, Serialize)]
pub struct Found {
    pub id: &'static str,
    pub installed: bool,
    /// Dónde se escribe. Sin él, se copia.
    pub file: Option<PathBuf>,
    pub state: State,
    /// Las líneas exactas: las que se escribirán, o las que hay que copiar.
    pub lines: String,
}

pub fn find(home: &Path, launch: &Launch) -> Vec<Found> {
    let one = |p: Program| {
        let file = p.file(home);
        let state = file
            .as_ref()
            .map_or(State::Free, |(path, format)| match read(path) {
                Ok(text) => state_of(&text.unwrap_or_default(), *format),
                Err(_) => State::Unreadable,
            });
        Found {
            id: p.id(),
            installed: p.folder(home).is_dir(),
            file: file.map(|(path, _)| path),
            state,
            lines: lines(p, launch),
        }
    };
    Program::ALL.map(one).into()
}

/// Lo mismo que se escribe, para enseñarlo o copiarlo.
pub fn lines(program: Program, launch: &Launch) -> String {
    match program {
        Program::Claude | Program::Antigravity => json_text::whole(JSON_PATH, &launch.json()),
        Program::Chatgpt => toml_set("", Some(launch)).unwrap_or_default(),
        // Sin `--scope user` solo valdría en la carpeta donde se pegó.
        Program::ClaudeCode => {
            let env: String = launch
                .env()
                .iter()
                .map(|(k, v)| format!(" --env {}", quoted(&format!("{k}={v}"))))
                .collect();
            format!(
                "claude mcp add{env} --scope user --transport stdio {ENTRY} -- {} mcp\n",
                quoted(&launch.command())
            )
        }
        Program::T3code => json_text::whole(JSON_PATH, &launch.json()),
    }
}

/// Para pegar en una terminal, aunque la ruta lleve espacios.
pub(crate) fn quoted(text: &str) -> String {
    let plain = |c: char| c.is_alphanumeric() || "/\\:._-=+@%".contains(c);
    if !text.is_empty() && text.chars().all(plain) {
        text.into()
    } else if cfg!(windows) {
        format!("\"{text}\"")
    } else {
        format!("'{}'", text.replace('\'', r"'\''"))
    }
}

/// Por qué no se escribió. El archivo quedó como estaba.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Unreadable,
    Taken,
    /// El archivo o su carpeta no se dejan escribir.
    ReadOnly,
    /// Otro lo cambió mientras se escribía.
    Changed,
    /// Este programa no tiene un archivo donde escribir.
    ByHand,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Written {
    pub file: PathBuf,
    /// El archivo de antes. No hay si no existía.
    pub backup: Option<PathBuf>,
}

pub fn connect(home: &Path, program: Program, launch: &Launch) -> Result<Written, Refusal> {
    change(home, program, Some(launch))
}
/// Quita la entrada si la puso Cuadra; si no la hay, no toca nada.
pub fn disconnect(home: &Path, program: Program) -> Result<Written, Refusal> {
    change(home, program, None)
}

fn change(home: &Path, program: Program, launch: Option<&Launch>) -> Result<Written, Refusal> {
    let (path, format) = program.file(home).ok_or(Refusal::ByHand)?;
    // Puede ser un enlace a otra carpeta (quien guarda su configuración en git): se escribe en el de verdad.
    let file = std::fs::canonicalize(&path).unwrap_or(path);
    let before = read(&file).map_err(|_| Refusal::Unreadable)?;
    let text = before.as_deref().unwrap_or_default();
    match (state_of(text, format), launch) {
        (State::Unreadable, _) => return Err(Refusal::Unreadable),
        (State::Taken, _) => return Err(Refusal::Taken),
        (State::Free, None) => return Ok(Written { file, backup: None }),
        _ => {}
    }
    let after = match format {
        Format::Json => json_text::set(text, JSON_PATH, launch.map(Launch::json).as_ref()),
        Format::Toml => toml_set(text, launch),
    }
    .ok_or(Refusal::Unreadable)?;
    let backup = replace(&file, before.as_deref(), &after)?;
    Ok(Written { file, backup })
}

/// `None`: no existe. Lo que no es texto corriente, o es enorme, es un error.
fn read(path: &Path) -> io::Result<Option<String>> {
    match std::fs::metadata(path) {
        Ok(about) if !about.is_file() || about.len() > MAX_CONFIG => {
            Err(io::ErrorKind::InvalidData.into())
        }
        Ok(_) => std::fs::read_to_string(path).map(Some),
        // Un enlace a algo que no está no es «no existe»: escribir encima se llevaría el enlace.
        Err(error) if error.kind() == io::ErrorKind::NotFound && !path.is_symlink() => Ok(None),
        Err(error) => Err(error),
    }
}

/// El nombre entero más una terminación: `config.toml` → `config.toml.antes-de-cuadra`.
fn beside(file: &Path, ending: &str) -> PathBuf {
    let mut name = file.file_name().unwrap_or_default().to_os_string();
    name.push(ending);
    file.with_file_name(name)
}

/// Guarda el de antes, escribe el nuevo al lado y lo cambia de una vez. Si algo falla, el de antes sigue en su sitio.
fn replace(file: &Path, before: Option<&str>, after: &str) -> Result<Option<PathBuf>, Refusal> {
    let denied = |_| Refusal::ReadOnly;
    if before.is_some() {
        // Renombrar encima se saltaría un «solo lectura» puesto a propósito.
        std::fs::OpenOptions::new()
            .append(true)
            .open(file)
            .map_err(denied)?;
    }
    let fresh = beside(file, &format!(".{}.tmp", std::process::id()));
    let done = (|| {
        write_like(&fresh, after, before.is_some().then_some(file)).map_err(denied)?;
        let backup = match before {
            Some(text) => {
                let copy = beside(file, ".antes-de-cuadra");
                let copying = beside(file, ".antes-de-cuadra.tmp");
                write_like(&copying, text, Some(file))
                    .and_then(|()| std::fs::rename(&copying, &copy))
                    .map_err(denied)?;
                Some(copy)
            }
            None => None,
        };
        if read(file).ok().flatten().as_deref() != before {
            return Err(Refusal::Changed);
        }
        std::fs::rename(&fresh, file).map_err(denied)?;
        Ok(backup)
    })();
    if done.is_err() {
        let _ = std::fs::remove_file(&fresh);
        let _ = std::fs::remove_file(beside(file, ".antes-de-cuadra.tmp"));
    }
    done
}

/// Con los permisos de `like`; uno nuevo, solo para este usuario: lleva una clave dentro.
pub(crate) fn write_like(path: &Path, text: &str, like: Option<&Path>) -> io::Result<()> {
    use io::Write;
    let _ = std::fs::remove_file(path);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(text.as_bytes())?;
    if let Some(like) = like {
        file.set_permissions(std::fs::metadata(like)?.permissions())?;
    }
    file.sync_all()
}

fn state_of(text: &str, format: Format) -> State {
    let entry = match format {
        Format::Json => {
            json_text::get(text, JSON_PATH).map(|e| e.map(|e| e["env"][KEY_ENV].is_string()))
        }
        Format::Toml => toml_entry(text),
    };
    match entry {
        Err(()) => State::Unreadable,
        Ok(None) => State::Free,
        Ok(Some(true)) => State::Ours,
        Ok(Some(false)) => State::Taken,
    }
}

/// ¿Está, y es de las nuestras?
fn toml_entry(text: &str) -> Result<Option<bool>, ()> {
    let doc: DocumentMut = text
        .trim_start_matches('\u{feff}')
        .parse()
        .map_err(|_| ())?;
    match doc.get(TOML_TABLE) {
        None => Ok(None),
        Some(servers) => {
            let servers = servers.as_table_like().ok_or(())?;
            Ok(servers.get(ENTRY).map(|e| {
                e.get("env")
                    .and_then(|env| env.get(KEY_ENV))
                    .is_some_and(|k| k.is_str())
            }))
        }
    }
}

/// `toml_edit` conserva comentarios y orden. Al final se lee otra vez: solo pudo cambiar esa entrada.
fn toml_set(text: &str, launch: Option<&Launch>) -> Option<String> {
    let bom = if text.starts_with('\u{feff}') {
        "\u{feff}"
    } else {
        ""
    };
    let mut doc: DocumentMut = text[bom.len()..].parse().ok()?;
    let others = |doc: &DocumentMut| -> Option<String> {
        let mut doc = doc.clone();
        if let Some(servers) = doc.get_mut(TOML_TABLE).and_then(Item::as_table_like_mut) {
            servers.remove(ENTRY);
            if servers.is_empty() {
                doc.remove(TOML_TABLE);
            }
        }
        Some(values(doc.as_table()))
    };
    let before = others(&doc)?;
    match launch {
        Some(launch) => {
            let mut entry = toml_edit::Table::new();
            entry["command"] = toml_edit::value(launch.command());
            entry["args"] = toml_edit::value(toml_edit::Array::from_iter(["mcp"]));
            entry["env"] = toml_edit::value(toml_edit::InlineTable::from_iter(launch.env()));
            let servers = doc.entry(TOML_TABLE).or_insert_with(|| {
                let mut table = toml_edit::Table::new();
                table.set_implicit(true);
                Item::Table(table)
            });
            let entry = if servers.is_inline_table() {
                Item::Value(entry.into_inline_table().into())
            } else {
                Item::Table(entry)
            };
            servers.as_table_like_mut()?.insert(ENTRY, entry);
        }
        None => {
            doc.get_mut(TOML_TABLE)?.as_table_like_mut()?.remove(ENTRY);
        }
    }
    let after = doc.to_string();
    let read: DocumentMut = after.parse().ok()?;
    (others(&read)? == before && toml_entry(&after) == Ok(launch.map(|_| true))).then(|| {
        // `toml_edit` escribe con \n: un archivo con los finales de Windows vuelve a salir con ellos.
        if text.contains("\r\n") {
            format!("{bom}{}", after.replace("\r\n", "\n").replace('\n', "\r\n"))
        } else {
            format!("{bom}{after}")
        }
    })
}

/// Los datos sin su forma, para comparar.
fn values(table: &dyn TableLike) -> String {
    let mut lines: Vec<String> = table
        .iter()
        .map(|(key, item)| {
            let said = match item {
                Item::ArrayOfTables(list) => {
                    list.iter().map(|t| values(t)).collect::<Vec<_>>().join(";")
                }
                _ => match item.as_table_like() {
                    Some(inner) => format!("{{{}}}", values(inner)),
                    None => item
                        .as_value()
                        .map(|v| v.clone().decorated("", "").to_string())
                        .unwrap_or_default(),
                },
            };
            format!("{key:?}={said}")
        })
        .collect();
    lines.sort();
    lines.join("\n")
}
