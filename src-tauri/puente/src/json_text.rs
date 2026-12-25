//! Poner y quitar una sola entrada en un JSON que es de otro programa, sin volver a escribir lo demás: sus espacios, su
//! orden y sus finales de línea se quedan como estaban. Lo que no es JSON corriente (comentarios, una coma de más, una
//! clave repetida) no se toca.

use serde_json::{Map, Value};

/// Dónde está cada par de un objeto, en bytes: de la comilla de la clave al final del valor.
struct Pair {
    key: String,
    start: usize,
    value: usize,
    end: usize,
}
struct Object {
    /// La llave que abre y la que cierra.
    open: usize,
    close: usize,
    pairs: Vec<Pair>,
}

/// Recorre un texto que serde ya dio por bueno: aquí solo se buscan sitios.
struct Scan<'a> {
    bytes: &'a [u8],
    at: usize,
}
impl Scan<'_> {
    fn space(&mut self) {
        while self.bytes.get(self.at).is_some_and(u8::is_ascii_whitespace) {
            self.at += 1;
        }
    }
    fn string(&mut self) {
        self.at += 1;
        while let Some(&b) = self.bytes.get(self.at) {
            self.at += if b == b'\\' { 2 } else { 1 };
            if b == b'"' {
                break;
            }
        }
    }
    fn value(&mut self) {
        match self.bytes.get(self.at) {
            Some(b'"') => self.string(),
            Some(b'{' | b'[') => {
                let mut depth = 0;
                while let Some(&b) = self.bytes.get(self.at) {
                    match b {
                        b'"' => {
                            self.string();
                            continue;
                        }
                        b'{' | b'[' => depth += 1,
                        b'}' | b']' => depth -= 1,
                        _ => {}
                    }
                    self.at += 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            _ => {
                while self
                    .bytes
                    .get(self.at)
                    .is_some_and(|b| !b.is_ascii_whitespace() && !matches!(b, b',' | b'}' | b']'))
                {
                    self.at += 1;
                }
            }
        }
    }
}

fn object_at(text: &str, at: usize) -> Option<Object> {
    let mut scan = Scan {
        bytes: text.as_bytes(),
        at,
    };
    scan.space();
    let open = scan.at;
    if scan.bytes.get(open) != Some(&b'{') {
        return None;
    }
    scan.at += 1;
    let mut pairs: Vec<Pair> = Vec::new();
    loop {
        scan.space();
        match scan.bytes.get(scan.at)? {
            b'}' => {
                return Some(Object {
                    open,
                    close: scan.at,
                    pairs,
                })
            }
            b',' => scan.at += 1,
            b'"' => {
                let start = scan.at;
                scan.string();
                let key: String = serde_json::from_str(&text[start..scan.at]).ok()?;
                // Con una repetida, cada lector se queda con la que quiere.
                if pairs.iter().any(|p| p.key == key) {
                    return None;
                }
                scan.space();
                scan.at += 1;
                scan.space();
                let value = scan.at;
                scan.value();
                pairs.push(Pair {
                    key,
                    start,
                    value,
                    end: scan.at,
                });
            }
            _ => return None,
        }
    }
}

/// Con qué se sangra cada nivel en este archivo.
fn indent_of(text: &str, root: &Object) -> String {
    let lead = |at: usize| {
        let line = text[..at].rfind('\n')? + 1;
        let pad = &text[line..at];
        (!pad.is_empty() && pad.chars().all(|c| c == ' ' || c == '\t')).then(|| pad.to_string())
    };
    root.pairs
        .first()
        .and_then(|p| lead(p.start))
        .unwrap_or_else(|| "  ".into())
}

fn pretty(value: &Value, indent: &str, depth: usize, eol: &str) -> String {
    let mut out = Vec::new();
    let formatter = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
    let mut writer = serde_json::Serializer::with_formatter(&mut out, formatter);
    let written = serde::Serialize::serialize(value, &mut writer).is_ok();
    debug_assert!(written);
    String::from_utf8(out)
        .unwrap_or_default()
        .replace('\n', &format!("{eol}{}", indent.repeat(depth)))
}

/// Lo que se escribe en un archivo que no existía o estaba vacío, y lo que se enseña para copiar.
pub fn whole(path: [&str; 2], entry: &Value) -> String {
    let mut inner = Map::new();
    inner.insert(path[1].into(), entry.clone());
    let mut root = Map::new();
    root.insert(path[0].into(), Value::Object(inner));
    pretty(&Value::Object(root), "  ", 0, "\n") + "\n"
}

/// Lo que hay ahora en `path`. `Err`: el archivo no se entiende.
pub fn get(text: &str, path: [&str; 2]) -> Result<Option<Value>, ()> {
    let body = text.trim_start_matches('\u{feff}');
    if body.trim().is_empty() {
        return Ok(None);
    }
    let value: Value = serde_json::from_str(body).map_err(|_| ())?;
    let root = value.as_object().ok_or(())?;
    match root.get(path[0]) {
        None => Ok(None),
        Some(Value::Object(inner)) => Ok(inner.get(path[1]).cloned()),
        Some(_) => Err(()),
    }
}

/// El archivo con la entrada puesta (`Some`) o quitada (`None`). `None`: no se entiende, y no se toca.
pub fn set(text: &str, path: [&str; 2], entry: Option<&Value>) -> Option<String> {
    let before = get(text, path).ok()?;
    let bom = if text.starts_with('\u{feff}') {
        "\u{feff}"
    } else {
        ""
    };
    let body = &text[bom.len()..];
    let eol = if body.contains("\r\n") { "\r\n" } else { "\n" };
    if body.trim().is_empty() {
        return Some(entry.map_or_else(|| text.into(), |e| format!("{bom}{}", whole(path, e))));
    }
    let root = object_at(body, 0)?;
    let indent = indent_of(body, &root);
    let holder = root.pairs.iter().find(|p| p.key == path[0]);
    let inner = match holder {
        Some(pair) => Some(object_at(body, pair.value)?),
        None => None,
    };

    let changed = match (entry, inner, before) {
        (None, _, None) => return Some(text.into()),
        (None, Some(inner), Some(_)) => remove(body, &inner, path[1])?,
        (Some(entry), Some(inner), Some(_)) => {
            let pair = inner.pairs.iter().find(|p| p.key == path[1])?;
            format!(
                "{}{}{}",
                &body[..pair.value],
                pretty(entry, &indent, 2, eol),
                &body[pair.end..]
            )
        }
        (Some(entry), Some(inner), None) => insert(
            body,
            &inner,
            path[1],
            &pretty(entry, &indent, 2, eol),
            &indent,
            2,
            eol,
        ),
        (Some(entry), None, _) => {
            let mut holder = Map::new();
            holder.insert(path[1].into(), entry.clone());
            insert(
                body,
                &root,
                path[0],
                &pretty(&Value::Object(holder), &indent, 1, eol),
                &indent,
                1,
                eol,
            )
        }
        (None, None, Some(_)) => return None,
    };
    let changed = format!("{bom}{changed}");
    only_that(body, &changed[bom.len()..], path, entry).then_some(changed)
}

/// Detrás de lo último que haya.
fn insert(
    body: &str,
    object: &Object,
    key: &str,
    value: &str,
    indent: &str,
    depth: usize,
    eol: &str,
) -> String {
    let line = format!("{eol}{}{}: {value}", indent.repeat(depth), Value::from(key));
    match object.pairs.last() {
        Some(last) => format!("{},{line}{}", &body[..last.end], &body[last.end..]),
        None => format!(
            "{}{line}{eol}{}{}",
            &body[..=object.open],
            indent.repeat(depth - 1),
            &body[object.close..]
        ),
    }
}

/// Se lleva su coma y su renglón, y deja los de los demás.
fn remove(body: &str, object: &Object, key: &str) -> Option<String> {
    let i = object.pairs.iter().position(|p| p.key == key)?;
    let pair = &object.pairs[i];
    Some(
        match (
            i.checked_sub(1).map(|p| &object.pairs[p]),
            object.pairs.get(i + 1),
        ) {
            (Some(previous), _) => format!("{}{}", &body[..previous.end], &body[pair.end..]),
            (None, Some(next)) => format!("{}{}", &body[..pair.start], &body[next.start..]),
            (None, None) => format!("{}{}", &body[..=object.open], &body[object.close..]),
        },
    )
}

/// La última palabra: leído otra vez, solo cambió esa entrada.
fn only_that(before: &str, after: &str, path: [&str; 2], entry: Option<&Value>) -> bool {
    let (Ok(mut before), Ok(after)) = (
        serde_json::from_str::<Value>(before),
        serde_json::from_str::<Value>(after),
    ) else {
        return false;
    };
    let Some(root) = before.as_object_mut() else {
        return false;
    };
    if entry.is_some() {
        root.entry(path[0])
            .or_insert_with(|| Value::Object(Map::new()));
    }
    let Some(inner) = root.get_mut(path[0]).and_then(Value::as_object_mut) else {
        return false;
    };
    match entry {
        Some(entry) => inner.insert(path[1].into(), entry.clone()),
        None => inner.remove(path[1]),
    };
    before == after
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const PATH: [&str; 2] = ["mcpServers", "cuadra"];
    fn entry() -> Value {
        json!({ "command": "/usr/bin/cuadra", "args": ["mcp"], "env": { "CUADRA_CLAVE": "k" } })
    }

    #[test]
    fn everything_else_stays_byte_for_byte() {
        let text = "{\n    \"globalShortcut\": \"Ctrl+Space\",\n    \"mcpServers\": {\n        \"otro\": { \"command\": \"x\",   \"args\": [] }\n    },\n    \"n\": 1.50\n}\n";
        let with = set(text, PATH, Some(&entry())).unwrap();
        assert_eq!(
            with,
            "{\n    \"globalShortcut\": \"Ctrl+Space\",\n    \"mcpServers\": {\n        \"otro\": { \"command\": \"x\",   \"args\": [] },\n        \"cuadra\": {\n            \"command\": \"/usr/bin/cuadra\",\n            \"args\": [\n                \"mcp\"\n            ],\n            \"env\": {\n                \"CUADRA_CLAVE\": \"k\"\n            }\n        }\n    },\n    \"n\": 1.50\n}\n"
        );
        assert_eq!(set(&with, PATH, None).unwrap(), text);
    }

    #[test]
    fn puts_and_takes_it_back_in_any_shape() {
        for text in [
            "{}",
            "{ }\n",
            "{\"a\":1}",
            "{\"mcpServers\":{}}",
            "{\"mcpServers\": {\"otro\":{\"env\":{\"cuadra\":\"}\\\"{\"}}},\"b\":[{\"mcpServers\":{\"cuadra\":1}}]}",
            "{\r\n\t\"mcpServers\": {\r\n\t\t\"otro\": {}\r\n\t}\r\n}\r\n",
            "\u{feff}{\n  \"a\": \"ñ — 日本\"\n}",
        ] {
            let with = set(text, PATH, Some(&entry())).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(get(&with, PATH), Ok(Some(entry())), "{text}");
            if text.contains("\r\n") {
                assert_eq!(with.matches('\n').count(), with.matches("\r\n").count());
            }
            let without = set(&with, PATH, None).unwrap();
            assert_eq!(get(&without, PATH), Ok(None));
            if text.contains("\"otro\"") {
                assert_eq!(without, text);
            }
        }
    }

    #[test]
    fn one_of_ours_is_replaced_where_it_was() {
        let text = r#"{"mcpServers":{"cuadra":{"command":"vieja"},"otro":{}}}"#;
        let with = set(text, PATH, Some(&entry())).unwrap();
        assert!(with.ends_with(r#","otro":{}}}"#));
        assert_eq!(
            set(&with, PATH, None).unwrap(),
            r#"{"mcpServers":{"otro":{}}}"#
        );
    }

    #[test]
    fn an_empty_file_gets_a_whole_object() {
        for text in ["", "  \n", "\u{feff}"] {
            assert_eq!(
                get(&set(text, PATH, Some(&entry())).unwrap(), PATH),
                Ok(Some(entry()))
            );
            assert_eq!(set(text, PATH, None).unwrap(), text);
        }
    }

    #[test]
    fn what_it_does_not_understand_it_does_not_touch() {
        for text in [
            "// mis servidores\n{}",
            "{\"a\":1,}",
            "{\"mcpServers\":{ /* nada */ }}",
            "{\"mcpServers\":[]}",
            "{\"mcpServers\":null}",
            "[]",
            "3",
            "{",
            "{\"mcpServers\":{},\"mcpServers\":{}}",
            "{\"mcpServers\":{\"cuadra\":1,\"cuadra\":2}}",
        ] {
            assert_eq!(set(text, PATH, Some(&entry())), None, "{text}");
        }
    }
}
