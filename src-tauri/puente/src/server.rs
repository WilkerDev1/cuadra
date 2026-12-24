//! El lado de la app: un enlace local que solo atiende a su propio usuario. Sin puerto TCP, así que ninguna página web
//! puede llegar a él.

use crate::place;
use crate::proto::{refusal_line, FAILED, MAX_REQUEST};
use std::future::Future;
use std::io;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::Semaphore;

/// Quien se conecta manda su pregunta enseguida.
const TO_ASK: Duration = Duration::from_secs(5);
/// Quien no recoge su respuesta se suelta: no se queda con un turno. En las pruebas, sin esperar tanto.
const TO_TAKE: Duration = Duration::from_millis(if cfg!(test) { 300 } else { 10_000 });
/// Cuántas preguntas a la vez. Las demás esperan su turno en la cola del sistema.
const AT_ONCE: usize = 32;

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
    let give = async {
        stream.write_all(answer.as_bytes()).await?;
        stream.write_all(b"\n").await?;
        stream.flush().await
    };
    tokio::time::timeout(TO_TAKE, give)
        .await
        .map_err(|_| io::ErrorKind::TimedOut)?
}

#[cfg(unix)]
pub use unix::{same_user, Listener};
#[cfg(windows)]
pub use windows::{same_user, Listener};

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
            let turns = Arc::new(Semaphore::new(AT_ONCE));
            while let Ok(turn) = turns.clone().acquire_owned().await {
                match self.0.accept().await {
                    Ok((stream, _)) if same_user(&stream) => {
                        let handler = handler.clone();
                        tokio::spawn(async move {
                            let _ = attend(stream, handler).await;
                            drop(turn);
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
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS};
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SDDL_REVISION_1,
        SE_KERNEL_OBJECT,
    };
    use windows_sys::Win32::Security::{
        EqualSid, GetTokenInformation, TokenOwner, TokenUser, OWNER_SECURITY_INFORMATION, PSID,
        SECURITY_ATTRIBUTES, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    pub struct Listener {
        link: String,
        first: NamedPipeServer,
    }

    /// ¿La abrió este mismo usuario? Quien crea una tubería es su dueño, y eso no lo finge otro usuario. En la duda, no.
    pub fn same_user(pipe: &impl AsRawHandle) -> bool {
        let mut owner: PSID = null_mut();
        let mut descriptor = null_mut();
        // SAFETY: el asa vive mientras `pipe`; `owner` apunta dentro de `descriptor`, que se libera al final.
        let found = unsafe {
            GetSecurityInfo(
                pipe.as_raw_handle(),
                SE_KERNEL_OBJECT,
                OWNER_SECURITY_INFORMATION,
                &mut owner,
                null_mut(),
                null_mut(),
                null_mut(),
                &mut descriptor,
            )
        };
        if found != ERROR_SUCCESS {
            return false;
        }
        let same = !owner.is_null() && is_mine(owner);
        // SAFETY: lo reservó la llamada de arriba y ya nadie lo usa.
        unsafe { LocalFree(descriptor) };
        same
    }

    /// El usuario de este proceso, o a nombre de quien queda lo que crea: con permisos de administrador es su grupo.
    fn is_mine(owner: PSID) -> bool {
        let mut token = null_mut();
        // SAFETY: `token` se cierra abajo.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return false;
        }
        let mine = [TokenUser, TokenOwner].into_iter().any(|what| {
            // De sobra para un identificador (68 bytes), y alineado para el puntero con el que empiezan las dos respuestas.
            let mut said = [0u64; 32];
            let mut size = 0;
            // SAFETY: se da el tamaño de verdad de `said`; si la llamada sale bien, empieza por un puntero a dentro de él.
            unsafe {
                GetTokenInformation(
                    token,
                    what,
                    said.as_mut_ptr().cast(),
                    size_of_val(&said) as u32,
                    &mut size,
                ) != 0
                    && EqualSid(*said.as_ptr().cast::<PSID>(), owner) != 0
            }
        });
        // SAFETY: lo abrió esta función.
        unsafe { CloseHandle(token) };
        mine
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
            let turns = Arc::new(Semaphore::new(AT_ONCE));
            while let Ok(turn) = turns.clone().acquire_owned().await {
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
                    drop(turn);
                });
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use tokio::net::windows::named_pipe::ClientOptions;

    #[tokio::test]
    async fn la_tuberia_propia_se_reconoce_y_contesta() {
        let dir = std::env::temp_dir().join(format!("cuadra-tuberia-{}", std::process::id()));
        let listener = Listener::bind(&dir, "prueba").unwrap();
        assert!(
            Listener::bind(&dir, "prueba").is_err(),
            "nadie más toma el nombre"
        );
        tokio::spawn(listener.serve(|line| async move { line.trim().to_uppercase() }));
        let pipe = ClientOptions::new()
            .open(place::link_in(&dir, "prueba"))
            .unwrap();
        assert!(same_user(&pipe));
        let mut pipe = BufReader::new(pipe);
        pipe.write_all(b"hola\n").await.unwrap();
        let mut said = String::new();
        pipe.read_line(&mut said).await.unwrap();
        assert_eq!(said, "HOLA\n");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::io::{BufRead, Read, Write};
    use std::os::unix::net::UnixStream;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// La carpeta de la prueba, que se va con ella.
    struct Folder(std::path::PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn serving<F>(
        name: &str,
        handler: impl Fn(String) -> F + Clone + Send + Sync + 'static,
    ) -> (tokio::runtime::Runtime, String, Folder)
    where
        F: Future<Output = String> + Send + 'static,
    {
        let dir = std::env::temp_dir().join(format!("cs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let listener = {
            let _inside = runtime.enter();
            Listener::bind(&dir, "prueba").unwrap()
        };
        runtime.spawn(listener.serve(handler));
        let link = place::link_in(&dir, "prueba");
        (runtime, link, Folder(dir))
    }

    #[test]
    fn only_a_few_are_answered_at_once() {
        let now = Arc::new(AtomicUsize::new(0));
        let top = Arc::new(AtomicUsize::new(0));
        let (most, running) = (top.clone(), now.clone());
        let (_runtime, link, _folder) = serving("tope", move |_| {
            let (now, top) = (running.clone(), most.clone());
            async move {
                top.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(100)).await;
                now.fetch_sub(1, Ordering::SeqCst);
                "{}".into()
            }
        });
        let clients: Vec<_> = (0..100)
            .map(|_| {
                let link = link.clone();
                std::thread::spawn(move || {
                    let mut stream = UnixStream::connect(link).unwrap();
                    stream.write_all(b"x\n").unwrap();
                    let mut answer = String::new();
                    std::io::BufReader::new(stream)
                        .read_line(&mut answer)
                        .unwrap();
                    assert_eq!(answer, "{}\n");
                })
            })
            .collect();
        for client in clients {
            client.join().unwrap();
        }
        assert!(top.load(Ordering::SeqCst) <= 32, "{top:?} a la vez");
    }

    #[test]
    fn one_who_never_reads_is_let_go() {
        const BIG: usize = 4 * 1024 * 1024;
        let (_runtime, link, _folder) = serving("sordo", |_| async { "a".repeat(BIG) });
        let mut stream = UnixStream::connect(link).unwrap();
        stream.write_all(b"x\n").unwrap();
        std::thread::sleep(Duration::from_secs(1));
        let mut got = Vec::new();
        stream.read_to_end(&mut got).unwrap();
        assert!(got.len() < BIG, "se quedó esperando: {}", got.len());
    }
}
