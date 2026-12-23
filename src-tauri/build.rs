/// Declarar los comandos hace que cada uno necesite permiso en `capabilities/`; sin esto, cualquier ventana los usaría.
const COMMANDS: &[&str] =
    &["db_open", "db_all", "db_run", "db_run_many", "db_run_series", "db_exec", "db_export", "db_close", "save_file"];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("no se pudo preparar la compilación de Tauri");
}
