//! Las dos caras de verdad, como procesos, contra una app de mentira: lo que dice la app llega igual por el protocolo y
//! por la terminal, y sin ella cada una lo dice.
#![cfg(unix)]

use cuadra_puente::{place, server::Listener};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::{Arc, Mutex};

/// El ejecutable de `examples/cuadra.rs`. `cargo test` lo deja en la carpeta del perfil; a qué altura de ella quedan estas
/// pruebas depende de la versión de cargo.
fn cuadra() -> PathBuf {
    let me = std::env::current_exe().unwrap();
    me.ancestors()
        .map(|dir| dir.join("examples/cuadra"))
        .find(|exe| exe.is_file())
        .expect("falta examples/cuadra")
}

struct App {
    dir: PathBuf,
    asked: Arc<Mutex<Vec<Value>>>,
    runtime: Option<tokio::runtime::Runtime>,
}
impl App {
    fn closed(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("cp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self {
            dir,
            asked: Arc::default(),
            runtime: None,
        }
    }
    /// Abre el enlace y contesta siempre lo mismo.
    fn open(&mut self, answer: Value) {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .unwrap();
        let listener = {
            let _inside = runtime.enter();
            Listener::bind(&self.dir, "prueba").unwrap()
        };
        let asked = self.asked.clone();
        runtime.spawn(listener.serve(move |line| {
            let request: Value = serde_json::from_str(&line).unwrap();
            asked.lock().unwrap().push(request);
            let answer = answer.to_string();
            async move { answer }
        }));
        self.runtime = Some(runtime);
    }
    fn close(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
    fn command(&self) -> Command {
        let mut command = Command::new(cuadra());
        // Nada de la sesión de quien corre las pruebas: ni su carpeta ni su clave.
        command
            .env_clear()
            .env("HOME", &self.dir)
            .env(place::LINK_ENV, place::link_in(&self.dir, "prueba"));
        command
    }
    fn terminal(&self, args: &[&str]) -> Output {
        self.command()
            .env(place::KEY_ENV, "la-clave")
            .args(args)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    }
    fn mcp(&self) -> Mcp {
        let mut child = self
            .command()
            .env(place::KEY_ENV, "la-clave")
            .arg("mcp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let (input, output) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
        Mcp {
            child,
            input,
            output: BufReader::new(output),
            id: 0,
            notices: Vec::new(),
        }
    }
    fn last(&self) -> Value {
        self.asked.lock().unwrap().last().unwrap().clone()
    }
}
impl Drop for App {
    fn drop(&mut self) {
        self.close();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Un cliente que habla el protocolo a mano: se ve cada byte.
struct Mcp {
    child: Child,
    input: ChildStdin,
    output: BufReader<std::process::ChildStdout>,
    id: u64,
    notices: Vec<String>,
}
impl Mcp {
    fn send(&mut self, message: &Value) {
        writeln!(self.input, "{message}").unwrap();
    }
    fn ask(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": self.id, "method": method, "params": params }));
        loop {
            let mut line = String::new();
            assert!(
                self.output.read_line(&mut line).unwrap() > 0,
                "se cerró sin contestar a {method}"
            );
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["id"] == self.id {
                assert!(message["error"].is_null(), "{method}: {message}");
                return message["result"].clone();
            }
            self.notices
                .push(message["method"].as_str().unwrap_or_default().into());
        }
    }
    fn hello(&mut self) -> Value {
        let about = self.ask("initialize", json!({ "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "prueba", "version": "2.1" } }));
        self.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        about
    }
}
impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
/// Lo que la versión nueva manda en cada pedido.
fn meta() -> Value {
    json!({ "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { "name": "nueva", "version": "3" }, "io.modelcontextprotocol/clientCapabilities": {} })
}
fn text(bytes: &[u8]) -> &str {
    std::str::from_utf8(bytes).unwrap()
}

#[test]
fn the_link_is_only_for_its_user_and_only_one_app_has_it() {
    let mut app = App::closed("permisos");
    let link = place::link_in(&app.dir, "prueba");
    // Un resto de una vez que no se cerró bien no estorba.
    std::fs::create_dir_all(place::folder(&app.dir)).unwrap();
    drop(std::os::unix::net::UnixListener::bind(&link).unwrap());
    app.open(json!({ "code": 0, "text": "{}" }));
    let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&place::folder(&app.dir)), 0o700);
    assert_eq!(mode(Path::new(&link)), 0o600);
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let _inside = runtime.enter();
    assert_eq!(
        Listener::bind(&app.dir, "prueba").err().unwrap().kind(),
        std::io::ErrorKind::AddrInUse
    );
}

#[test]
fn what_the_app_says_arrives_the_same_by_both_faces() {
    let mut app = App::closed("iguales");
    for (code, said) in [
        (0, r#"{"b":"⟦Pan⟧ 10.00 DOP","a":[1,2]}"#),
        (
            4,
            r#"{"error":"bloqueada","mensaje":"Cuadra está bloqueada."}"#,
        ),
        (5, r#"{"error":"conexion_quitada","mensaje":"Se quitó."}"#),
        (
            7,
            r#"{"error":"no_existe","mensaje":"No.","opciones":["a"]}"#,
        ),
    ] {
        app.open(json!({ "code": code, "text": said }));
        let out = app.terminal(&["ver", "algo", "--datos", r#"{"n":1}"#, "--json"]);
        assert_eq!(out.status.code(), Some(code));
        assert_eq!(text(&out.stdout), format!("{said}\n"));
        let by_terminal = app.last();
        assert_eq!(
            by_terminal["ask"],
            json!({ "do": "call", "tool": "algo", "input": { "n": 1 } })
        );
        assert_eq!(
            (
                by_terminal["v"].as_u64(),
                by_terminal["face"].as_str(),
                by_terminal["key"].as_str()
            ),
            (Some(1), Some("cli"), Some("la-clave"))
        );

        let mut mcp = app.mcp();
        mcp.hello();
        let result = mcp.ask(
            "tools/call",
            json!({ "name": "algo", "arguments": { "n": 1 } }),
        );
        assert_eq!(result["content"], json!([{ "type": "text", "text": said }]));
        assert_eq!(result["isError"].as_bool().unwrap_or(false), code != 0);
        let by_protocol = app.last();
        assert_eq!(by_protocol["ask"], by_terminal["ask"]);
        assert_eq!(
            (by_protocol["face"].as_str(), by_protocol["client"].as_str()),
            (Some("mcp"), Some("prueba 2.1"))
        );

        // Sin --json: lo bueno por la salida, lo malo por la de errores.
        let out = app.terminal(&["ver", "algo"]);
        assert_eq!(out.stdout.is_empty(), code != 0);
        assert_eq!(out.stderr.is_empty(), code == 0);
        app.close();
        let _ = std::fs::remove_file(place::link_in(&app.dir, "prueba"));
    }
}

#[test]
fn writing_says_what_it_means_and_what_was_left_waiting() {
    let mut app = App::closed("escribir");
    let said = r#"{"estado":"Quedó en propuesta y NO está anotado.","porque":"esta conexión solo propone"}"#;
    app.open(json!({ "code": 6, "text": said }));
    let out = app.terminal(&["hacer", "algo", "--datos", r#"{"n":1}"#, "--visto", "v1"]);
    assert_eq!(out.status.code(), Some(6));
    assert!(text(&out.stdout).contains("NO está anotado"));
    assert_eq!(
        app.last()["ask"],
        json!({ "do": "call", "tool": "algo", "input": { "n": 1 }, "mode": "do", "seen": "v1" })
    );
    app.terminal(&["ensayar", "algo"]);
    assert_eq!(
        app.last()["ask"],
        json!({ "do": "call", "tool": "algo", "input": {}, "mode": "rehearse" })
    );
    // Por el protocolo, lo que quedó en propuesta no es un fallo: lo dice el texto.
    let mut mcp = app.mcp();
    mcp.hello();
    let result = mcp.ask("tools/call", json!({ "name": "algo", "arguments": {} }));
    assert!(!result["isError"].as_bool().unwrap_or(false));
    assert_eq!(result["content"][0]["text"], said);
}

#[test]
fn closed_it_still_says_what_it_can_do_and_how_to_open_it() {
    let app = App::closed("cerrada");
    let out = app.terminal(&["estado", "--json"]);
    assert_eq!(out.status.code(), Some(3));
    assert_eq!(
        serde_json::from_slice::<Value>(&out.stdout).unwrap()["error"],
        "cerrada"
    );
    assert!(text(&app.terminal(&["estado"]).stderr).contains("Abre Cuadra y vuelve a pedirlo"));
    assert_eq!(app.terminal(&["ver"]).status.code(), Some(0));

    let mut mcp = app.mcp();
    mcp.hello();
    let tools = mcp.ask("tools/list", json!({}))["tools"]
        .as_array()
        .unwrap()
        .clone();
    assert!(!tools.is_empty());
    let name = tools[0]["name"].clone();
    let result = mcp.ask("tools/call", json!({ "name": name, "arguments": {} }));
    assert_eq!(result["isError"], true);
    assert!(result["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Abre Cuadra y vuelve a pedirlo"));
}

#[test]
fn the_list_comes_from_the_app_and_changes_when_it_opens() {
    let mut app = App::closed("lista");
    let mut mcp = app.mcp();
    let about = mcp.hello();
    assert_eq!(about["protocolVersion"], "2025-11-25");
    assert_eq!(about["capabilities"]["tools"]["listChanged"], true);
    assert_eq!(about["instructions"].as_str().unwrap().lines().count(), 4);
    let general = mcp.ask("tools/list", json!({}));
    assert!(general["tools"].as_array().unwrap().len() > 1);
    assert!(general["ttlMs"].is_null(), "la versión vieja no lo lleva");
    let schema = json!({ "type": "object", "properties": { "z": { "type": "string" }, "a": { "type": "string" } }, "required": [], "additionalProperties": false });
    app.open(json!({ "code": 0, "text": "{}", "tools": [{ "name": "una", "title": "Una", "description": "Hace una cosa.", "risk": "read", "inputSchema": schema }] }));
    mcp.ask("tools/call", json!({ "name": "una" }));
    let tools = mcp.ask("tools/list", json!({}))["tools"].clone();
    assert_eq!(mcp.notices, ["notifications/tools/list_changed"]);
    assert_eq!(tools[0]["name"], "una");
    assert_eq!(
        tools[0]["inputSchema"].to_string(),
        schema.to_string(),
        "en el mismo orden"
    );
    assert_eq!(
        tools[0]["annotations"],
        json!({ "title": "Una", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false })
    );
}

#[test]
fn speaks_the_new_version_without_a_greeting() {
    let mut app = App::closed("nueva");
    app.open(json!({ "code": 0, "text": "{\"a\":1}", "tools": [] }));
    let mut mcp = app.mcp();
    let about = mcp.ask("server/discover", json!({ "_meta": meta() }));
    assert!(about.to_string().contains("2026-07-28"), "{about}");
    let list = mcp.ask("tools/list", json!({ "_meta": meta() }));
    assert_eq!(
        (list["ttlMs"].as_u64(), list["cacheScope"].as_str()),
        (Some(60_000), Some("private")),
        "{list}"
    );
    let result = mcp.ask(
        "tools/call",
        json!({ "name": "una", "arguments": {}, "_meta": meta() }),
    );
    assert_eq!(result["content"][0]["text"], "{\"a\":1}");
    assert_eq!(app.last()["client"], "nueva 3");
}

#[test]
fn the_terminal_key_is_a_file_the_protocol_never_uses() {
    let mut app = App::closed("clave");
    assert_eq!(
        app.command().arg("estado").output().unwrap().status.code(),
        Some(5),
        "sin conectar"
    );
    app.open(json!({ "code": 0, "text": "{}" }));
    std::fs::write(place::terminal_key_file(&app.dir), "de-la-terminal\n").unwrap();
    assert!(app.command().arg("estado").status().unwrap().success());
    assert_eq!(app.last()["key"], "de-la-terminal");
    let mut mcp = app.mcp();
    drop(std::mem::replace(
        &mut mcp.child,
        app.command()
            .arg("mcp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    ));
    mcp.input = mcp.child.stdin.take().unwrap();
    mcp.output = BufReader::new(mcp.child.stdout.take().unwrap());
    mcp.hello();
    mcp.ask("tools/call", json!({ "name": "una" }));
    assert_eq!(app.last()["key"], "");
}

#[test]
fn a_real_client_can_use_it() {
    use rmcp::{model::CallToolRequestParams, transport::TokioChildProcess, ServiceExt};
    let mut app = App::closed("cliente");
    app.open(json!({ "code": 0, "text": "{\"a\":1}", "tools": [{ "name": "una", "title": "Una", "description": "x", "risk": "read", "inputSchema": { "type": "object", "properties": {} } }] }));
    let mut command = tokio::process::Command::from(app.command());
    command.env(place::KEY_ENV, "la-clave").arg("mcp");
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let client = ().serve(TokioChildProcess::new(command).unwrap()).await.unwrap();
            let tools = client.list_all_tools().await.unwrap();
            assert_eq!(tools[0].name, "una");
            let result = client
                .call_tool(CallToolRequestParams::new("una"))
                .await
                .unwrap();
            assert_eq!(
                serde_json::to_value(&result).unwrap()["content"][0]["text"],
                "{\"a\":1}"
            );
            client.cancel().await.unwrap();
        });
}

#[test]
fn ends_when_its_program_does() {
    let app = App::closed("fin");
    let mut mcp = app.mcp();
    mcp.hello();
    drop(std::mem::replace(
        &mut mcp.input,
        app.mcp().child.stdin.take().unwrap_or_else(|| {
            Command::new("cat")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .unwrap()
                .stdin
                .take()
                .unwrap()
        }),
    ));
    for _ in 0..50 {
        if mcp.child.try_wait().unwrap().is_some() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    panic!("se quedó corriendo sin nadie");
}

#[test]
fn an_argument_that_is_not_text_is_misspelt() {
    use std::os::unix::ffi::OsStrExt;
    let app = App::closed("bytes");
    let out = app
        .command()
        .env(place::KEY_ENV, "la-clave")
        .arg("ver")
        .arg(std::ffi::OsStr::from_bytes(b"\xff"))
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    assert!(text(&out.stderr).contains("no es texto"));
}

#[test]
fn a_full_disk_is_not_a_success() {
    let mut app = App::closed("lleno");
    app.open(json!({ "code": 0, "text": "{\"a\":1}" }));
    let full = std::fs::File::options()
        .write(true)
        .open("/dev/full")
        .unwrap();
    let out = app
        .command()
        .env(place::KEY_ENV, "la-clave")
        .args(["ver", "algo", "--json"])
        .stdout(full)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(text(&out.stderr).contains("No se pudo escribir"));
}

#[test]
fn a_request_that_is_too_big_says_so_and_not_closed() {
    let mut app = App::closed("grande");
    app.open(json!({ "code": 0, "text": "{}" }));
    let mut mcp = app.mcp();
    mcp.hello();
    let result = mcp.ask(
        "tools/call",
        json!({ "name": "algo", "arguments": { "x": "a".repeat(1_200_000) } }),
    );
    let said = result["content"][0]["text"].as_str().unwrap();
    assert!(said.contains("demasiado grande"), "{said}");
}

#[test]
fn a_refused_key_does_not_keep_saying_the_list_changed() {
    let mut app = App::closed("rechazada");
    app.open(json!({ "code": 5, "text": "{\"error\":\"sin_permiso\"}" }));
    let mut mcp = app.mcp();
    mcp.hello();
    for _ in 0..3 {
        mcp.ask("tools/list", json!({}));
        mcp.ask("tools/call", json!({ "name": "una" }));
    }
    assert!(mcp.notices.is_empty(), "{:?}", mcp.notices);
}

#[test]
fn every_command_has_help_that_fits_and_says_how_to_go_on() {
    let mut app = App::closed("ayuda");
    for about in [
        None,
        Some("estado"),
        Some("ver"),
        Some("ensayar"),
        Some("hacer"),
        Some("abrir"),
        Some("mcp"),
        Some("ayuda"),
        Some("buscar_movimientos"),
        Some("anotar_movimientos"),
        Some("deudas_y_cobros"),
    ] {
        let args: Vec<&str> = std::iter::once("ayuda").chain(about).collect();
        let out = app.terminal(&args);
        assert_eq!(out.status.code(), Some(0), "{about:?}");
        for line in text(&out.stdout).lines() {
            assert!(line.chars().count() <= 80, "{about:?}: {line}");
        }
    }
    app.open(json!({ "code": 0, "text": "{}" }));
    for wrong in [
        vec!["ver", "algo", "--periodo", "junio"],
        vec!["ver", "algo", "{}"],
    ] {
        let out = app.terminal(&wrong);
        assert_eq!(out.status.code(), Some(2));
        assert!(text(&out.stderr).contains("--datos"), "{wrong:?}");
    }
}

#[test]
fn in_words_it_has_accents_and_says_the_options_once() {
    let mut app = App::closed("palabras");
    app.open(json!({ "code": 0, "text": "{\"conexion\":\"⟦Casa⟧\",\"categorias\":[\"a\"],\"por_categoria\":{\"entro\":\"1\",\"salio\":\"2\",\"dias\":3}}" }));
    let out = app.terminal(&["estado"]);
    let said = text(&out.stdout);
    // Por una tubería las marcas siguen: lo lee un programa.
    assert!(said.contains("conexión: ⟦Casa⟧"), "{said}");
    for word in ["categorías", "por categoría", "entró", "salió", "días"] {
        assert!(said.contains(word), "{word}: {said}");
    }
    app.close();
    let _ = std::fs::remove_file(place::link_in(&app.dir, "prueba"));
    app.open(json!({ "code": 7, "text": "{\"mensaje\":\"No hay ninguna cuenta. Hay: a, b.\",\"opciones\":[\"a\",\"b\"]}" }));
    let out = app.terminal(&["ver", "algo"]);
    assert_eq!(text(&out.stderr).matches("Hay:").count(), 1);
}
