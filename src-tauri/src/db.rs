//! Conexión SQLite única para el escritorio y Android. Recibe el MISMO SQL que el núcleo envía al worker WASM;
//! aquí no hay reglas de negocio (ARCHITECTURE.md 7.3). Las funciones libres trabajan sobre `&Connection`
//! para poder probarlas sin Tauri; `DbState` solo guarda la conexión detrás de un `Mutex`.

use crate::image::Image;
use rusqlite::config::DbConfig;
use rusqlite::limits::Limit;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{Connection, Statement};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Mayor entero que JavaScript representa sin perder precisión (2^53 - 1).
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// Error serializable que llega a JS como `{ message, code }` (code = código extendido de SQLite).
#[derive(Debug, Serialize)]
pub struct DbError {
    pub message: String,
    pub code: Option<i32>,
}

impl DbError {
    pub fn msg(message: impl Into<String>) -> Self {
        DbError { message: message.into(), code: None }
    }
}

impl From<rusqlite::Error> for DbError {
    fn from(err: rusqlite::Error) -> Self {
        let code = match &err {
            rusqlite::Error::SqliteFailure(e, _) => Some(e.extended_code),
            rusqlite::Error::SqlInputError { error, .. } => Some(error.extended_code),
            _ => None,
        };
        // Para los RAISE(ABORT, '<codigo>') de los triggers el mensaje es exactamente el código.
        let message = match &err {
            rusqlite::Error::SqliteFailure(_, Some(m)) => m.clone(),
            rusqlite::Error::SqlInputError { msg, .. } => msg.clone(),
            other => other.to_string(),
        };
        DbError { message, code }
    }
}

impl From<std::io::Error> for DbError {
    fn from(err: std::io::Error) -> Self {
        DbError::msg(err.to_string())
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct DbInfo {
    pub sqlite_version: String,
    pub path: String,
    /// El puente lleva cuerpos binarios. En Android no: allí Tauri los convierte en una lista JSON.
    pub binary_ipc: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct RunResult {
    pub changes: usize,
}

pub type JsonRow = Map<String, Value>;

/// La conexión y su ruta van juntas: o hay libro abierto o no lo hay.
pub struct OpenDb {
    pub conn: Connection,
    pub path: PathBuf,
    /// La imagen que se está recibiendo o está adjunta. Va después de `conn`: se suelta con la conexión ya cerrada.
    image: Option<Image>,
}

impl OpenDb {
    pub fn new(conn: Connection, path: PathBuf) -> Self {
        OpenDb { conn, path, image: None }
    }

    /// El webview se recargó: se deshace su transacción a medias y se suelta lo que hubiera adjuntado.
    pub fn recover(&mut self) -> Result<(), DbError> {
        reset(&self.conn)?;
        self.image_drop()
    }

    pub fn image_begin(&mut self, dir: &Path) -> Result<(), DbError> {
        self.image_drop()?;
        self.image = Some(Image::create(&self.conn, dir)?);
        Ok(())
    }

    pub fn image_write(&mut self, bytes: &[u8]) -> Result<(), DbError> {
        self.image()?.write(bytes)
    }

    pub fn image_attach(&mut self, alias: &str, len: u64) -> Result<(), DbError> {
        let image = self.image.as_mut().ok_or_else(no_image)?;
        image.attach(&self.conn, alias, len)
    }

    /// Desadjunta y borra. Si SQLite no deja desadjuntar, la imagen se queda para intentarlo otra vez.
    pub fn image_drop(&mut self) -> Result<(), DbError> {
        if let Some(image) = self.image.as_mut() {
            image.detach(&self.conn)?;
        }
        self.image = None;
        Ok(())
    }

    fn image(&mut self) -> Result<&mut Image, DbError> {
        self.image.as_mut().ok_or_else(no_image)
    }
}

fn no_image() -> DbError {
    DbError::msg("no hay ninguna imagen a medio recibir")
}

/// Conexión única, abierta de forma perezosa por `db_open`.
#[derive(Default)]
pub struct DbState(pub Mutex<Option<OpenDb>>);

impl DbState {
    /// Pasa el WAL al archivo y cierra. Se puede llamar varias veces (al cerrar desde JS y al salir).
    pub fn close(&self) -> Result<(), DbError> {
        let mut guard = self.0.lock().map_err(|_| DbError::msg("la conexión SQLite quedó inutilizable"))?;
        match guard.take() {
            Some(db) => close_connection(db.conn),
            None => Ok(()),
        }
    }
}

/// Abre (o crea) la base con las pragmas de Cuadra.
pub fn open_connection(path: &Path) -> Result<Connection, DbError> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
        restrict(dir, 0o700)?;
    }
    let conn = Connection::open(path)?;
    // El -wal y el -shm heredan los permisos del archivo principal.
    restrict(path, 0o600)?;
    configure(&conn)?;
    Ok(conn)
}

/// El libro es dinero ajeno a los demás usuarios del equipo: solo lo lee su dueño.
#[cfg(unix)]
pub fn restrict(path: &Path, mode: u32) -> Result<(), DbError> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))?;
    Ok(())
}

/// En Windows la carpeta de datos ya cuelga del perfil del usuario.
#[cfg(not(unix))]
pub fn restrict(_path: &Path, _mode: u32) -> Result<(), DbError> {
    Ok(())
}

#[cfg(test)]
pub fn open_memory() -> Result<Connection, DbError> {
    let conn = Connection::open_in_memory()?;
    configure(&conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> Result<(), DbError> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    // journal_mode devuelve una fila; en memoria queda en "memory" y es correcto.
    conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
    // Con WAL, FULL sincroniza en cada COMMIT: un apagón no se lleva el último movimiento anotado.
    conn.pragma_update(None, "synchronous", "FULL")?;
    conn.busy_timeout(std::time::Duration::from_millis(3000))?;
    // El SQL llega del webview: que no pueda estropear el archivo por dentro ni abrir o escribir otros.
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)?;
    // El núcleo repite las mismas consultas: prepararlas una vez.
    conn.set_prepared_statement_cache_capacity(128);
    Ok(())
}

/// Si el webview se recargó a mitad de una transacción, su BEGIN sigue abierto: se deshace.
pub fn reset(conn: &Connection) -> Result<(), DbError> {
    if !conn.is_autocommit() {
        conn.execute_batch("ROLLBACK")?;
    }
    Ok(())
}

pub fn info(conn: &Connection, path: &str) -> Result<DbInfo, DbError> {
    let sqlite_version: String = conn.query_row("SELECT sqlite_version()", [], |r| r.get(0))?;
    Ok(DbInfo { sqlite_version, path: path.to_string(), binary_ipc: !cfg!(target_os = "android") })
}

/// Un BLOB cruza el puente como `{ "$blob": "<base64>" }`. Como lista de números, serde_json gasta 32 bytes por
/// cada byte: una foto de 8 MB pedía 256 MB.
const BLOB_KEY: &str = "$blob";
const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = u32::from(chunk[0]) << 16
            | u32::from(chunk.get(1).copied().unwrap_or(0)) << 8
            | u32::from(chunk.get(2).copied().unwrap_or(0));
        for i in 0..4 {
            let sextet = (n >> (18 - 6 * i)) as usize & 63;
            out.push(if i <= chunk.len() { BASE64[sextet] as char } else { '=' });
        }
    }
    out
}

/// Solo la forma que produce el núcleo: con relleno y sin espacios. Cualquier otra cosa es None.
pub fn base64_decode(text: &str) -> Option<Vec<u8>> {
    const INVALID: u8 = 0xff;
    let mut value = [INVALID; 256];
    for (i, c) in BASE64.iter().enumerate() {
        value[usize::from(*c)] = i as u8;
    }
    let body = text.trim_end_matches('=').as_bytes();
    if !text.len().is_multiple_of(4) || text.len() - body.len() > 2 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    for chunk in body.chunks(4) {
        let mut n = 0u32;
        for (i, c) in chunk.iter().enumerate() {
            let sextet = value[usize::from(*c)];
            if sextet == INVALID {
                return None;
            }
            n |= u32::from(sextet) << (18 - 6 * i);
        }
        out.extend_from_slice(&n.to_be_bytes()[1..chunk.len()]);
    }
    Some(out)
}

/// Parámetro JSON → valor SQLite. number entero → INTEGER, otro number → REAL, `{ $blob }` → BLOB.
pub fn to_sql_value(v: &Value) -> Result<SqlValue, DbError> {
    Ok(match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if n.is_u64() {
                // Caer a REAL cambiaría la cifra sin avisar.
                return Err(DbError::msg(format!("entero fuera de rango: {n}")));
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                return Err(DbError::msg(format!("número fuera de rango: {n}")));
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Object(map) => {
            let text = map.get(BLOB_KEY).filter(|_| map.len() == 1).and_then(Value::as_str);
            let bytes = text.and_then(base64_decode).ok_or_else(|| DbError::msg("un parámetro de tipo objeto debe ser un BLOB en base64"))?;
            SqlValue::Blob(bytes)
        }
        Value::Array(_) => return Err(DbError::msg("parámetro de tipo arreglo no soportado")),
    })
}

/// Valor SQLite → JSON. Un entero que JS redondearía es un error, como en `node:sqlite`.
pub fn from_value_ref(v: ValueRef<'_>) -> Result<Value, DbError> {
    Ok(match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&i) => {
            return Err(DbError::msg(format!("entero fuera de rango: {i}")));
        }
        ValueRef::Integer(i) => Value::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Object(Map::from_iter([(BLOB_KEY.to_string(), Value::String(base64_encode(b)))])),
    })
}

/// Enlaza posicionales (array) o con nombre (objeto, con o sin prefijo `:`/`@`/`$`).
fn bind(stmt: &mut Statement<'_>, params: &Value) -> Result<(), DbError> {
    // La sentencia se reutiliza: un parámetro que falte es NULL, no el de la vez anterior.
    stmt.clear_bindings();
    match params {
        Value::Null => Ok(()),
        Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                stmt.raw_bind_parameter(i + 1, to_sql_value(item)?)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            for (name, item) in map {
                let bare = name.trim_start_matches([':', '@', '$']);
                let index = [":", "@", "$"]
                    .iter()
                    .find_map(|prefix| {
                        stmt.parameter_index(&format!("{prefix}{bare}")).ok().flatten()
                    })
                    .ok_or_else(|| DbError::msg(format!("parámetro con nombre desconocido: {name}")))?;
                stmt.raw_bind_parameter(index, to_sql_value(item)?)?;
            }
            Ok(())
        }
        _ => Err(DbError::msg("los parámetros deben ser un arreglo o un objeto")),
    }
}

pub fn all(conn: &Connection, sql: &str, params: &Value) -> Result<Vec<JsonRow>, DbError> {
    let mut stmt = conn.prepare_cached(sql)?;
    bind(&mut stmt, params)?;
    let names: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
    let mut rows = stmt.raw_query();
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut map = JsonRow::new();
        for (i, name) in names.iter().enumerate() {
            map.insert(name.clone(), from_value_ref(row.get_ref(i)?)?);
        }
        out.push(map);
    }
    Ok(out)
}

pub fn run(conn: &Connection, sql: &str, params: &Value) -> Result<RunResult, DbError> {
    let mut stmt = conn.prepare_cached(sql)?;
    bind(&mut stmt, params)?;
    let changes = stmt.raw_execute()?;
    Ok(RunResult { changes })
}

/// O se aplica todo lo de `f` o nada, dentro o fuera de una transacción.
fn atomic<T>(conn: &Connection, f: impl FnOnce() -> Result<T, DbError>) -> Result<T, DbError> {
    conn.execute_batch("SAVEPOINT cuadra_atomic")?;
    match f() {
        Ok(value) => {
            conn.execute_batch("RELEASE cuadra_atomic")?;
            Ok(value)
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK TO cuadra_atomic; RELEASE cuadra_atomic");
            Err(err)
        }
    }
}

/// La misma sentencia con muchas filas de parámetros, atómica.
pub fn run_many(conn: &Connection, sql: &str, rows: &[Value]) -> Result<RunResult, DbError> {
    atomic(conn, || {
        let mut stmt = conn.prepare_cached(sql)?;
        let mut changes = 0;
        for params in rows {
            bind(&mut stmt, params)?;
            changes += stmt.raw_execute()?;
        }
        Ok(RunResult { changes })
    })
}

#[derive(Debug, Deserialize)]
pub struct Step {
    pub sql: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SeriesResult {
    pub changes: Vec<usize>,
}

/// Sentencias distintas en orden y en una sola llamada, atómicas.
pub fn run_series(conn: &Connection, steps: &[Step]) -> Result<SeriesResult, DbError> {
    atomic(conn, || {
        let changes = steps.iter().map(|s| run(conn, &s.sql, &s.params).map(|r| r.changes)).collect::<Result<_, _>>()?;
        Ok(SeriesResult { changes })
    })
}

/// Varias sentencias sin parámetros (migraciones, BEGIN IMMEDIATE, COMMIT, ROLLBACK).
pub fn exec(conn: &Connection, sql: &str) -> Result<(), DbError> {
    conn.execute_batch(sql)?;
    Ok(())
}

/// Archivo SQLite completo: VACUUM INTO a un temporal y lectura.
pub fn export(conn: &Connection, tmp_dir: &Path) -> Result<Vec<u8>, DbError> {
    std::fs::create_dir_all(tmp_dir)?;
    restrict(tmp_dir, 0o700)?;
    let target = tmp_dir.join(format!("cuadra-export-{}.sqlite3", std::process::id()));
    // VACUUM INTO falla si el destino existe (un cierre brusco pudo dejarlo).
    let _ = std::fs::remove_file(&target);
    // VACUUM adjunta el destino por dentro: el límite se abre solo aquí.
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 1)?;
    let result = conn
        .execute("VACUUM INTO ?1", [target.to_string_lossy()])
        .map_err(DbError::from)
        .and_then(|_| std::fs::read(&target).map_err(DbError::from));
    let _ = conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0);
    let _ = std::fs::remove_file(&target);
    result
}

/// Pasa el WAL al archivo principal y cierra, así la copia de un solo archivo está completa. Si el checkpoint
/// falla no se pierde nada: el WAL queda en disco y se aplica al volver a abrir.
pub fn close_connection(conn: Connection) -> Result<(), DbError> {
    reset(&conn)?;
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    conn.close().map_err(|(_, err)| err.into())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    /// Las migraciones de la web, en orden y desde su carpeta: las nuevas también pasan por esta conexión endurecida.
    pub fn migrate(conn: &Connection) {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/data/migrations");
        let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
        files.retain(|p| p.extension().is_some_and(|x| x == "sql"));
        files.sort();
        assert!(files.len() >= 2, "no se encontraron las migraciones en {dir}");
        // Las que ya estén puestas no se repiten; la versión queda escrita como la deja el runner de la web.
        let done: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        for (version, file) in files.iter().enumerate().skip(done as usize) {
            exec(conn, "BEGIN IMMEDIATE").unwrap();
            exec(conn, &std::fs::read_to_string(file).unwrap()).unwrap_or_else(|e| panic!("{}: {}", file.display(), e.message));
            exec(conn, &format!("PRAGMA user_version = {}", version + 1)).unwrap();
            exec(conn, "COMMIT").unwrap();
        }
    }

    fn migrated() -> Connection {
        let conn = open_memory().expect("open");
        migrate(&conn);
        conn
    }

    #[test]
    fn migration_creates_schema_and_sqlite_is_recent() {
        let conn = migrated();
        let i = info(&conn, ":memory:").unwrap();
        assert!(i.sqlite_version.starts_with("3."), "{}", i.sqlite_version);
        let rows = all(&conn, "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'", &Value::Null).unwrap();
        assert!(rows[0]["n"].as_i64().unwrap() > 5);
        let fk = all(&conn, "PRAGMA foreign_keys", &Value::Null).unwrap();
        assert_eq!(fk[0]["foreign_keys"], json!(1));
    }

    #[test]
    fn insert_and_read_back() {
        let conn = migrated();
        let tables = all(&conn, "SELECT name FROM sqlite_master WHERE type='table' AND name='workspaces'", &Value::Null).unwrap();
        assert_eq!(tables.len(), 1, "se espera la tabla workspaces");
        let cols = all(&conn, "SELECT name, \"notnull\" AS nn, dflt_value FROM pragma_table_info('workspaces')", &Value::Null).unwrap();
        // Rellena solo las columnas NOT NULL sin valor por defecto, con texto, para no depender del esquema exacto.
        let required: Vec<&str> = cols
            .iter()
            .filter(|c| c["nn"] == json!(1) && c["dflt_value"].is_null())
            .map(|c| c["name"].as_str().unwrap())
            .collect();
        let sql = format!(
            "INSERT INTO workspaces ({}) VALUES ({})",
            required.join(", "),
            required.iter().map(|_| "?").collect::<Vec<_>>().join(", ")
        );
        let params = Value::Array(required.iter().map(|n| fill(&conn, n)).collect());
        let res = run(&conn, &sql, &params);
        let res = res.unwrap_or_else(|e| panic!("insert falló: {} ({:?}) sql={sql}", e.message, e.code));
        assert_eq!(res, RunResult { changes: 1 });
        let back = all(&conn, "SELECT count(*) AS n FROM workspaces", &Value::Null).unwrap();
        assert_eq!(back[0]["n"], json!(1));
    }

    /// Valor de prueba según el nombre de la columna (el esquema puede cambiar sin romper la prueba).
    fn fill(_conn: &Connection, name: &str) -> Value {
        match name {
            n if n.ends_with("_at") => json!("2026-01-01T00:00:00.000Z"),
            n if n.contains("version") || n.ends_with("_minor") || n == "decimals" => json!(1),
            "currency" => json!("DOP"),
            _ => json!(format!("valor-{name}")),
        }
    }

    #[test]
    fn typed_values_round_trip() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (i INTEGER, r REAL, s TEXT, b BLOB, n)").unwrap();
        let big: i64 = 9_007_199_254_740_991;
        run(&conn, "INSERT INTO t VALUES (?, ?, ?, ?, ?)", &json!([big, 1.5, "ñandú", {"$blob": "AAH/"}, null])).unwrap();
        let rows = all(&conn, "SELECT * FROM t", &Value::Null).unwrap();
        assert_eq!(rows[0]["i"], json!(big));
        assert_eq!(rows[0]["r"], json!(1.5));
        assert_eq!(rows[0]["s"], json!("ñandú"));
        assert_eq!(rows[0]["b"], json!({"$blob": "AAH/"}));
        assert_eq!(rows[0]["n"], Value::Null);
    }

    #[test]
    fn blobs_cross_the_bridge_byte_by_byte() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (b BLOB)").unwrap();
        for size in [0, 1, 2, 3, 4, 255, 256, 257, 70_001] {
            let bytes: Vec<u8> = (0..size).map(|i: u32| (i * 31 % 256) as u8).collect();
            run(&conn, "DELETE FROM t", &Value::Null).unwrap();
            run(&conn, "INSERT INTO t VALUES (?)", &json!([{"$blob": base64_encode(&bytes)}])).unwrap();
            let stored: Vec<u8> = conn.query_row("SELECT b FROM t", [], |r| r.get(0)).unwrap();
            assert_eq!(stored, bytes, "{size} bytes al escribir");
            let row = &all(&conn, "SELECT b FROM t", &Value::Null).unwrap()[0];
            assert_eq!(base64_decode(row["b"]["$blob"].as_str().unwrap()).unwrap(), bytes, "{size} bytes al leer");
        }
        for bad in [json!({"$blob": "AAH"}), json!({"$blob": "A==="}), json!({"$blob": "AA*/"}), json!({"$blob": 1}), json!({"x": "AAH/"}), json!([1, 2])] {
            assert!(run(&conn, "INSERT INTO t VALUES (?)", &json!([bad])).is_err(), "{bad} no es un BLOB");
        }
    }

    #[test]
    fn named_params_work_with_and_without_prefix() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (a, b)").unwrap();
        run(&conn, "INSERT INTO t VALUES (:a, @b)", &json!({"a": 1, ":b": 2})).unwrap();
        let rows = all(&conn, "SELECT a, b FROM t WHERE a = $x", &json!({"x": 1})).unwrap();
        assert_eq!(rows[0]["b"], json!(2));
    }

    #[test]
    fn run_many_is_atomic() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)").unwrap();
        let ok = run_many(&conn, "INSERT INTO t VALUES (?, ?)", &[json!([1, "a"]), json!([2, "b"])]).unwrap();
        assert_eq!(ok.changes, 2);
        let err = run_many(&conn, "INSERT INTO t VALUES (?, ?)", &[json!([3, "c"]), json!([3, "dup"])]).unwrap_err();
        assert!(err.code.is_some());
        let n = all(&conn, "SELECT count(*) AS n FROM t", &Value::Null).unwrap();
        assert_eq!(n[0]["n"], json!(2), "la fila 3 debe haberse deshecho");
    }

    /// Lo que hace `compose` (src/core/compose.ts): ensayar de verdad y deshacerlo, con pasos dentro que también se deshacen solos.
    #[test]
    fn a_rehearsal_is_undone_inside_the_transaction() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t VALUES (1, 'antes')").unwrap();
        let go = |sql: &str| run(&conn, sql, &Value::Null).unwrap();
        let rows = || all(&conn, "SELECT v FROM t ORDER BY id", &Value::Null).unwrap().iter().map(|r| r["v"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        // Dos veces: las sentencias quedan preparadas de una a otra.
        for _ in 0..2 {
            exec(&conn, "BEGIN IMMEDIATE").unwrap();
            go("SAVEPOINT cuadra_compose");
            go("SAVEPOINT cuadra_step");
            run_many(&conn, "INSERT INTO t VALUES (?, ?)", &[json!([2, "b"]), json!([3, "c"])]).unwrap();
            go("RELEASE cuadra_step");
            go("SAVEPOINT cuadra_step");
            go("UPDATE t SET v = 'mal'");
            go("ROLLBACK TO cuadra_step");
            go("RELEASE cuadra_step");
            assert_eq!(rows(), ["antes", "b", "c"]);
            go("ROLLBACK TO cuadra_compose");
            assert_eq!(rows(), ["antes"]);
            exec(&conn, "ROLLBACK").unwrap();
        }
        assert_eq!(rows(), ["antes"]);
    }

    #[test]
    fn run_series_is_ordered_and_atomic() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)").unwrap();
        let steps = |v: Value| serde_json::from_value::<Vec<Step>>(v).unwrap();
        let ok = run_series(
            &conn,
            &steps(json!([
                {"sql": "INSERT INTO t VALUES (?, ?)", "params": [1, "a"]},
                {"sql": "INSERT INTO t VALUES (?, ?)", "params": [2]},
                {"sql": "UPDATE t SET v = 'z'"}
            ])),
        );
        assert!(ok.is_ok());
        assert_eq!(ok.unwrap().changes, vec![1, 1, 2]);
        run_series(&conn, &steps(json!([{"sql": "DELETE FROM t"}, {"sql": "INSERT INTO t VALUES (1, 'a')"}, {"sql": "INSERT INTO t VALUES (1, 'b')"}])))
            .unwrap_err();
        assert_eq!(all(&conn, "SELECT count(*) AS n FROM t", &Value::Null).unwrap()[0]["n"], json!(2));
    }

    #[test]
    fn a_reused_statement_does_not_remember_old_params() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (a, b)").unwrap();
        run(&conn, "INSERT INTO t VALUES (:a, :b)", &json!({"a": 1, "b": 2})).unwrap();
        run(&conn, "INSERT INTO t VALUES (:a, :b)", &json!({"a": 3})).unwrap();
        assert_eq!(all(&conn, "SELECT b FROM t WHERE a = 3", &Value::Null).unwrap()[0]["b"], Value::Null);
    }

    #[test]
    fn explicit_transaction_rolls_back() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (v)").unwrap();
        exec(&conn, "BEGIN IMMEDIATE").unwrap();
        run(&conn, "INSERT INTO t VALUES (1)", &Value::Null).unwrap();
        exec(&conn, "ROLLBACK").unwrap();
        assert_eq!(all(&conn, "SELECT count(*) AS n FROM t", &Value::Null).unwrap()[0]["n"], json!(0));
    }

    #[test]
    fn errors_carry_message_and_code() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (id INTEGER PRIMARY KEY)").unwrap();
        run(&conn, "INSERT INTO t VALUES (1)", &Value::Null).unwrap();
        let err = run(&conn, "INSERT INTO t VALUES (1)", &Value::Null).unwrap_err();
        assert_eq!(err.code, Some(1555)); // SQLITE_CONSTRAINT_PRIMARYKEY
        let syntax = all(&conn, "SELEC 1", &Value::Null).unwrap_err();
        assert!(syntax.code.is_some());
    }

    #[test]
    fn trigger_raise_message_is_the_bare_code() {
        let conn = open_memory().unwrap();
        exec(
            &conn,
            "CREATE TABLE t (id); CREATE TRIGGER no_del BEFORE DELETE ON t BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END; INSERT INTO t VALUES (1);",
        )
        .unwrap();
        let err = run(&conn, "DELETE FROM t", &Value::Null).unwrap_err();
        assert_eq!(err.message, "delete_forbidden");
    }

    #[test]
    fn export_returns_a_sqlite_file_that_reopens() {
        let dir = std::env::temp_dir().join("cuadra-rs-test");
        let path = dir.join(format!("src-{}.sqlite3", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let conn = open_connection(&path).unwrap();
        migrate(&conn);
        run(&conn, "CREATE TABLE extra (v)", &Value::Null).unwrap();
        let bytes = export(&conn, &dir).unwrap();
        assert!(bytes.starts_with(b"SQLite format 3\0"));
        let copy = dir.join(format!("copy-{}.sqlite3", std::process::id()));
        std::fs::write(&copy, &bytes).unwrap();
        let reopened = open_connection(&copy).unwrap();
        let n = all(&reopened, "SELECT count(*) AS n FROM sqlite_master WHERE name = 'extra'", &Value::Null).unwrap();
        assert_eq!(n[0]["n"], json!(1));
        close_connection(conn).unwrap();
        drop(reopened);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn wal_is_enabled_on_files() {
        let dir = std::env::temp_dir().join("cuadra-rs-wal");
        let path = dir.join(format!("w-{}.sqlite3", std::process::id()));
        let conn = open_connection(&path).unwrap();
        let mode = all(&conn, "PRAGMA journal_mode", &Value::Null).unwrap();
        assert_eq!(mode[0]["journal_mode"], json!("wal"));
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cuadra-rs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn close_leaves_a_single_complete_file() {
        let dir = temp_dir("close");
        let path = dir.join("cuadra.sqlite3");
        let conn = open_connection(&path).unwrap();
        exec(&conn, "CREATE TABLE t (v); INSERT INTO t VALUES (7)").unwrap();
        assert!(dir.join("cuadra.sqlite3-wal").exists());
        let state = DbState(Mutex::new(Some(OpenDb::new(conn, path.clone()))));
        state.close().unwrap();
        state.close().unwrap();
        assert!(!dir.join("cuadra.sqlite3-wal").exists());
        let again = open_connection(&path).unwrap();
        assert_eq!(all(&again, "SELECT v FROM t", &Value::Null).unwrap()[0]["v"], json!(7));
        drop(again);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_transaction_left_open_by_a_reload_is_rolled_back() {
        let conn = open_memory().unwrap();
        exec(&conn, "CREATE TABLE t (v)").unwrap();
        exec(&conn, "BEGIN IMMEDIATE; INSERT INTO t VALUES (1)").unwrap();
        reset(&conn).unwrap();
        reset(&conn).unwrap();
        assert_eq!(all(&conn, "SELECT count(*) AS n FROM t", &Value::Null).unwrap()[0]["n"], json!(0));
        exec(&conn, "BEGIN IMMEDIATE; COMMIT").unwrap();
    }

    #[test]
    fn webview_sql_cannot_reach_other_files() {
        let dir = temp_dir("attach");
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open_memory().unwrap();
        for sql in ["ATTACH DATABASE '{}' AS x", "VACUUM INTO '{}'"] {
            let target = dir.join("otro.sqlite3");
            assert!(exec(&conn, &sql.replace("{}", &target.to_string_lossy())).is_err(), "{sql}");
            assert!(!target.exists(), "{sql}");
        }
        export(&conn, &dir).unwrap();
        assert!(exec(&conn, "ATTACH DATABASE ':memory:' AS x").is_err(), "export debe volver a cerrar el límite");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn integers_never_lose_precision_in_silence() {
        let conn = open_memory().unwrap();
        assert!(run(&conn, "SELECT ?", &json!([u64::MAX])).is_err());
        assert!(all(&conn, "SELECT 9007199254740992 AS n", &Value::Null).is_err());
        let ok = all(&conn, "SELECT -9007199254740991 AS n", &Value::Null).unwrap();
        assert_eq!(ok[0]["n"], json!(-9_007_199_254_740_991_i64));
    }

    #[cfg(unix)]
    #[test]
    fn only_the_owner_can_read_the_book() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("mode");
        let path = dir.join("cuadra.sqlite3");
        let conn = open_connection(&path).unwrap();
        exec(&conn, "CREATE TABLE t (v)").unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&path), 0o600);
        assert_eq!(mode(&dir.join("cuadra.sqlite3-wal")), 0o600);
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
