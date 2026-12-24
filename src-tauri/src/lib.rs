//! Cáscara nativa de Cuadra (escritorio y Android). Solo expone SQL sobre una conexión única y el diálogo de
//! guardado; la lógica de negocio vive en TypeScript (ADR-1).

mod db;
mod save;

use db::{DbError, DbInfo, DbState, JsonRow, OpenDb, RunResult, SeriesResult, Step};
use save::{SaveState, Saving};
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, RunEvent, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

fn lock_error() -> DbError {
    DbError::msg("la conexión SQLite quedó inutilizable")
}

fn with_conn<T>(state: &State<'_, DbState>, f: impl FnOnce(&rusqlite::Connection) -> Result<T, DbError>) -> Result<T, DbError> {
    let guard = state.0.lock().map_err(|_| lock_error())?;
    let db = guard.as_ref().ok_or_else(|| DbError::msg("la base no está abierta (falta db_open)"))?;
    f(&db.conn)
}

/// Abre el libro, o devuelve el que ya está abierto (el webview se recargó).
#[tauri::command(async)]
fn db_open(app: AppHandle, state: State<'_, DbState>) -> Result<DbInfo, DbError> {
    let mut guard = state.0.lock().map_err(|_| lock_error())?;
    let db = match guard.take() {
        Some(db) => {
            db::reset(&db.conn)?;
            db
        }
        None => {
            let path = app.path().app_data_dir().map_err(|e| DbError::msg(e.to_string()))?.join("cuadra.sqlite3");
            OpenDb { conn: db::open_connection(&path)?, path }
        }
    };
    let info = db::info(&db.conn, &db.path.to_string_lossy());
    *guard = Some(db);
    info
}

#[tauri::command(async)]
fn db_all(state: State<'_, DbState>, sql: String, params: Option<Value>) -> Result<Vec<JsonRow>, DbError> {
    with_conn(&state, |c| db::all(c, &sql, &params.unwrap_or(Value::Null)))
}

#[tauri::command(async)]
fn db_run(state: State<'_, DbState>, sql: String, params: Option<Value>) -> Result<RunResult, DbError> {
    with_conn(&state, |c| db::run(c, &sql, &params.unwrap_or(Value::Null)))
}

#[tauri::command(async)]
fn db_run_many(state: State<'_, DbState>, sql: String, rows: Vec<Value>) -> Result<RunResult, DbError> {
    with_conn(&state, |c| db::run_many(c, &sql, &rows))
}

#[tauri::command(async)]
fn db_run_series(state: State<'_, DbState>, steps: Vec<Step>) -> Result<SeriesResult, DbError> {
    with_conn(&state, |c| db::run_series(c, &steps))
}

#[tauri::command(async)]
fn db_exec(state: State<'_, DbState>, sql: String) -> Result<(), DbError> {
    with_conn(&state, |c| db::exec(c, &sql))
}

/// Devuelve los bytes crudos (llegan a JS como ArrayBuffer, sin pasar por JSON).
#[tauri::command(async)]
fn db_export(app: AppHandle, state: State<'_, DbState>) -> Result<Response, DbError> {
    let tmp = app.path().app_cache_dir().map_err(|e| DbError::msg(e.to_string()))?.join("tmp");
    with_conn(&state, |c| db::export(c, &tmp)).map(Response::new)
}

/// Cierra la conexión (checkpoint del WAL). Una nueva llamada a db_open la reabre.
#[tauri::command(async)]
fn db_close(state: State<'_, DbState>) -> Result<(), DbError> {
    state.close()
}

fn saving_error() -> DbError {
    DbError::msg("el guardado quedó inutilizable")
}

/// Diálogo nativo «Guardar como». Devuelve lo que eligió la persona, o `None` si canceló; el contenido llega después,
/// por partes, con `save_chunk`, y no hay archivo hasta `save_end`.
#[tauri::command(async)]
fn save_begin(app: AppHandle, state: State<'_, SaveState>, name: String) -> Result<Option<String>, DbError> {
    let name = safe_name(&name);
    let mut dialog = app.dialog().file().set_title("Guardar").set_file_name(&name);
    if let Some((_, ext)) = name.rsplit_once('.') {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let picked = file.to_string();
    *state.0.lock().map_err(|_| saving_error())? = Some(open_picked(&app, file)?);
    Ok(Some(picked))
}

/// Un trozo, en orden. El cuerpo son los bytes; en Android el puente no admite cuerpos binarios y Tauri los manda como
/// lista JSON.
#[tauri::command(async)]
fn save_chunk(state: State<'_, SaveState>, request: Request<'_>) -> Result<(), DbError> {
    let mut guard = state.0.lock().map_err(|_| saving_error())?;
    let saving = guard.as_mut().ok_or_else(|| DbError::msg("no hay ningún archivo a medio guardar"))?;
    match request.body() {
        InvokeBody::Raw(bytes) => saving.write(bytes),
        InvokeBody::Json(value) => {
            let bytes: Vec<u8> =
                serde_json::from_value(value.clone()).map_err(|_| DbError::msg("el contenido debe ser una lista de bytes"))?;
            saving.write(&bytes)
        }
    }
}

#[tauri::command(async)]
fn save_end(state: State<'_, SaveState>) -> Result<(), DbError> {
    let saving = state.0.lock().map_err(|_| saving_error())?.take();
    saving.ok_or_else(|| DbError::msg("no hay ningún archivo a medio guardar"))?.finish()
}

/// Abandona lo que estuviera a medias.
#[tauri::command(async)]
fn save_cancel(state: State<'_, SaveState>) -> Result<(), DbError> {
    state.0.lock().map_err(|_| saving_error())?.take();
    Ok(())
}

/// Un nombre, nunca una ruta: sin separadores ni caracteres que Windows no admite.
fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '-' } else { c })
        .collect();
    let clean = clean.trim_matches(['.', ' ']);
    if clean.is_empty() { "cuadra".into() } else { clean.into() }
}

#[cfg(desktop)]
fn open_picked(_app: &AppHandle, file: FilePath) -> Result<Saving, DbError> {
    Saving::atomic(&file.into_path().map_err(|e| DbError::msg(e.to_string()))?)
}

/// El selector de Android entrega un `content://` (Descargas, Drive…), que solo se abre a través del sistema.
#[cfg(mobile)]
fn open_picked(app: &AppHandle, file: FilePath) -> Result<Saving, DbError> {
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut options = OpenOptions::new();
    options.write(true).truncate(true);
    Ok(Saving::direct(app.fs().open(file, options)?))
}

/// Sin composición acelerada, WebKitGTK aborta el proceso web en cualquier `document.startViewTransition`
/// (https://bugs.webkit.org/show_bug.cgi?id=324730). Ahí se quita la función antes de que la app navegue: todo lo que la
/// usa pregunta al momento si existe, y las pantallas cambian sin animación.
#[cfg(target_os = "linux")]
const NO_VIEW_TRANSITIONS: &str = "delete Document.prototype.startViewTransition;";

/// Estas variables la apagan. Se sabe antes de abrir la ventana, y la de la composición no se nota en sus ajustes.
#[cfg(target_os = "linux")]
fn breaks_view_transitions(var: impl Fn(&str) -> Option<std::ffi::OsString>) -> bool {
    ["WEBKIT_DISABLE_DMABUF_RENDERER", "WEBKIT_DISABLE_COMPOSITING_MODE"]
        .iter()
        .any(|name| var(name).is_some_and(|value| value != "0"))
}

/// Sin GL (un controlador que falla, una máquina virtual) no hay variable que mirar: lo dice la vista.
#[cfg(target_os = "linux")]
fn drop_view_transitions_without_gl(webview: &tauri::Webview) {
    use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};
    let page = webview.clone();
    let _ = webview.with_webview(move |platform| {
        let settings = WebViewExt::settings(&platform.inner());
        if settings.is_some_and(|s| s.hardware_acceleration_policy() == HardwareAccelerationPolicy::Never) {
            let _ = page.eval(NO_VIEW_TRANSITIONS);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Dos procesos sobre el mismo libro se estorbarían: el segundo solo trae al frente la ventana del primero.
    // Tiene que ser el primer plugin.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build());

    #[cfg(target_os = "linux")]
    let builder = builder.on_page_load(|webview, payload| {
        if payload.event() == tauri::webview::PageLoadEvent::Finished {
            drop_view_transitions_without_gl(webview);
        }
    });
    #[cfg(target_os = "linux")]
    let builder = if breaks_view_transitions(|name| std::env::var_os(name)) {
        builder.plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("sin-transiciones")
                .js_init_script(NO_VIEW_TRANSITIONS)
                .build(),
        )
    } else {
        builder
    };

    // Solo lo usa Rust para escribir en `content://`; la capacidad no da permisos de archivos al webview.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_fs::init());

    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(DbState::default())
        .manage(SaveState::default())
        .invoke_handler(tauri::generate_handler![
            db_open,
            db_all,
            db_run,
            db_run_many,
            db_run_series,
            db_exec,
            db_export,
            db_close,
            save_begin,
            save_chunk,
            save_end,
            save_cancel
        ])
        .build(tauri::generate_context!())
        .expect("no se pudo iniciar Cuadra")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Err(err) = app.state::<DbState>().close() {
                    eprintln!("cuadra: no se pudo cerrar el libro: {}", err.message);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::safe_name;

    #[test]
    fn suggested_names_are_never_paths() {
        assert_eq!(safe_name("cuadra-2026-12-22.cuadra.json"), "cuadra-2026-12-22.cuadra.json");
        assert_eq!(safe_name("../../.bashrc"), "-..-.bashrc");
        assert_eq!(safe_name("Año: 1/2.csv"), "Año- 1-2.csv");
        assert_eq!(safe_name(" .. "), "cuadra");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn view_transitions_are_removed_only_without_acceleration() {
        let with = |set: &[(&str, &str)]| {
            super::breaks_view_transitions(|name| set.iter().find(|(n, _)| *n == name).map(|(_, value)| value.into()))
        };
        assert!(!with(&[]));
        assert!(with(&[("WEBKIT_DISABLE_DMABUF_RENDERER", "1")]));
        assert!(with(&[("WEBKIT_DISABLE_DMABUF_RENDERER", "")]));
        assert!(with(&[("WEBKIT_DISABLE_COMPOSITING_MODE", "1")]));
        assert!(!with(&[("WEBKIT_DISABLE_DMABUF_RENDERER", "0"), ("WEBKIT_DISABLE_COMPOSITING_MODE", "0")]));
        assert!(!with(&[("LIBGL_ALWAYS_SOFTWARE", "1")]));
    }

    /// Una sola versión para la app: package.json manda (tauri.conf.json ya apunta a él).
    #[test]
    fn crate_version_matches_package_json() {
        let pkg: serde_json::Value = serde_json::from_str(include_str!("../../package.json")).unwrap();
        assert_eq!(pkg["version"], env!("CARGO_PKG_VERSION"));
    }
}
