//! Archivos raros de otros programas: solo cambia la entrada `cuadra`, y lo que no se entiende no se toca.
#![cfg(target_os = "linux")]

use cuadra_puente::programs::{connect, disconnect, find, lines, Launch, Program, Refusal, State};
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};

struct Home(PathBuf);
impl Home {
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("cuadra-programas-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn file(&self, path: &str, text: &str) -> PathBuf {
        let file = self.0.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, text).unwrap();
        file
    }
    fn state(&self, program: Program) -> State {
        find(&self.0, &launch("x"))
            .into_iter()
            .find(|f| f.id == program.id())
            .unwrap()
            .state
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn launch(key: &str) -> Launch {
    Launch {
        command: "/usr/bin/cuadra".into(),
        key: key.into(),
        link: None,
    }
}
fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap()
}
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}
const CLAUDE: &str = ".config/Claude/claude_desktop_config.json";
const CODEX: &str = ".codex/config.toml";

#[test]
fn puts_its_entry_keeps_a_copy_and_takes_it_back() {
    let home = Home::new("normal");
    let before = "{\n  \"mcpServers\": {\n    \"otro\": { \"command\": \"x\" }\n  }\n}\n";
    let file = home.file(CLAUDE, before);
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o640)).unwrap();
    let written = connect(&home.0, Program::Claude, &launch("clave-uno")).unwrap();
    assert_eq!(written.file, std::fs::canonicalize(&file).unwrap());
    let backup = written.backup.unwrap();
    assert_eq!(read(&backup), before);
    for f in [&file, &backup] {
        assert_eq!(
            std::fs::metadata(f).unwrap().permissions().mode() & 0o777,
            0o640,
            "con los permisos que tenía"
        );
    }
    assert!(read(&file).contains("clave-uno"));
    assert_eq!(home.state(Program::Claude), State::Ours);
    // Volver a conectar cambia la clave en su sitio.
    connect(&home.0, Program::Claude, &launch("clave-dos")).unwrap();
    assert!(read(&file).contains("clave-dos") && !read(&file).contains("clave-uno"));
    disconnect(&home.0, Program::Claude).unwrap();
    assert_eq!(read(&file), before);
    assert_eq!(
        names(file.parent().unwrap()),
        [
            "claude_desktop_config.json",
            "claude_desktop_config.json.antes-de-cuadra"
        ],
        "sin temporales"
    );
}

#[test]
fn a_missing_file_is_created_only_for_this_user_and_an_empty_one_is_filled() {
    let home = Home::new("vacio");
    std::fs::create_dir_all(home.0.join(".gemini/config")).unwrap();
    let written = connect(&home.0, Program::Antigravity, &launch("k")).unwrap();
    assert_eq!(written.backup, None);
    assert_eq!(
        std::fs::metadata(&written.file)
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    assert_eq!(
        read(&written.file),
        lines(Program::Antigravity, &launch("k"))
    );
    for (program, path) in [(Program::Claude, CLAUDE), (Program::Chatgpt, CODEX)] {
        let file = home.file(path, "\n");
        connect(&home.0, program, &launch("k")).unwrap();
        assert!(read(&file).contains("CUADRA_CLAVE"));
        assert_eq!(home.state(program), State::Ours);
    }
}

#[test]
fn comments_survive_in_toml_and_stop_json() {
    let home = Home::new("comentarios");
    let before =
        "# mi modelo\nmodel = \"x\" # el bueno\n\n[mcp_servers.otro]\ncommand = \"y\"\n# final\n";
    let file = home.file(CODEX, before);
    connect(&home.0, Program::Chatgpt, &launch("k")).unwrap();
    let with = read(&file);
    assert!(
        with.starts_with(before.trim_end_matches("# final\n")),
        "{with}"
    );
    assert!(with.contains("[mcp_servers.cuadra]\ncommand = \"/usr/bin/cuadra\"\nargs = [\"mcp\"]\nenv = { CUADRA_CLAVE = \"k\" }\n"), "{with}");
    disconnect(&home.0, Program::Chatgpt).unwrap();
    assert_eq!(read(&file), before);

    let text = "{\n  // mis servidores\n  \"mcpServers\": {}\n}\n";
    let file = home.file(CLAUDE, text);
    assert_eq!(
        connect(&home.0, Program::Claude, &launch("k")),
        Err(Refusal::Unreadable)
    );
    assert_eq!(home.state(Program::Claude), State::Unreadable);
    assert_eq!(read(&file), text);
    assert_eq!(
        names(file.parent().unwrap()).len(),
        1,
        "ni copia ni temporales"
    );
}

#[test]
fn toml_in_its_other_shapes() {
    for before in [
        "mcp_servers = { otro = { command = \"y\" } }\n",
        "mcp_servers.otro.command = \"y\"\n",
        "[mcp_servers]\n[mcp_servers.otro]\ncommand = \"y\"\n[[lista]]\na = 1\n[[lista]]\na = 2\n",
        "a = 1979-05-27T07:32:00Z\n[tabla]\nb = [1, 2]\n",
    ] {
        let home = Home::new("toml");
        let file = home.file(CODEX, before);
        connect(&home.0, Program::Chatgpt, &launch("k"))
            .unwrap_or_else(|e| panic!("{e:?}: {before}"));
        assert_eq!(home.state(Program::Chatgpt), State::Ours, "{before}");
        disconnect(&home.0, Program::Chatgpt).unwrap();
        assert_eq!(home.state(Program::Chatgpt), State::Free);
        if before.contains("otro") {
            assert_eq!(read(&file), before);
        }
    }
    let home = Home::new("toml-malo");
    for bad in ["mcp_servers = 3\n", "a = \n", "[x]\n[x]\n"] {
        let file = home.file(CODEX, bad);
        assert_eq!(
            connect(&home.0, Program::Chatgpt, &launch("k")),
            Err(Refusal::Unreadable),
            "{bad}"
        );
        assert_eq!(read(&file), bad);
    }
}

#[test]
fn another_entry_called_cuadra_is_not_ours() {
    let home = Home::new("ajena");
    let json = r#"{"mcpServers":{"cuadra":{"command":"otra-cosa","env":{"CLAVE":"z"}}}}"#;
    let toml = "[mcp_servers.cuadra]\ncommand = \"otra-cosa\"\n";
    for (program, path, text) in [
        (Program::Claude, CLAUDE, json),
        (Program::Chatgpt, CODEX, toml),
    ] {
        let file = home.file(path, text);
        assert_eq!(home.state(program), State::Taken);
        assert_eq!(connect(&home.0, program, &launch("k")), Err(Refusal::Taken));
        assert_eq!(disconnect(&home.0, program), Err(Refusal::Taken));
        assert_eq!(read(&file), text);
    }
}

#[test]
fn a_read_only_file_or_folder_stays_as_it_was() {
    let home = Home::new("solo-lectura");
    let file = home.file(CLAUDE, "{}");
    let folder = file.parent().unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o444)).unwrap();
    assert_eq!(
        connect(&home.0, Program::Claude, &launch("k")),
        Err(Refusal::ReadOnly)
    );
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
    std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o555)).unwrap();
    assert_eq!(
        connect(&home.0, Program::Claude, &launch("k")),
        Err(Refusal::ReadOnly)
    );
    std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(read(&file), "{}");
    assert_eq!(names(folder).len(), 1);
}

#[test]
fn follows_a_link_to_the_real_file() {
    let home = Home::new("enlace");
    let real = home.file("mis-ajustes/claude.json", "{}");
    std::fs::create_dir_all(home.0.join(".config/Claude")).unwrap();
    symlink(&real, home.0.join(CLAUDE)).unwrap();
    connect(&home.0, Program::Claude, &launch("k")).unwrap();
    assert!(home.0.join(CLAUDE).is_symlink());
    assert!(read(&real).contains("CUADRA_CLAVE"));
}

#[test]
fn what_is_not_a_plain_file_is_left_alone() {
    let home = Home::new("carpeta");
    std::fs::create_dir_all(home.0.join(CLAUDE)).unwrap();
    assert_eq!(
        connect(&home.0, Program::Claude, &launch("k")),
        Err(Refusal::Unreadable)
    );
    let file = home.0.join(CODEX);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, [0xff, 0xfe, 0x00]).unwrap();
    assert_eq!(
        connect(&home.0, Program::Chatgpt, &launch("k")),
        Err(Refusal::Unreadable)
    );
}

#[test]
fn the_ones_that_keep_their_own_file_are_copied() {
    let home = Home::new("a-mano");
    std::fs::create_dir_all(home.0.join(".claude")).unwrap();
    let found = find(
        &home.0,
        &Launch {
            command: "/opt/Mi app/cuadra".into(),
            key: "k".into(),
            link: Some("/run/x.sock".into()),
        },
    );
    let code = found.iter().find(|f| f.id == "claude_code").unwrap();
    assert!(code.installed && code.file.is_none());
    assert_eq!(code.lines, "claude mcp add --env CUADRA_CLAVE=k --env CUADRA_ENLACE=/run/x.sock --scope user --transport stdio cuadra -- '/opt/Mi app/cuadra' mcp\n");
    assert_eq!(
        connect(&home.0, Program::ClaudeCode, &launch("k")),
        Err(Refusal::ByHand)
    );
    assert_eq!(names(&home.0.join(".claude")).len(), 0);
    assert!(!found.iter().find(|f| f.id == "t3code").unwrap().installed);
}

#[test]
fn windows_line_endings_survive_in_toml() {
    let home = Home::new("crlf");
    for before in [
        "model = \"x\"\r\n\r\n[mcp_servers.otro]\r\ncommand = \"y\"\r\n",
        "# nota\r\nmodel = \"x\"\r\n",
        "model = \"\"\"\r\ndos\r\nlíneas\r\n\"\"\"\r\n",
    ] {
        let file = home.file(CODEX, before);
        connect(&home.0, Program::Chatgpt, &launch("k")).unwrap();
        let with = read(&file);
        assert_eq!(
            with.matches('\n').count(),
            with.matches("\r\n").count(),
            "{with:?}"
        );
        disconnect(&home.0, Program::Chatgpt).unwrap();
        assert_eq!(read(&file), before);
    }
}

#[test]
fn a_link_to_nothing_is_not_replaced() {
    let home = Home::new("enlace-roto");
    std::fs::create_dir_all(home.0.join(".config/Claude")).unwrap();
    symlink(home.0.join("no-esta/claude.json"), home.0.join(CLAUDE)).unwrap();
    assert_eq!(
        connect(&home.0, Program::Claude, &launch("k")),
        Err(Refusal::Unreadable)
    );
    assert!(home.0.join(CLAUDE).is_symlink());
    assert_eq!(home.state(Program::Claude), State::Unreadable);
}
