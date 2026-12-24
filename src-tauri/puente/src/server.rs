//! El lado de la app: un enlace local que solo atiende a su propio usuario. Sin puerto TCP, así que ninguna página web
//! puede llegar a él.

use crate::place;
use crate::proto::{refusal_line, FAILED, MAX_REQUEST};
use std::future::Future;
use std::io;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

/// Quien se conecta manda su pregunta enseguida.
const TO_ASK: Duration = Duration::from_secs(5);

/// Contesta una conexión: lee una línea, la pasa entera a `handler` y devuelve la suya.
async fn attend<F: Future<Output = String>>(
    stream: impl AsyncRead + AsyncWrite + Unpin,
    handler: impl FnOnce(String) -> F,
) -> io::Result<()> {
    let mut stream = BufReader::new(stream);
    let mut line = Vec::new();
    tokio::time::timeout(
        TO_ASK,
        (&mut stream).take(MAX_REQUEST).read_until(b'\n', &mut line),
    )
    .await
    .map_err(|_| io::ErrorKind::TimedOut)??;
    let answer = match String::from_utf8(line) {
        Ok(line) if line.ends_with('\n') => handler(line).await,
        _ => refusal_line(FAILED, "fallo", "Cuadra no entendió lo que le llegó."),
    };
    stream.write_all(answer.as_bytes()).await?;
    stream.write_all(b"\n").await?;
    stream.flush().await
}

#[cfg(unix)]
pub use unix::{same_user, Listener};
#[cfg(windows)]
pub use windows::Listener;

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    use tokio::net::{UnixListener, UnixStream};

    pub struct Listener(UnixListener);

    /// ¿Es de este mismo usuario lo que hay al otro lado? En la duda, no.
    pub fn same_user(stream: &UnixStream) -> bool {
        let mine = UnixStream::pair()
            .and_then(|(a, _b)| a.peer_cred())
            .map(|c| c.uid());
        matches!((mine, stream.peer_cred()), (Ok(mine), Ok(peer)) if mine == peer.uid())
    }

    impl Listener {
        /// Carpeta 0700 y socket 0600. Falla si otra Cuadra ya atiende ahí.
        pub fn bind(data_dir: &Path, identifier: &str) -> io::Result<Self> {
            let folder = place::folder(data_dir);
            std::fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(&folder)?;
            std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700))?;
            let link = place::link_in(data_dir, identifier);
            match std::os::unix::net::UnixStream::connect(&link) {
                Ok(_) => return Err(io::ErrorKind::AddrInUse.into()),
                // Quedó de una vez que no se cerró bien.
                Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {
                    std::fs::remove_file(&link)?
                }
                Err(_) => {}
            }
            let listener = UnixListener::bind(&link)?;
            std::fs::set_permissions(&link, std::fs::Permissions::from_mode(0o600))?;
            Ok(Self(listener))
        }

        pub async fn serve<F>(self, handler: impl Fn(String) -> F + Clone + Send + Sync + 'static)
        where
            F: Future<Output = String> + Send + 'static,
        {
            loop {
                match self.0.accept().await {
                    Ok((stream, _)) if same_user(&stream) => {
                        let handler = handler.clone();
                        tokio::spawn(async move {
                            let _ = attend(stream, handler).await;
                        });
                    }
                    Ok(_) => {}
                    // Sin descriptores libres, por ejemplo: se espera un poco y se sigue.
                    Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
                }
            }
        }
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ptr::null_mut;
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;

    pub struct Listener {
        link: String,
        first: NamedPipeServer,
    }

    /// Una tubería que solo abre su dueño, y nunca desde otro equipo: las de Windows se alcanzan por la red.
    fn open(link: &str, first: bool) -> io::Result<NamedPipeServer> {
        let sddl: Vec<u16> = "D:P(A;;GA;;;OW)(A;;GA;;;SY)\0".encode_utf16().collect();
        let mut descriptor = null_mut();
        // SAFETY: `sddl` acaba en cero y vive hasta después de la llamada; `descriptor` lo reserva Windows y se libera abajo.
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let mut attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        // SAFETY: `attributes` apunta a un descriptor válido mientras dura la llamada, que se queda con su propia copia.
        let pipe = unsafe {
            ServerOptions::new()
                .first_pipe_instance(first)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(link, (&raw mut attributes).cast())
        };
        // SAFETY: lo reservó la conversión de arriba y ya nadie lo usa.
        unsafe { LocalFree(descriptor) };
        pipe
    }

    impl Listener {
        /// Falla si alguien ya tiene una tubería con ese nombre.
        pub fn bind(data_dir: &Path, identifier: &str) -> io::Result<Self> {
            std::fs::create_dir_all(place::folder(data_dir))?;
            let link = place::link_in(data_dir, identifier);
            Ok(Self {
                first: open(&link, true)?,
                link,
            })
        }

        pub async fn serve<F>(self, handler: impl Fn(String) -> F + Clone + Send + Sync + 'static)
        where
            F: Future<Output = String> + Send + 'static,
        {
            let mut waiting = Some(self.first);
            loop {
                let Some(pipe) = waiting.take().or_else(|| open(&self.link, false).ok()) else {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                };
                if pipe.connect().await.is_err() {
                    continue;
                }
                // La siguiente se abre antes de atender esta: entre medias nadie encuentra el nombre libre.
                waiting = open(&self.link, false).ok();
                let handler = handler.clone();
                tokio::spawn(async move {
                    let _ = attend(pipe, handler).await;
                });
            }
        }
    }
}
