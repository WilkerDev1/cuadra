//! La imagen de un libro armado aparte: llega por partes desde el webview, se guarda en un temporal que solo lee su
//! dueño y se adjunta de solo lectura, para que SQLite copie las tablas sin que las filas pasen por el puente. El
//! webview no elige ninguna ruta.

use crate::db::{restrict, DbError};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use rusqlite::limits::Limit;
use rusqlite::Connection;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// Por él se reconocen los que dejó una app que murió a medias.
const PREFIX: &str = "cuadra-image-";
/// Ningún libro de ejemplo se acerca. El tope es para que el webview no llene el disco.
const MAX_BYTES: u64 = 256 * 1024 * 1024;
/// Lo que no se escapa en la ruta de un `file:`.
const URI_PATH: &AsciiSet = &NON_ALPHANUMERIC.remove(b'/').remove(b':').remove(b'.').remove(b'-').remove(b'_').remove(b'~');

pub struct Image {
    path: PathBuf,
    /// Abierto mientras llegan las partes.
    file: Option<File>,
    len: u64,
    /// Con nombre, ya está adjunta.
    alias: Option<String>,
}

impl Drop for Image {
    fn drop(&mut self) {
        self.file = None;
        let _ = std::fs::remove_file(&self.path);
    }
}

impl Image {
    /// Un temporal nuevo, con un nombre que no se puede adivinar (el azar es el de SQLite, sembrado por el sistema).
    pub fn create(conn: &Connection, dir: &Path) -> Result<Image, DbError> {
        std::fs::create_dir_all(dir)?;
        restrict(dir, 0o700)?;
        let random: String = conn.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
        let path = dir.join(format!("{PREFIX}{random}.sqlite3"));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path)?;
        Ok(Image { path, file: Some(file), len: 0, alias: None })
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<(), DbError> {
        let file = self.file.as_mut().ok_or_else(|| DbError::msg("la imagen ya no admite partes"))?;
        self.len += bytes.len() as u64;
        if self.len > MAX_BYTES {
            return Err(DbError::msg("la imagen es demasiado grande"));
        }
        file.write_all(bytes)?;
        Ok(())
    }

    /// Adjunta lo recibido bajo `alias` si es un libro entero de esta versión. `len`: lo que dice haber mandado.
    /// Si falla, no queda nada adjunto.
    pub fn attach(&mut self, conn: &Connection, alias: &str, len: u64) -> Result<(), DbError> {
        check_alias(alias)?;
        if self.alias.is_some() || self.file.take().is_none() {
            return Err(DbError::msg("la imagen ya se había cerrado"));
        }
        if !conn.is_autocommit() {
            return Err(DbError::msg("no se adjunta una imagen dentro de una transacción"));
        }
        if len != self.len {
            return Err(DbError::msg(format!("la imagen llegó incompleta: {} de {len} bytes", self.len)));
        }
        check_header(&self.path)?;
        // El webview no puede adjuntar nada: el límite se abre solo para esta sentencia.
        conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 1)?;
        // `immutable`: de solo lectura y sin diario. Con WAL, escribir en dos archivos no sería atómico entre ellos.
        let attached = conn.execute(&format!("ATTACH DATABASE ?1 AS {alias}"), [read_only_uri(&self.path)?]);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0);
        // El mensaje de SQLite trae la ruta privada del temporal: no sale de aquí.
        attached.map_err(|err| DbError { message: "no se pudo abrir la imagen".into(), ..DbError::from(err) })?;
        self.alias = Some(alias.to_string());
        if let Err(err) = check_book(conn, alias) {
            self.detach(conn)?;
            return Err(err);
        }
        // Abierta ya, el nombre sobra: en Unix se borra ahora y ni una muerte a medias la deja en el disco.
        #[cfg(unix)]
        std::fs::remove_file(&self.path)?;
        Ok(())
    }

    /// Desadjunta si hacía falta. El archivo se borra al soltar la imagen.
    pub fn detach(&mut self, conn: &Connection) -> Result<(), DbError> {
        if let Some(alias) = self.alias.as_deref() {
            conn.flush_prepared_statement_cache();
            conn.execute_batch(&format!("DETACH DATABASE {alias}"))?;
            self.alias = None;
        }
        Ok(())
    }
}

/// Borra lo que dejara una app que murió con una imagen a medias.
pub fn sweep(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(PREFIX) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Va escrito tal cual en el SQL: solo un identificador, y nunca los de SQLite.
fn check_alias(alias: &str) -> Result<(), DbError> {
    let mut chars = alias.chars();
    let ok = chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && alias.len() <= 32
        && !matches!(alias, "main" | "temp");
    if ok { Ok(()) } else { Err(DbError::msg(format!("alias de base inválido: {alias}"))) }
}

fn check_header(path: &Path) -> Result<(), DbError> {
    let mut magic = [0u8; 16];
    let read = File::open(path)?.read_exact(&mut magic);
    if read.is_err() || &magic != b"SQLite format 3\0" {
        return Err(DbError::msg("lo recibido no es una base de SQLite"));
    }
    Ok(())
}

fn check_book(conn: &Connection, alias: &str) -> Result<(), DbError> {
    let version = |schema: &str| conn.query_row(&format!("PRAGMA {schema}.user_version"), [], |r| r.get::<_, i64>(0));
    let (theirs, ours) = (version(alias)?, version("main")?);
    if theirs != ours {
        return Err(DbError::msg(format!("la imagen es de la versión {theirs} del libro y aquí va la {ours}")));
    }
    let check: String = conn.query_row(&format!("PRAGMA {alias}.quick_check(1)"), [], |r| r.get(0))?;
    if check != "ok" {
        return Err(DbError::msg(format!("la imagen está dañada: {check}")));
    }
    Ok(())
}

fn read_only_uri(path: &Path) -> Result<String, DbError> {
    let text = path.to_str().ok_or_else(|| DbError::msg("la ruta del temporal no se puede escribir"))?.replace('\\', "/");
    // En Windows, «C:/…» va detrás de una barra.
    let root = if text.starts_with('/') { "" } else { "/" };
    Ok(format!("file:{root}{}?immutable=1", utf8_percent_encode(&text, URI_PATH)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, tests::migrate, OpenDb};
    use serde_json::{json, Value};

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cuadra-rs-img-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Un libro abierto como en la app, con las migraciones de verdad.
    fn open(dir: &Path) -> OpenDb {
        let path = dir.join("cuadra.sqlite3");
        let conn = db::open_connection(&path).unwrap();
        migrate(&conn);
        OpenDb::new(conn, path)
    }

    /// La imagen que armaría el constructor: otra base con el mismo esquema y algo que copiar.
    fn book(dir: &Path, extra: &str) -> Vec<u8> {
        let conn = db::open_memory().unwrap();
        migrate(&conn);
        db::exec(&conn, "CREATE TABLE copiar (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO copiar VALUES (1, 'a'), (2, 'b')").unwrap();
        if !extra.is_empty() {
            db::exec(&conn, extra).unwrap();
        }
        db::export(&conn, &dir.join("export")).unwrap()
    }

    fn files(dir: &Path) -> usize {
        std::fs::read_dir(dir).map_or(0, |d| d.count())
    }

    fn count(open: &OpenDb, sql: &str) -> i64 {
        open.conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    /// Manda la imagen en trozos y la adjunta, como el driver.
    fn send(open: &mut OpenDb, dir: &Path, bytes: &[u8], len: usize) -> Result<(), DbError> {
        open.image_begin(dir)?;
        for part in bytes.chunks(64 * 1024) {
            open.image_write(part)?;
        }
        open.image_attach("demo_src", len as u64)
    }

    /// Adjuntada o no, la conexión queda como antes: sin temporales, sin bases de más y sin poder adjuntar.
    fn assert_clean(open: &OpenDb, tmp: &Path) {
        assert_eq!(files(tmp), 0, "quedaron temporales");
        assert_eq!(count(open, "SELECT count(*) FROM pragma_database_list WHERE name <> 'temp'"), 1);
        assert!(open.conn.execute_batch("ATTACH DATABASE ':memory:' AS x").is_err(), "el límite quedó abierto");
    }

    #[test]
    fn the_image_is_copied_inside_one_transaction_and_leaves_nothing() {
        let dir = temp("copy");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        db::exec(&open.conn, "CREATE TABLE copiar (id INTEGER PRIMARY KEY, v TEXT)").unwrap();
        let bytes = book(&dir, "");
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        // Los demás siguen sin poder adjuntar mientras tanto.
        assert!(db::exec(&open.conn, "ATTACH DATABASE ':memory:' AS otra").is_err());
        db::exec(&open.conn, "BEGIN IMMEDIATE").unwrap();
        db::run(&open.conn, "INSERT INTO main.copiar SELECT * FROM demo_src.copiar", &Value::Null).unwrap();
        db::exec(&open.conn, "COMMIT").unwrap();
        open.image_drop().unwrap();
        assert_eq!(count(&open, "SELECT count(*) FROM copiar"), 2);
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Con WAL, una transacción que escribiera en dos archivos no sería atómica entre ellos: que no se pueda.
    #[test]
    fn only_the_main_book_can_be_written_while_the_image_is_attached() {
        let dir = temp("ro");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        let bytes = book(&dir, "");
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        db::exec(&open.conn, "BEGIN IMMEDIATE").unwrap();
        for sql in ["INSERT INTO demo_src.copiar VALUES (3, 'c')", "DELETE FROM demo_src.copiar", "CREATE TABLE demo_src.otra (v)", "DROP TABLE demo_src.copiar"] {
            let err = db::run(&open.conn, sql, &Value::Null).unwrap_err();
            assert_eq!(err.code.map(|c| c & 0xff), Some(8), "{sql}: {}", err.message); // SQLITE_READONLY
        }
        db::exec(&open.conn, "ROLLBACK").unwrap();
        open.image_drop().unwrap();
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_that_fails_halfway_leaves_the_book_as_it_was() {
        let dir = temp("half");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        db::exec(&open.conn, "CREATE TABLE copiar (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO copiar VALUES (2, 'mía')").unwrap();
        db::exec(&open.conn, "CREATE TABLE antes (v)").unwrap();
        let bytes = book(&dir, "");
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        db::exec(&open.conn, "BEGIN IMMEDIATE").unwrap();
        db::run(&open.conn, "INSERT INTO antes VALUES (1)", &Value::Null).unwrap();
        // La fila 2 choca: lo que iba antes en la misma transacción también se deshace.
        assert!(db::run(&open.conn, "INSERT INTO main.copiar SELECT * FROM demo_src.copiar", &Value::Null).is_err());
        db::exec(&open.conn, "ROLLBACK").unwrap();
        open.image_drop().unwrap();
        assert_eq!(count(&open, "SELECT count(*) FROM copiar"), 1);
        assert_eq!(count(&open, "SELECT count(*) FROM antes"), 0);
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_is_not_a_whole_book_of_this_version_is_not_attached() {
        let dir = temp("bad");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        let good = book(&dir, "");

        let mut garbage = good.clone();
        garbage[..16].copy_from_slice(b"no soy un libro\0");
        let older = book(&dir, "PRAGMA user_version = 1");
        let mut damaged = good.clone();
        let middle = damaged.len() / 2;
        damaged[4096..middle].fill(0xa5);
        let short = &good[..good.len() / 2];

        for (what, bytes, len, says) in [
            ("sin cabecera", &garbage[..], garbage.len(), "no es una base"),
            ("vacío", &[][..], 0, "no es una base"),
            ("de otra versión", &older[..], older.len(), "versión 1"),
            ("dañado", &damaged[..], damaged.len(), ""),
            ("a medias", short, good.len(), "incompleta"),
            ("cortado y sin avisar", short, short.len(), ""),
        ] {
            let err = send(&mut open, &tmp, bytes, len).expect_err(what);
            assert!(err.message.contains(says), "{what}: {}", err.message);
            assert!(!err.message.contains("cuadra-"), "{what} enseña la ruta: {}", err.message);
            open.image_drop().unwrap();
            assert_clean(&open, &tmp);
        }
        // Después de tanto fallo, la buena entra igual.
        send(&mut open, &tmp, &good, good.len()).unwrap();
        open.image_drop().unwrap();
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn it_is_not_attached_inside_a_transaction_nor_under_any_name() {
        let dir = temp("tx");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        let bytes = book(&dir, "");
        open.image_begin(&tmp).unwrap();
        open.image_write(&bytes).unwrap();
        db::exec(&open.conn, "BEGIN IMMEDIATE").unwrap();
        assert!(open.image_attach("demo_src", bytes.len() as u64).unwrap_err().message.contains("transacción"));
        db::exec(&open.conn, "ROLLBACK").unwrap();
        open.image_drop().unwrap();
        for alias in ["main", "temp", "Demo", "1x", "x;DROP TABLE settings", "", "a b"] {
            open.image_begin(&tmp).unwrap();
            open.image_write(&bytes).unwrap();
            assert!(open.image_attach(alias, bytes.len() as u64).is_err(), "{alias:?}");
            open.image_drop().unwrap();
        }
        assert!(open.image_write(&bytes).is_err(), "sin haber empezado no se escribe");
        assert!(open.image_attach("demo_src", 0).is_err(), "sin haber empezado no se adjunta");
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn leftovers_go_away_on_a_new_start_on_close_and_on_a_reload() {
        let dir = temp("left");
        let tmp = dir.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        // Una app que murió: un temporal suelto, junto a lo que no es nuestro.
        std::fs::write(tmp.join("cuadra-image-0123.sqlite3"), b"x").unwrap();
        std::fs::write(tmp.join("otro.txt"), b"x").unwrap();
        sweep(&tmp);
        assert_eq!(files(&tmp), 1);
        std::fs::remove_file(tmp.join("otro.txt")).unwrap();
        sweep(&dir.join("no-existe"));

        let bytes = book(&dir, "");
        // Cerrar con una imagen a medias la borra.
        let mut open = open(&dir);
        open.image_begin(&tmp).unwrap();
        open.image_write(&bytes[..100]).unwrap();
        assert_eq!(files(&tmp), 1);
        drop(open);
        assert_eq!(files(&tmp), 0);

        // El webview se recargó con la imagen adjunta y la transacción abierta.
        let mut open = self::open_again(&dir);
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        db::exec(&open.conn, "BEGIN IMMEDIATE").unwrap();
        open.recover().unwrap();
        assert_clean(&open, &tmp);
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        // Volver a empezar sin haber soltado la anterior también la suelta.
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        open.image_drop().unwrap();
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn open_again(dir: &Path) -> OpenDb {
        let path = dir.join("cuadra.sqlite3");
        OpenDb::new(db::open_connection(&path).unwrap(), path)
    }

    #[cfg(unix)]
    #[test]
    fn the_temporary_is_private_and_its_name_cannot_be_guessed() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp("mode");
        let tmp = dir.join("tmp con ? y #");
        let mut open = open(&dir);
        let one = Image::create(&open.conn, &tmp).unwrap();
        let two = Image::create(&open.conn, &tmp).unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&tmp), 0o700);
        assert_eq!(mode(&one.path), 0o600);
        assert_ne!(one.path, two.path);
        assert_eq!(one.path.file_name().unwrap().len(), "cuadra-image-.sqlite3".len() + 32);
        drop((one, two));
        // Una ruta con signos de URI no se parte.
        let bytes = book(&dir, "");
        send(&mut open, &tmp, &bytes, bytes.len()).unwrap();
        assert_eq!(count(&open, "SELECT count(*) FROM demo_src.copiar"), 2);
        open.image_drop().unwrap();
        assert_clean(&open, &tmp);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_reused_statement_does_not_keep_the_old_image() {
        let dir = temp("cache");
        let tmp = dir.join("tmp");
        let mut open = open(&dir);
        let first = book(&dir, "");
        let second = book(&dir, "DELETE FROM copiar WHERE id = 2");
        for (bytes, rows) in [(&first, 2), (&second, 1)] {
            send(&mut open, &tmp, bytes, bytes.len()).unwrap();
            let seen = db::all(&open.conn, "SELECT count(*) AS n FROM demo_src.copiar", &Value::Null).unwrap();
            assert_eq!(seen[0]["n"], json!(rows));
            open.image_drop().unwrap();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
