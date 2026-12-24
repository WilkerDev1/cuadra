//! El lado de la app del puente con otras IA (ARCHITECTURE.md 3.20). Atiende el enlace local y le pasa cada pregunta,
//! tal cual, a la página, que es quien sabe de claves, permisos y bloqueo (src/core/agent/gateway.ts). Además escribe en
//! los programas la entrada de Cuadra: la página dice cuál; las rutas las pone `cuadra-puente`.

use cuadra_puente::install::{self, Terminal};
use cuadra_puente::programs::{self, Found, Launch, Program, Refusal, Written};
use cuadra_puente::{place, proto, server::Listener};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::{mpsc, watch};

/// Si en este tiempo la página no da señal, el sistema la tiene dormida.
const TO_WAKE: Duration = Duration::from_secs(10);
/// Hay programas que cortan a los 60 s: mejor contestarles antes.
const TO_ANSWER: Duration = Duration::from_secs(45);

#[derive(Clone, Serialize)]
pub struct Incoming {
    id: u64,
    line: String,
}

pub struct Bridge {
    /// La página que atiende. Cambia si se recarga; None hasta que abre el libro.
    page: watch::Sender<Option<Channel<Incoming>>>,
    listening: Mutex<bool>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::UnboundedSender<Option<String>>>>,
}
impl Default for Bridge {
    fn default() -> Self {
        Self {
            page: watch::Sender::new(None),
            listening: Mutex::default(),
            next: AtomicU64::default(),
            waiting: Mutex::default(),
        }
    }
}

/// Le pregunta a la página: primero avisa de que lo tiene (`None`) y luego contesta (`Some`).
async fn ask_page(app: &AppHandle, line: String) -> String {
    let bridge = app.state::<Bridge>();
    let id = bridge.next.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = mpsc::unbounded_channel();
    if let Ok(mut waiting) = bridge.waiting.lock() {
        waiting.insert(id, tx);
    }
    let answer = async {
        let mut page = bridge.page.subscribe();
        let taken = tokio::time::timeout(TO_WAKE, async {
            // Al arrancar, el enlace puede estar antes que el libro.
            let sent = page
                .wait_for(Option::is_some)
                .await
                .ok()?
                .as_ref()?
                .send(Incoming { id, line })
                .ok();
            sent?;
            rx.recv().await
        })
        .await;
        match taken {
            Ok(Some(Some(answer))) => return answer,
            Ok(Some(None)) => {}
            _ => return proto::asleep_line(),
        }
        match tokio::time::timeout(TO_ANSWER, rx.recv()).await {
            Ok(Some(Some(answer))) => answer,
            _ => proto::busy_line(),
        }
    }
    .await;
    if let Ok(mut waiting) = bridge.waiting.lock() {
        waiting.remove(&id);
    }
    answer
}

/// Lo que se le pidió llevaba a una pantalla y se pudo: la ventana viene al frente.
fn bring_forward(app: &AppHandle, asked: &str, answer: &str) {
    let field = |text: &str, at: &str| {
        serde_json::from_str::<serde_json::Value>(text)
            .ok()
            .and_then(|v| v.pointer(at).cloned())
    };
    if field(asked, "/ask/do").is_some_and(|v| v == "open")
        && field(answer, "/code").is_some_and(|v| v == 0)
    {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
}

type Said<T> = Result<T, String>;
fn data_dir(app: &AppHandle) -> Said<PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
fn home(app: &AppHandle) -> Said<PathBuf> {
    app.path().home_dir().map_err(|e| e.to_string())
}

/// La página empieza a atender. El enlace se abre la primera vez: sin ninguna conexión, no hay enlace.
#[tauri::command(async)]
pub fn bridge_listen(
    app: AppHandle,
    bridge: State<'_, Bridge>,
    page: Channel<Incoming>,
) -> Said<()> {
    bridge.page.send_replace(Some(page));
    let mut listening = bridge.listening.lock().map_err(|e| e.to_string())?;
    if *listening {
        return Ok(());
    }
    let dir = data_dir(&app)?;
    // Antes de que nadie lo use: al actualizar la app, la copia del ayudante tiene que ser la nueva.
    if let Err(error) = install::ready(&dir) {
        eprintln!("cuadra: no se pudo poner al día el ayudante: {error}");
    }
    let notes =
        home(&app).and_then(|home| install::refresh_notes(&home, &dir).map_err(|e| e.to_string()));
    if let Err(error) = notes {
        eprintln!("cuadra: no se pudo poner al día la nota de la terminal: {error}");
    }
    let listener = {
        let handle = tauri::async_runtime::handle();
        let _inside = handle.inner().enter();
        Listener::bind(&dir, &app.config().identifier).map_err(|e| e.to_string())?
    };
    *listening = true;
    let handler_app = app.clone();
    tauri::async_runtime::spawn(listener.serve(move |line: String| {
        let app = handler_app.clone();
        async move {
            let answer = ask_page(&app, line.clone()).await;
            bring_forward(&app, &line, &answer);
            answer
        }
    }));
    Ok(())
}

/// `answer: null` avisa de que ya lo tiene. Devuelve si alguien sigue esperando: si no, no hay que contestar.
#[tauri::command]
pub fn bridge_reply(bridge: State<'_, Bridge>, id: u64, answer: Option<String>) -> bool {
    let waiting = bridge.waiting.lock().ok().and_then(|w| w.get(&id).cloned());
    waiting.is_some_and(|tx| tx.send(answer).is_ok())
}

fn launch(app: &AppHandle, key: String, prepare: bool) -> Said<Launch> {
    let dir = data_dir(app)?;
    let command = if prepare {
        install::ready(&dir)
    } else {
        install::helper_path(&dir)
    }
    .map_err(|e| e.to_string())?;
    let link = place::link_in(&dir, &app.config().identifier);
    let standard = place::link_in(&place::standard_data_dir(&home(app)?), place::IDENTIFIER);
    Ok(Launch {
        command,
        key,
        link: (link != standard).then_some(link),
    })
}

#[derive(Serialize)]
pub struct Programs {
    programs: Vec<Found>,
    terminal: Terminal,
}
/// Qué programas hay y qué se escribiría en cada uno. `key` sale tal cual en las líneas: la página la pone tapada.
#[tauri::command(async)]
pub fn bridge_programs(app: AppHandle, key: String) -> Said<Programs> {
    let home = home(&app)?;
    Ok(Programs {
        programs: programs::find(&home, &launch(&app, key, false)?),
        terminal: install::terminal(&home, &data_dir(&app)?, true).map_err(|e| e.to_string())?,
    })
}

/// Lo que se hizo, o por qué no: no es un fallo, es algo que decirle a la persona.
#[derive(Serialize)]
#[serde(untagged)]
pub enum Outcome {
    Written(Written),
    Refused { refused: Refusal },
}
impl From<Result<Written, Refusal>> for Outcome {
    fn from(result: Result<Written, Refusal>) -> Self {
        result.map_or_else(|refused| Self::Refused { refused }, Self::Written)
    }
}
fn program(id: &str) -> Said<Program> {
    Program::from_id(id).ok_or_else(|| format!("no se conoce el programa {id}"))
}

#[tauri::command(async)]
pub fn bridge_connect(app: AppHandle, id: String, key: String) -> Said<Outcome> {
    Ok(programs::connect(&home(&app)?, program(&id)?, &launch(&app, key, true)?).into())
}
#[tauri::command(async)]
pub fn bridge_disconnect(app: AppHandle, id: String) -> Said<Outcome> {
    Ok(programs::disconnect(&home(&app)?, program(&id)?).into())
}
#[tauri::command(async)]
pub fn bridge_connect_terminal(app: AppHandle, key: String) -> Said<Terminal> {
    install::connect_terminal(&home(&app)?, &data_dir(&app)?, &key, true).map_err(|e| e.to_string())
}
#[tauri::command(async)]
pub fn bridge_disconnect_terminal(app: AppHandle) -> Said<()> {
    install::disconnect_terminal(&home(&app)?, &data_dir(&app)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_helper_looks_where_this_app_puts_it() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], place::IDENTIFIER);
    }

    /// El comando y la app se hablan: los dos dicen la misma versión.
    #[test]
    fn helper_version_matches() {
        let helper = include_str!("../puente/Cargo.toml");
        assert!(helper.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
    }
}
