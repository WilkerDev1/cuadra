//! El comando `cuadra`: el puente con las IA de fuera y con la terminal. Todo está en el crate `cuadra-puente`, que no
//! lleva nada de Tauri: así pesa poco y arranca al instante.

#[cfg(desktop)]
fn main() -> std::process::ExitCode {
    cuadra_puente::main()
}

#[cfg(mobile)]
fn main() {}
