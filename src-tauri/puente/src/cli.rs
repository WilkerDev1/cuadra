//! La cara para la terminal: los mismos pedidos y las mismas respuestas, en palabras o en JSON, y un código al terminar.

use crate::catalog::{self, Offer};
use crate::client;
use crate::place;
use crate::proto::{
    refusal, Answer, Ask, Face, Mode, Request, CHANGED, DENIED, DONE, FAILED, MAX_REQUEST, MISSING,
    MISSPELT, PROPOSED, VERSION,
};
use serde_json::{json, Value};
use std::io::{IsTerminal, Read, Write};

const HELP: &str = "\
Cuadra, desde la terminal. Trabaja con el libro que tienes abierto en la app.

  cuadra estado                 si está abierta y qué libros ve esta conexión
  cuadra ver                    qué se puede consultar
  cuadra ver <herramienta>      consultar, con --datos '<json>'
  cuadra ensayar <herramienta>  ver qué quedaría, sin guardar nada
  cuadra hacer <herramienta>    anotar o cambiar
  cuadra abrir <pantalla>       llevar la app a una pantalla
  cuadra ayuda [<comando>]      esto, o cómo se usa un comando o herramienta
  cuadra mcp                    el servidor MCP, para un programa de IA

  --json    la respuesta tal cual, en JSON

Al terminar: 0 hecho · 1 fallo · 2 mal escrito · 3 Cuadra cerrada
             4 bloqueada o prestada · 5 sin permiso
             6 en propuesta, NO anotado · 7 no existe
             8 cambió desde el ensayo";

/// La ayuda de cada comando. La de una herramienta sale de su esquema (`about`).
const COMMANDS: &[(&str, &str)] = &[
    (
        "estado",
        "cuadra estado [--json]

Si Cuadra está abierta, qué permiso tiene esta conexión y qué libros ve.",
    ),
    (
        "ver",
        "cuadra ver
cuadra ver <herramienta> [--datos '<json>'] [--json]

Sin herramienta, la lista de lo que se puede consultar; con ella, la respuesta.
Los datos van en --datos, como un objeto JSON. Con --datos - se leen de la
entrada estándar. cuadra ayuda <herramienta> dice cuáles admite.",
    ),
    (
        "ensayar",
        "cuadra ensayar
cuadra ensayar <herramienta> --datos '<json>' [--json]

Dice qué quedaría: los cambios, los saldos de antes y después, y si entraría
solo o quedaría en propuesta. No guarda nada. La respuesta trae un visto: con
él, cuadra hacer solo guarda si sigue saliendo lo mismo. Sin herramienta, la
lista de lo que anota o cambia.",
    ),
    (
        "hacer",
        "cuadra hacer
cuadra hacer <herramienta> --datos '<json>' [--visto <visto>] [--json]

Anota o cambia. Según el permiso de esta conexión entra solo o queda en
propuesta, que NO está anotada (termina con 6): la persona la acepta en Cuadra.
La misma llamada en diez minutos no se repite. Con --visto, si algo cambió desde
el ensayo no se guarda nada (termina con 8). No hay forma de aceptar ni de
deshacer desde aquí.",
    ),
    (
        "abrir",
        "cuadra abrir <pantalla> [--espacio <libro>] [--json]

Lleva la app a una pantalla, por su nombre: movimientos, cuentas, ajustes…
Si la conexión ve varios libros, di en cuál con --espacio.",
    ),
    (
        "mcp",
        "cuadra mcp

El servidor MCP, por la entrada y la salida estándar. No se escribe a mano: se
pone en la configuración del programa de IA, con su clave en CUADRA_CLAVE.",
    ),
    (
        "ayuda",
        "cuadra ayuda [<comando o herramienta>]

Sin nada, los comandos. Con un comando, cómo se usa; con una herramienta, los
datos que admite.",
    ),
];
const WHERE_DATA: &str = "Los datos van en --datos '{…}'.";

#[derive(Debug, PartialEq)]
enum Command {
    Help(Option<String>),
    Version,
    Status,
    List,
    See {
        tool: String,
        data: String,
    },
    /// Lo que anota o cambia: la lista.
    Writes,
    Write {
        mode: Mode,
        tool: String,
        data: String,
        seen: Option<String>,
    },
    Open {
        screen: String,
        space: Option<String>,
    },
}

#[derive(Debug, PartialEq)]
struct Line {
    command: Command,
    json: bool,
}

/// Lo que se escribió, entendido; o el código y por qué no.
fn parse(args: &[String]) -> Result<Line, (u8, String)> {
    let misspelt = |why: String| (MISSPELT, why);
    let (mut words, mut json, mut help, mut data, mut space, mut seen) =
        (Vec::new(), false, false, None, None, None);
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let (name, glued) = match arg.split_once('=') {
            Some((name, value)) if name.starts_with("--") => (name, Some(value.to_string())),
            _ => (arg.as_str(), None),
        };
        match name {
            "--json" => json = true,
            "--ayuda" | "--help" | "-h" => help = true,
            "--version" | "-V" => {
                return Ok(Line {
                    command: Command::Version,
                    json,
                })
            }
            "--datos" | "--espacio" | "--visto" => {
                let value = glued
                    .or_else(|| rest.next().cloned())
                    .ok_or_else(|| misspelt(format!("Falta lo que va detrás de {name}.")))?;
                *(match name {
                    "--datos" => &mut data,
                    "--espacio" => &mut space,
                    _ => &mut seen,
                }) = Some(value);
            }
            _ if name.starts_with("--") => {
                return Err(misspelt(format!(
                    "No existe la opción «{name}». {WHERE_DATA}"
                )))
            }
            _ => words.push(arg.clone()),
        }
    }
    let mut words = words.into_iter();
    let command = match (words.next().as_deref(), words.next(), help) {
        (None, ..) => Command::Help(None),
        (Some("ayuda"), about, _) => Command::Help(about),
        (Some("ver" | "ensayar" | "hacer"), Some(tool), true) => Command::Help(Some(tool)),
        (Some(about @ ("estado" | "ver" | "ensayar" | "hacer" | "abrir")), _, true) => {
            Command::Help(Some(about.into()))
        }
        (Some("estado"), None, _) => Command::Status,
        (Some("ver"), None, _) => Command::List,
        (Some("ver"), Some(tool), _) => Command::See {
            tool,
            data: data.take().unwrap_or_else(|| "{}".into()),
        },
        (Some("ensayar" | "hacer"), None, _) => Command::Writes,
        (Some(verb @ ("ensayar" | "hacer")), Some(tool), _) => Command::Write {
            mode: if verb == "hacer" {
                Mode::Do
            } else {
                Mode::Rehearse
            },
            tool,
            data: data.take().unwrap_or_else(|| "{}".into()),
            seen: if verb == "hacer" { seen.take() } else { None },
        },
        (Some("abrir"), Some(screen), _) => Command::Open {
            screen,
            space: space.take(),
        },
        (Some("abrir"), None, _) => {
            return Err(misspelt("Di qué pantalla: cuadra abrir <pantalla>.".into()))
        }
        (Some("estado"), Some(extra), _) => return Err(misspelt(format!("Sobra «{extra}»."))),
        (Some(other), ..) => {
            return Err((
                MISSING,
                format!("No existe el comando «{other}». Los que hay: cuadra ayuda."),
            ))
        }
    };
    if let Some(extra) = words.next() {
        let hint = if matches!(command, Command::See { .. } | Command::Write { .. }) {
            format!(" {WHERE_DATA}")
        } else {
            String::new()
        };
        return Err(misspelt(format!("Sobra «{extra}».{hint}")));
    }
    if data.is_some() {
        return Err(misspelt(
            "--datos solo va con cuadra ver, ensayar o hacer y una herramienta.".into(),
        ));
    }
    if seen.is_some() {
        return Err(misspelt(
            "--visto solo va con cuadra hacer <herramienta>.".into(),
        ));
    }
    if space.is_some() {
        return Err(misspelt(
            "--espacio solo va con cuadra abrir. Al consultar, va dentro de --datos.".into(),
        ));
    }
    Ok(Line { command, json })
}

/// La de `CUADRA_CLAVE` o la que dejó la app al conectar la terminal.
fn key() -> Option<String> {
    let given = std::env::var(place::KEY_ENV).ok().filter(|k| !k.is_empty());
    given.or_else(|| {
        // Con el enlace en otro sitio, la clave está a su lado.
        let beside = std::env::var(place::LINK_ENV)
            .ok()
            .and_then(|l| Some(std::path::Path::new(&l).parent()?.join("terminal.clave")));
        let mut files = beside.into_iter().chain(
            place::data_dirs()
                .into_iter()
                .map(|d| place::terminal_key_file(&d)),
        );
        files
            .find_map(|f| std::fs::read_to_string(f).ok())
            .map(|k| k.trim().to_string())
    })
}

fn read_data(data: &str) -> Result<Value, String> {
    let text = if data == "-" {
        let mut text = String::new();
        std::io::stdin()
            .take(MAX_REQUEST + 1)
            .read_to_string(&mut text)
            .map_err(|e| format!("No se pudo leer la entrada: {e}."))?;
        if text.len() as u64 > MAX_REQUEST {
            return Err("Lo que llega por la entrada es demasiado grande.".into());
        }
        text
    } else {
        data.to_string()
    };
    match serde_json::from_str(if text.trim().is_empty() { "{}" } else { &text }) {
        Ok(value @ Value::Object(_)) => Ok(value),
        Ok(_) => Err("--datos espera un objeto JSON: '{\"campo\": \"valor\"}'.".into()),
        Err(error) => Err(format!("--datos no es JSON válido: {error}.")),
    }
}

/// Quien lee puede cerrar antes de tiempo (`| head`): no es un fallo. Cualquier otra cosa que impida escribir, sí.
fn print(text: &str) -> u8 {
    let mut out = std::io::stdout();
    match writeln!(out, "{}", text.trim_end()).and_then(|()| out.flush()) {
        Err(error) if error.kind() != std::io::ErrorKind::BrokenPipe => {
            let _ = writeln!(
                std::io::stderr(),
                "No se pudo escribir la respuesta: {error}."
            );
            FAILED
        }
        _ => DONE,
    }
}

/// El ancho en el que se escribe para una persona.
fn width() -> usize {
    std::env::var("COLUMNS")
        .ok()
        .and_then(|c| c.parse().ok())
        .filter(|c| *c >= 40)
        .unwrap_or(80)
}
/// Parte en líneas que quepan, sin cortar palabras. `first` va en la primera y `rest` en las siguientes.
fn wrap(text: &str, first: &str, rest: &str, width: usize) -> String {
    let mut out = String::new();
    let mut line = String::from(first);
    let mut empty = true;
    for word in text.split_whitespace() {
        if !empty && line.chars().count() + 1 + word.chars().count() > width {
            out.push_str(&line);
            out.push('\n');
            line = rest.into();
            empty = true;
        }
        if !empty {
            line.push(' ');
        }
        line.push_str(word);
        empty = false;
    }
    out + &line
}
/// Cada línea en su ancho; lo que sobra baja con su sangría y dos espacios más.
fn fit(text: &str, width: usize) -> String {
    text.lines()
        .map(|line| {
            let words = line.trim_start();
            let indent = &line[..line.len() - words.len()];
            wrap(words, indent, &format!("{indent}  "), width)
        })
        .collect::<Vec<_>>()
        .join("\n")
}
/// En una terminal las marcas de lo que escribió alguien se leen como comillas y las líneas largas se parten. Por una
/// tubería lee un programa: va tal cual, con sus marcas.
fn shown(text: &str, person: bool) -> String {
    if person {
        fit(&text.replace('⟦', "«").replace('⟧', "»"), width())
    } else {
        text.to_string()
    }
}

/// Por qué no, en una frase, con las opciones si la frase no las trae ya.
fn why(value: &Value, raw: &str) -> String {
    let mut said = value["mensaje"].as_str().unwrap_or(raw).to_string();
    if let Some(options) = value["opciones"].as_array() {
        let options: Vec<&str> = options.iter().filter_map(Value::as_str).collect();
        let told = said.contains("Hay:") || options.iter().all(|o| said.contains(o));
        if !told {
            said.push_str(&format!("\nHay: {}.", options.join(", ")));
        }
    }
    said
}

fn show(answer: &Answer, json: bool) -> u8 {
    let written = |code: u8| if code == DONE { answer.code } else { code };
    if json {
        return written(print(&answer.text));
    }
    let value: Value =
        serde_json::from_str(&answer.text).unwrap_or_else(|_| Value::String(answer.text.clone()));
    // Lo que quedó en propuesta, o cambió, se cuenta entero: trae qué quedaría.
    if matches!(answer.code, DONE | PROPOSED | CHANGED) {
        return written(print(&shown(
            &words(&value),
            std::io::stdout().is_terminal(),
        )));
    }
    let said = shown(&why(&value, &answer.text), std::io::stderr().is_terminal());
    let _ = writeln!(std::io::stderr(), "{said}");
    answer.code
}

pub async fn run(args: &[String]) -> u8 {
    let json = args.iter().any(|a| a == "--json");
    let line = match parse(args) {
        Ok(line) => line,
        Err((code, why)) => {
            return show(
                &refusal(
                    code,
                    if code == MISSING {
                        "no_existe"
                    } else {
                        "datos_invalidos"
                    },
                    &why,
                ),
                json,
            )
        }
    };
    let request = |ask: Ask| Request {
        v: VERSION,
        key: key().unwrap_or_default(),
        face: Face::Cli,
        client: None,
        ask,
    };
    let ask = match line.command {
        Command::Version => return print(&format!("cuadra {}", env!("CARGO_PKG_VERSION"))),
        Command::Help(None) => return print(HELP),
        Command::Help(Some(topic)) => {
            if let Some((_, help)) = COMMANDS.iter().find(|(name, _)| *name == topic) {
                return print(help);
            }
            let (offers, _) = catalog::offers(request(Ask::Tools)).await;
            return match offers.iter().find(|o| o.name == topic) {
                Some(offer) if json => print(&json!({ "nombre": offer.name, "titulo": offer.title, "descripcion": offer.description, "datos": offer.schema }).to_string()),
                Some(offer) => print(&about(offer, width())),
                None => show(&unknown(&topic, &offers), json),
            };
        }
        list @ (Command::List | Command::Writes) => {
            let risk = if list == Command::List {
                "read"
            } else {
                "write"
            };
            let (offers, _) = catalog::offers(request(Ask::Tools)).await;
            let offers: Vec<Offer> = offers.into_iter().filter(|o| o.risk == risk).collect();
            if offers.is_empty() {
                return show(
                    &refusal(
                        DENIED,
                        "sin_permiso",
                        "Esta conexión solo puede leer. La persona cambia el permiso en Cuadra.",
                    ),
                    json,
                );
            }
            if json {
                return print(
                    &json!(offers
                        .iter()
                        .map(|o| json!({ "nombre": o.name, "titulo": o.title }))
                        .collect::<Vec<_>>())
                    .to_string(),
                );
            }
            let wide = offers.iter().map(|o| o.name.len()).max().unwrap_or(0);
            let mut list = offers
                .iter()
                .map(|o| format!("{:wide$}  {}", o.name, o.title))
                .collect::<Vec<_>>()
                .join("\n");
            if std::io::stdout().is_terminal() {
                list.push_str("\n\ncuadra ayuda <herramienta> dice qué datos admite.");
            }
            return print(&list);
        }
        Command::Status => Ask::Status,
        Command::Open { screen, space } => Ask::Open { screen, space },
        Command::See { tool, data } => match read_data(&data) {
            Ok(input) => Ask::Call {
                tool,
                input,
                mode: None,
                seen: None,
            },
            Err(why) => return show(&refusal(MISSPELT, "datos_invalidos", &why), json),
        },
        Command::Write {
            mode,
            tool,
            data,
            seen,
        } => match read_data(&data) {
            Ok(input) => Ask::Call {
                tool,
                input,
                mode: Some(mode),
                seen,
            },
            Err(why) => return show(&refusal(MISSPELT, "datos_invalidos", &why), json),
        },
    };
    let request = request(ask);
    if request.key.is_empty() {
        return show(&refusal(DENIED, "sin_conexion", "La terminal no está conectada. Se conecta en Cuadra: Ajustes, Conexiones con otras IA."), json);
    }
    show(&client::ask(&request).await, json)
}

fn unknown(tool: &str, offers: &[Offer]) -> Answer {
    let names: Vec<&str> = offers.iter().map(|o| o.name.as_str()).collect();
    let text = json!({ "error": "no_existe", "mensaje": format!("No hay ninguna herramienta «{tool}»."), "opciones": names }).to_string();
    Answer {
        code: MISSING,
        text,
        tools: None,
    }
}

/// La ayuda de una herramienta sale entera de su esquema.
fn about(offer: &Offer, width: usize) -> String {
    let mut out = format!(
        "{}\n\n{}\n",
        offer.title,
        wrap(&offer.description, "", "", width)
    );
    write_fields(&mut out, offer.fields(), 1, width);
    let name = &offer.name;
    out.push_str(&match offer.risk.as_str() {
        "write" => format!(
            "\n\n  cuadra ensayar {name} --datos '{{…}}'\n  cuadra hacer {name} --datos '{{…}}'"
        ),
        "screen" => "\n\n  cuadra abrir <pantalla>".into(),
        _ => format!("\n\n  cuadra ver {name} --datos '{{…}}'"),
    });
    out
}

/// Cada dato con lo que dice; los de una lista de cosas, debajo y con más sangría.
fn write_fields(out: &mut String, fields: Vec<(&str, &Value, bool)>, depth: usize, width: usize) {
    let pad = "  ".repeat(depth);
    let inner = format!("{pad}    ");
    for (name, about, required) in fields {
        out.push_str(&format!(
            "\n{pad}{name}{}",
            if required { " (hace falta)" } else { "" }
        ));
        if let Some(text) = about["description"].as_str() {
            out.push_str(&format!("\n{}", wrap(text, &inner, &inner, width)));
        }
        let choices = about["enum"]
            .as_array()
            .or_else(|| about["items"]["enum"].as_array());
        if let Some(choices) = choices {
            let said = choices.iter().map(plain).collect::<Vec<_>>().join(" · ");
            out.push_str(&format!("\n{}", wrap(&said, &inner, &inner, width)));
        }
        let nested = if about["items"].is_object() {
            &about["items"]
        } else {
            about
        };
        if let Some(schema) = nested.as_object() {
            write_fields(out, catalog::fields_of(schema), depth + 2, width);
        }
    }
}

fn plain(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Bool(yes) => if *yes { "sí" } else { "no" }.into(),
        Value::Null => "—".into(),
        other => other.to_string(),
    }
}

/// Los nombres de los campos viajan sin tildes; dichos en palabras las llevan.
const SPELT: &[(&str, &str)] = &[
    ("ademas", "además"),
    ("anulo", "anuló"),
    ("cerraria", "cerraría"),
    ("categoria", "categoría"),
    ("categorias", "categorías"),
    ("codigo", "código"),
    ("como", "cómo"),
    ("conciliacion", "conciliación"),
    ("conexion", "conexión"),
    ("credito", "crédito"),
    ("cuantas", "cuántas"),
    ("cuantos", "cuántos"),
    ("declaracion", "declaración"),
    ("descripcion", "descripción"),
    ("despues", "después"),
    ("dia", "día"),
    ("dias", "días"),
    ("direccion", "dirección"),
    ("donde", "dónde"),
    ("entrara", "entrará"),
    ("entro", "entró"),
    ("habria", "habría"),
    ("limite", "límite"),
    ("lineas", "líneas"),
    ("mas", "más"),
    ("modulo", "módulo"),
    ("modulos", "módulos"),
    ("numero", "número"),
    ("numeros", "números"),
    ("operacion", "operación"),
    ("pais", "país"),
    ("pague", "pagué"),
    ("prestamos", "préstamos"),
    ("proxima", "próxima"),
    ("proximo", "próximo"),
    ("razon", "razón"),
    ("retencion", "retención"),
    ("saldra", "saldrá"),
    ("salio", "salió"),
    ("segun", "según"),
    ("telefono", "teléfono"),
    ("titulo", "título"),
    ("todavia", "todavía"),
    ("ultima", "última"),
    ("ultimas", "últimas"),
    ("ultimo", "último"),
    ("ultimos", "últimos"),
];
/// Los que solo llevan tilde preguntando, y eso se sabe por el nombre entero.
const ASKED: &[(&str, &str)] = &[
    ("cual", "cuál"),
    ("cuando", "cuándo"),
    ("por que se anulo", "por qué se anuló"),
    ("que declarar", "qué declarar"),
    ("que es", "qué es"),
    ("que es diferencia", "qué es diferencia"),
    ("que pasa", "qué pasa"),
    ("que paso", "qué pasó"),
    ("que se hizo", "qué se hizo"),
    ("quien", "quién"),
    ("ya paso", "ya pasó"),
];
fn label(key: &str) -> String {
    let spaced = key.replace('_', " ");
    if let Some((_, said)) = ASKED.iter().find(|(from, _)| *from == spaced) {
        return (*said).into();
    }
    spaced
        .split(' ')
        .map(|word| {
            SPELT
                .iter()
                .find(|(from, _)| *from == word)
                .map_or(word, |(_, said)| said)
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Una respuesta en líneas, sin saber de qué herramienta es: dice lo mismo que el JSON, con las mismas cifras.
fn words(value: &Value) -> String {
    let mut out = String::new();
    write_words(value, 0, &mut out);
    out
}

fn write_words(value: &Value, depth: usize, out: &mut String) {
    let pad = "  ".repeat(depth);
    let Some(object) = value.as_object() else {
        out.push_str(&format!("{pad}{}\n", plain(value)));
        return;
    };
    for (key, value) in object {
        let label = label(key);
        // Una lista con su cuenta: `filas`, `mostradas` y `total`.
        let (items, count) = match value["filas"].as_array() {
            Some(rows) => (
                Some(rows),
                format!(
                    " ({} de {})",
                    plain(&value["mostradas"]),
                    plain(&value["total"])
                ),
            ),
            None => (value.as_array(), String::new()),
        };
        match items {
            Some(items)
                if count.is_empty() && items.iter().all(|i| !i.is_object() && !i.is_array()) =>
            {
                out.push_str(&format!(
                    "{pad}{label}: {}\n",
                    items.iter().map(plain).collect::<Vec<_>>().join(", ")
                ));
            }
            Some(items) => {
                out.push_str(&format!("{pad}{label}{count}:\n"));
                for item in items {
                    write_row(item, depth + 1, out);
                }
            }
            None if value.is_object() => {
                out.push_str(&format!("{pad}{label}:\n"));
                write_words(value, depth + 1, out);
            }
            None => out.push_str(&format!("{pad}{label}: {}\n", plain(value))),
        }
    }
}

/// Una fila en una línea; lo que lleva dentro otra lista, debajo.
fn write_row(item: &Value, depth: usize, out: &mut String) {
    let pad = "  ".repeat(depth);
    let Some(object) = item.as_object() else {
        out.push_str(&format!("{pad}- {}\n", plain(item)));
        return;
    };
    let (nested, flat): (Vec<_>, Vec<_>) = object
        .iter()
        .partition(|(_, v)| v.is_object() || v.is_array());
    out.push_str(&format!(
        "{pad}- {}\n",
        flat.iter()
            .map(|(k, v)| format!("{}: {}", label(k), plain(v)))
            .collect::<Vec<_>>()
            .join(" · ")
    ));
    for (key, value) in nested {
        write_words(&json!({ key: value }), depth + 1, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(text: &str) -> Result<Line, u8> {
        parse(
            &text
                .split_whitespace()
                .map(str::to_string)
                .collect::<Vec<_>>(),
        )
        .map_err(|(code, _)| code)
    }
    fn command(text: &str) -> Command {
        line(text).unwrap().command
    }

    #[test]
    fn reads_the_command_line() {
        assert_eq!(command(""), Command::Help(None));
        assert_eq!(command("estado"), Command::Status);
        assert_eq!(command("ver"), Command::List);
        assert_eq!(
            command("ver algo"),
            Command::See {
                tool: "algo".into(),
                data: "{}".into()
            }
        );
        assert_eq!(
            command("ver algo --datos {}"),
            command("--datos={} ver algo")
        );
        assert_eq!(
            command("ver algo --ayuda"),
            Command::Help(Some("algo".into()))
        );
        assert_eq!(
            command("abrir cuentas --espacio Casa"),
            Command::Open {
                screen: "cuentas".into(),
                space: Some("Casa".into())
            }
        );
        assert_eq!(command("ensayar"), Command::Writes);
        assert_eq!(command("hacer"), Command::Writes);
        assert_eq!(
            command("ensayar algo"),
            Command::Write {
                mode: Mode::Rehearse,
                tool: "algo".into(),
                data: "{}".into(),
                seen: None
            }
        );
        assert_eq!(
            command("hacer algo --visto abc"),
            Command::Write {
                mode: Mode::Do,
                tool: "algo".into(),
                data: "{}".into(),
                seen: Some("abc".into())
            }
        );
        assert_eq!(
            command("hacer algo --ayuda"),
            Command::Help(Some("algo".into()))
        );
        assert!(line("estado --json").unwrap().json);
        assert_eq!(command("--version"), Command::Version);
    }

    #[test]
    fn what_is_wrong_and_what_does_not_exist_end_differently() {
        for wrong in [
            "ver algo --datos",
            "ver algo --si",
            "estado de",
            "abrir",
            "ver uno dos",
            "estado --datos {}",
            "ver algo --espacio Casa",
            "ver algo --visto x",
            "ensayar algo --visto x",
            "hacer algo --si",
            "hacer algo --espacio Casa",
        ] {
            assert_eq!(line(wrong), Err(MISSPELT), "{wrong}");
        }
        // Aceptar, deshacer y dar permisos se hacen en Cuadra: aquí no existen.
        for missing in ["aceptar", "deshacer", "permitir", "borrar"] {
            assert_eq!(line(missing), Err(MISSING), "{missing}");
        }
    }

    #[test]
    fn data_is_an_object() {
        assert_eq!(read_data(r#"{"a":1}"#).unwrap(), json!({ "a": 1 }));
        for wrong in ["[1]", "3", "{a:1}", "{\"a\":1} x"] {
            assert!(read_data(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_person_reads_quotes_and_short_lines_and_a_program_the_marks() {
        let said = "libro: ⟦Casa⟧\n  - concepto: ⟦una compra larga con muchas palabras que no caben de ninguna forma en una línea⟧";
        assert_eq!(shown(said, false), said);
        let read = shown(said, true);
        assert!(
            read.starts_with("libro: «Casa»\n  - concepto: «una compra"),
            "{read}"
        );
        assert!(read.lines().all(|l| l.chars().count() <= 80), "{read}");
        assert!(read.lines().nth(2).unwrap().starts_with("    "), "{read}");
    }

    #[test]
    fn says_any_answer_in_words() {
        let answer = json!({
            "libro": "⟦Casa⟧", "por_mes": { "filas": [{ "mes": "2026-06", "sale": "10.00 DOP", "partes": ["a", "b"] }, "suelta"], "mostradas": 2, "total": 9 },
            "resumen": { "cerrado": true, "nota": null }, "vacias": []
        });
        assert_eq!(
            words(&answer),
            "libro: ⟦Casa⟧\npor mes (2 de 9):\n  - mes: 2026-06 · sale: 10.00 DOP\n    partes: a, b\n  - suelta\nresumen:\n  cerrado: sí\n  nota: —\nvacias: \n"
        );
    }
}
