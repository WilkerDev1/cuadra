//! El lado del ayudante: una conexión por pregunta. Si Cuadra se cerró y se volvió a abrir, no hay nada que reconectar.

use crate::place;
use crate::proto::{closed, refusal, Answer, Request, FAILED, MAX_ANSWER, MAX_REQUEST, MISSPELT};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

/// La app corta antes (server.rs): esto es por si se queda colgada.
const PATIENCE: Duration = Duration::from_secs(70);

/// Los enlaces donde probar: el que se diga o los de siempre.
fn links() -> Vec<String> {
    match std::env::var(place::LINK_ENV) {
        Ok(link) if !link.is_empty() => vec![link],
        _ => place::data_dirs()
            .iter()
            .map(|d| place::link_in(d, place::IDENTIFIER))
            .collect(),
    }
}

pub async fn ask(request: &Request) -> Answer {
    // Se dice aquí: la app cerraría a media lectura y parecería que está cerrada.
    if serde_json::to_vec(request).is_ok_and(|line| line.len() as u64 >= MAX_REQUEST) {
        return refusal(
            MISSPELT,
            "datos_invalidos",
            "Lo que pides es demasiado grande. Pídelo en partes más pequeñas.",
        );
    }
    for link in links() {
        if let Some(stream) = connect(&link).await {
            return match tokio::time::timeout(PATIENCE, talk(stream, request)).await {
                Ok(Ok(answer)) => answer,
                // Se cerró a media respuesta.
                Ok(Err(_)) => closed(),
                Err(_) => refusal(FAILED, "ocupada", "Cuadra no contestó a tiempo."),
            };
        }
    }
    closed()
}

async fn talk(
    stream: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    request: &Request,
) -> std::io::Result<Answer> {
    let mut stream = BufReader::new(stream);
    let mut line = serde_json::to_vec(request)?;
    line.push(b'\n');
    stream.write_all(&line).await?;
    stream.flush().await?;
    let mut answer = Vec::new();
    stream
        .take(MAX_ANSWER)
        .read_until(b'\n', &mut answer)
        .await?;
    Ok(serde_json::from_slice(&answer)?)
}

/// Solo con un proceso del mismo usuario: a otro no se le da la clave.
#[cfg(unix)]
async fn connect(link: &str) -> Option<tokio::net::UnixStream> {
    let stream = tokio::net::UnixStream::connect(link).await.ok()?;
    crate::server::same_user(&stream).then_some(stream)
}

/// Lo mismo: otro usuario pudo crear antes una tubería con ese nombre, y no se le da la clave.
#[cfg(windows)]
async fn connect(link: &str) -> Option<tokio::net::windows::named_pipe::NamedPipeClient> {
    use tokio::net::windows::named_pipe::ClientOptions;
    const BUSY: i32 = windows_sys::Win32::Foundation::ERROR_PIPE_BUSY as i32;
    for _ in 0..40 {
        match ClientOptions::new().open(link) {
            Ok(pipe) => return crate::server::same_user(&pipe).then_some(pipe),
            Err(error) if error.raw_os_error() == Some(BUSY) => {
                tokio::time::sleep(Duration::from_millis(50)).await
            }
            Err(_) => return None,
        }
    }
    None
}
