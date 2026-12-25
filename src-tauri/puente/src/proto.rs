//! Lo que cruza el enlace: una línea JSON de ida y una de vuelta por conexión. La forma es la de `GateRequest` y
//! `GateAnswer` (src/core/agent/gateway.ts), que es quien contesta.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const VERSION: u32 = 1;
/// Un pedido es corto, y se lee antes de saber de quién es; una respuesta trae como mucho 20 000 caracteres más la lista
/// de herramientas.
pub const MAX_REQUEST: u64 = 64 * 1024;
pub const MAX_ANSWER: u64 = 4 * 1024 * 1024;

// Con qué termina el comando. La tabla entera está en gateway.ts (`EXIT`); aquí, los que pone o mira el puente.
pub const DONE: u8 = 0;
/// Quedó en propuesta: NO está anotado.
pub const PROPOSED: u8 = 6;
/// Cambió desde el ensayo: no se guardó nada.
pub const CHANGED: u8 = 8;
pub const FAILED: u8 = 1;
pub const MISSPELT: u8 = 2;
pub const CLOSED: u8 = 3;
pub const DENIED: u8 = 5;
pub const MISSING: u8 = 7;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Face {
    Mcp,
    Cli,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Rehearse,
    Do,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Ask {
    Status,
    Tools,
    Call {
        tool: String,
        input: Value,
        /// Sin decirlo, la app hace lo que se pida por el protocolo y solo consulta por la terminal.
        #[serde(skip_serializing_if = "Option::is_none")]
        mode: Option<Mode>,
        /// El `visto` de un ensayo: si ya no sale lo mismo, no se guarda.
        #[serde(skip_serializing_if = "Option::is_none")]
        seen: Option<String>,
    },
    Open {
        screen: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        space: Option<String>,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct Request {
    pub v: u32,
    pub key: String,
    pub face: Face,
    pub client: Option<String>,
    pub ask: Ask,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Answer {
    pub code: u8,
    pub text: String,
    #[serde(default)]
    pub tools: Option<Vec<Value>>,
}

/// Una respuesta que pone el puente cuando la app no puede: con la misma forma que las suyas.
pub fn refusal(code: u8, error: &str, message: &str) -> Answer {
    Answer {
        code,
        text: json!({ "error": error, "mensaje": message }).to_string(),
        tools: None,
    }
}
pub fn refusal_line(code: u8, error: &str, message: &str) -> String {
    json!({ "code": code, "text": refusal(code, error, message).text }).to_string()
}

pub fn closed() -> Answer {
    refusal(
        CLOSED,
        "cerrada",
        "Cuadra está cerrada. Abre Cuadra y vuelve a pedirlo.",
    )
}
/// El sistema durmió la ventana: hay app, pero no contesta.
pub fn asleep_line() -> String {
    refusal_line(
        CLOSED,
        "dormida",
        "Cuadra no contesta. Trae Cuadra al frente y vuelve a pedirlo.",
    )
}
pub fn busy_line() -> String {
    refusal_line(
        FAILED,
        "ocupada",
        "Cuadra está ocupada con otra cosa. Vuelve a pedirlo en un momento.",
    )
}
