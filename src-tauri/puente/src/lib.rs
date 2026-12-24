//! El puente entre la Cuadra abierta y las IA de fuera (ARCHITECTURE.md 3.20). Un ejecutable con dos caras, `cuadra mcp`
//! y los comandos de la terminal, y el enlace por el que le pregunta a la app. Nunca abre el libro: todo lo contesta la
//! app, que mira la clave, el bloqueo y los permisos en cada llamada.

mod catalog;
mod cli;
pub mod client;
pub mod install;
mod json_text;
mod mcp;
pub mod place;
pub mod programs;
pub mod proto;
pub mod server;

use std::process::ExitCode;

/// El comando `cuadra`.
pub fn main() -> ExitCode {
    let args: Result<Vec<String>, _> = std::env::args_os()
        .skip(1)
        .map(std::ffi::OsString::into_string)
        .collect();
    let args = match args {
        Ok(args) => args,
        Err(bad) => {
            eprintln!(
                "Un argumento no es texto que se entienda: «{}».",
                bad.to_string_lossy()
            );
            return ExitCode::from(proto::MISSPELT);
        }
    };
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("cuadra: {error}");
            return ExitCode::from(proto::FAILED);
        }
    };
    let code = runtime.block_on(async {
        if args.first().is_some_and(|a| a == "mcp") {
            mcp::run().await
        } else {
            cli::run(&args).await
        }
    });
    // Quien lee la entrada estándar deja un hilo esperando una línea que ya no va a llegar.
    runtime.shutdown_background();
    ExitCode::from(code)
}
