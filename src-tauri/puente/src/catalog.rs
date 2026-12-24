//! El catálogo que viaja dentro del ayudante: las herramientas se pueden leer aunque Cuadra esté cerrada. Lo escribe
//! `pnpm build`; aquí no hay ni un nombre de herramienta.

use crate::client;
use crate::proto::{Ask, Request, DONE};
use serde_json::{Map, Value};

const CATALOG: &str = include_str!("../../../src/core/agent/catalogo.json");

/// Una herramienta, tal como la da la app o el catálogo.
pub struct Offer {
    pub name: String,
    pub title: String,
    pub description: String,
    pub risk: String,
    pub schema: Map<String, Value>,
}

impl Offer {
    fn read(tool: &Value) -> Option<Self> {
        let text = |k: &str| tool[k].as_str().map(str::to_string);
        Some(Self {
            name: text("name")?,
            title: text("title")?,
            description: text("description")?,
            risk: text("risk")?,
            schema: tool["inputSchema"].as_object()?.clone(),
        })
    }
    /// Los datos que admite, con lo que dice cada uno y si hace falta.
    pub fn fields(&self) -> Vec<(&str, &Value, bool)> {
        fields_of(&self.schema)
    }
}

/// Los datos de un esquema de objeto. De otra cosa, ninguno.
pub fn fields_of(schema: &Map<String, Value>) -> Vec<(&str, &Value, bool)> {
    let required: Vec<&str> = schema
        .get("required")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    schema
        .get("properties")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(name, about)| (name.as_str(), about, required.contains(&name.as_str())))
        .collect()
}

/// Todas, sin saber qué permiso hay, ni qué espacios ni qué módulos: la app decide al llamar. `espacio` se puede poner, y
/// ella dice si hace falta.
fn built_in() -> Vec<Offer> {
    let catalog: Value = serde_json::from_str(CATALOG).unwrap_or_default();
    let mut offers: Vec<Offer> = catalog["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Offer::read)
        .collect();
    for offer in &mut offers {
        if let Some(properties) = offer
            .schema
            .get_mut("properties")
            .and_then(Value::as_object_mut)
        {
            properties.insert("espacio".into(), catalog["espacio"].clone());
        }
    }
    offers
}

/// Lo que se ofrece ahora, y si lo dijo la app.
pub async fn offers(request: Request) -> (Vec<Offer>, bool) {
    let answer = client::ask(&Request {
        ask: Ask::Tools,
        ..request
    })
    .await;
    match answer.tools {
        Some(tools) if answer.code == DONE => {
            (tools.iter().filter_map(Offer::read).collect(), true)
        }
        _ => (built_in(), false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalog_travels_inside() {
        let offers = built_in();
        assert!(!offers.is_empty());
        for offer in &offers {
            assert_eq!(offer.schema["type"], "object", "{}", offer.name);
            assert!(offer
                .fields()
                .iter()
                .any(|(name, about, required)| *name == "espacio"
                    && about["description"].is_string()
                    && !required));
        }
    }
}
