//! La cara para la terminal: los mismos pedidos y las mismas respuestas, en palabras o en JSON, y un código al terminar.

use crate::catalog::{self, Offer};
use crate::client;
use crate::place;
use crate::proto::{
    refusal, Answer, Ask, Face, Request, DENIED, DONE, MAX_REQUEST, MISSING, MISSPELT, VERSION,
};
use serde_json::{json, Value};
use std::io::{IsTerminal, Read, Write};

const HELP: &str = "\
Cuadra, desde la terminal. Lee el libro que tienes abierto en la app.

  cuadra estado                        si está abierta y qué libros ve esta conexión
  cuadra ver                           qué se puede consultar
  cuadra ver <herramienta>             consultar, con --datos '<json>' o --datos - (entrada estándar)
  cuadra abrir <pantalla>              llevar la app a una pantalla, con --espacio <libro> si ve varios
  cuadra ayuda [<herramienta>]         esto, o los datos que admite una herramienta
  cuadra mcp                           el servidor MCP, para configurarlo en un programa de IA

  --json    la respuesta tal cual, en JSON

Al terminar: 0 hecho · 1 fallo · 2 mal escrito · 3 Cuadra cerrada · 4 bloqueada o prestada
             5 sin permiso · 7 no existe";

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
    let (mut words, mut json, mut help, mut data, mut space) =
        (Vec::new(), false, false, None, None);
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
            "--datos" | "--espacio" => {
                let value = glued
                    .or_else(|| rest.next().cloned())
                    .ok_or_else(|| misspelt(format!("Falta lo que va detrás de {name}.")))?;
                *(if name == "--datos" {
                    &mut data
                } else {
                    &mut space
                }) = Some(value);
            }
            _ if name.starts_with("--") => {
                return Err(misspelt(format!("No existe la opción «{name}».")))
            }
            _ => words.push(arg.clone()),
        }
    }
    let mut words = words.into_iter();
    let command = match (words.next().as_deref(), words.next(), help) {
        (None, ..) => Command::Help(None),
        (Some("ayuda"), about, _) => Command::Help(about),
        (Some("ver"), Some(tool), true) => Command::Help(Some(tool)),
        (Some("estado" | "ver" | "abrir"), _, true) => Command::Help(None),
        (Some("estado"), None, _) => Command::Status,
        (Some("ver"), None, _) => Command::List,
        (Some("ver"), Some(tool), _) => Command::See {
            tool,
            data: data.take().unwrap_or_else(|| "{}".into()),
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
        return Err(misspelt(format!("Sobra «{extra}».")));
    }
    if data.is_some() {
        return Err(misspelt(
            "--datos solo va con cuadra ver <herramienta>.".into(),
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
            .take(MAX_REQUEST)
            .read_to_string(&mut text)
            .map_err(|e| format!("No se pudo leer la entrada: {e}."))?;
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

/// Quien lee puede cerrar antes de tiempo (`| head`): no es un fallo.
fn print(text: &str) {
    let _ = writeln!(std::io::stdout(), "{}", text.trim_end());
}

fn show(answer: &Answer, json: bool) -> u8 {
    if json {
        print(&answer.text);
        return answer.code;
    }
    let value: Value =
        serde_json::from_str(&answer.text).unwrap_or_else(|_| Value::String(answer.text.clone()));
    if answer.code == DONE {
        print(&words(&value));
    } else {
        let mut said = value["mensaje"]
            .as_str()
            .unwrap_or(&answer.text)
            .to_string();
        if let Some(options) = value["opciones"].as_array() {
            said.push_str(&format!(
                "\nHay: {}.",
                options
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
        let _ = writeln!(std::io::stderr(), "{said}");
    }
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
        Command::Version => {
            print(&format!("cuadra {}", env!("CARGO_PKG_VERSION")));
            return DONE;
        }
        Command::Help(None) => {
            print(HELP);
            return DONE;
        }
        Command::Help(Some(tool)) => {
            let (offers, _) = catalog::offers(request(Ask::Tools)).await;
            return match offers.iter().find(|o| o.name == tool) {
                Some(offer) if json => {
                    print(&json!({ "nombre": offer.name, "titulo": offer.title, "descripcion": offer.description, "datos": offer.schema }).to_string());
                    DONE
                }
                Some(offer) => {
                    print(&about(offer));
                    DONE
                }
                None => show(&unknown(&tool, &offers), json),
            };
        }
        Command::List => {
            let (offers, _) = catalog::offers(request(Ask::Tools)).await;
            if json {
                print(
                    &json!(offers
                        .iter()
                        .map(|o| json!({ "nombre": o.name, "titulo": o.title }))
                        .collect::<Vec<_>>())
                    .to_string(),
                );
            } else {
                let wide = offers.iter().map(|o| o.name.len()).max().unwrap_or(0);
                print(
                    &offers
                        .iter()
                        .map(|o| format!("{:wide$}  {}", o.name, o.title))
                        .collect::<Vec<_>>()
                        .join("\n"),
                );
                if std::io::stdout().is_terminal() {
                    print("\ncuadra ayuda <herramienta> dice qué datos admite.");
                }
            }
            return DONE;
        }
        Command::Status => Ask::Status,
        Command::Open { screen, space } => Ask::Open { screen, space },
        Command::See { tool, data } => match read_data(&data) {
            Ok(input) => Ask::Call { tool, input },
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
fn about(offer: &Offer) -> String {
    let mut out = format!("{}\n\n{}\n", offer.title, offer.description);
    for (name, about, required) in offer.fields() {
        out.push_str(&format!(
            "\n  {name}{}",
            if required { " (hace falta)" } else { "" }
        ));
        if let Some(text) = about["description"].as_str() {
            out.push_str(&format!("\n      {text}"));
        }
        let choices = about["enum"]
            .as_array()
            .or_else(|| about["items"]["enum"].as_array());
        if let Some(choices) = choices {
            out.push_str(&format!(
                "\n      {}",
                choices.iter().map(plain).collect::<Vec<_>>().join(" · ")
            ));
        }
    }
    out.push_str(&format!("\n\n  cuadra ver {} --datos '{{…}}'", offer.name));
    out
}

fn plain(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Bool(yes) => if *yes { "sí" } else { "no" }.into(),
        Value::Null => "—".into(),
        other => other.to_string(),
    }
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
        let label = key.replace('_', " ");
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
            .map(|(k, v)| format!("{}: {}", k.replace('_', " "), plain(v)))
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
        ] {
            assert_eq!(line(wrong), Err(MISSPELT), "{wrong}");
        }
        // Lo de escribir todavía no existe, y lo que daría permisos no existirá.
        for missing in [
            "ensayar algo",
            "hacer algo",
            "aceptar",
            "deshacer",
            "borrar",
        ] {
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
