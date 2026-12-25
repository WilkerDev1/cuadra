/// Declarar los comandos hace que cada uno necesite permiso en `capabilities/`; sin esto, cualquier ventana los usaría.
const COMMANDS: &[&str] = &[
    "db_open",
    "db_all",
    "db_run",
    "db_run_many",
    "db_run_series",
    "db_exec",
    "db_export",
    "db_close",
    "db_image_begin",
    "db_image_chunk",
    "db_image_attach",
    "db_image_detach",
    "save_begin",
    "save_chunk",
    "save_end",
    "save_cancel",
    "bridge_listen",
    "bridge_reply",
    "bridge_programs",
    "bridge_connect",
    "bridge_disconnect",
    "bridge_connect_terminal",
    "bridge_disconnect_terminal",
];

fn main() {
    // Hay teléfonos con páginas de memoria de 16 KB que no cargan una biblioteca alineada a 4 KB (NDK 27 usa 4 por defecto).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
    }
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("no se pudo preparar la compilación de Tauri");
}
