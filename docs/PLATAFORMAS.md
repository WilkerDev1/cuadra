# Plataformas

Cuadra es la misma web en todas partes. En escritorio y Android va dentro de una cáscara de Tauri 2 que aporta SQLite nativo, los diálogos de archivos y lo propio de cada sistema. Cómo está hecha: [ARCHITECTURE.md, 7.3](ARCHITECTURE.md).

## Qué está probado

Fecha de esta tabla: 24 de diciembre de 2026, versión 0.2.0-beta.1. «Sin probar» quiere decir justo eso: puede que funcione, pero nadie lo ha visto.

| Sistema | Estado | Dónde se probó |
|---|---|---|
| Navegador y PWA | La versión principal | Chromium, con las pruebas de `e2e/` |
| Linux (escritorio) | Compila y está recorrido | Arch Linux x86-64, WebKitGTK 2.54, Wayland y X11, en una sesión gráfica virtual |
| Android | Compila y está recorrido en el emulador | Emulador con Android 16 (x86-64) |
| Android en un teléfono real (ARM) | El APK lleva el código ARM de 64 bits, **sin probar** | |
| Windows | **Sin compilar ni probar** aquí; `release.yml` lo compila | |
| macOS | **Sin compilar ni probar** aquí; `release.yml` lo compila | |
| iOS | No existe | |

### Función por función

«Sí» es que se hizo a mano y se vio funcionar.

| Función | Linux | Android (emulador) |
|---|---|---|
| Cargar los ejemplos, anotar, cerrar y reabrir con los datos | Sí | Sí |
| Abrir un libro de la versión anterior y pasarlo al esquema nuevo | Sí (8.625 movimientos) | Sí, instalando el APK nuevo encima del anterior |
| Guardar un respaldo con el diálogo del sistema | Sí | Sí (8,7 MB en Descargas) |
| Elegir un respaldo y restaurarlo | Sí | Sí (un espacio de 1.177 movimientos) |
| Cancelar al guardar avisa y no da el respaldo por hecho | Sí | Sí |
| Tema claro y oscuro del sistema | Sí | Sí, barras incluidas |
| Una sola ventana, tamaño y posición recordados | Sí | No aplica |
| Atrás: cierra el teclado, luego la hoja, luego vuelve a Inicio y sale | No aplica | Sí |
| Teclado: el botón de guardar queda por encima | No aplica | Sí |
| Girar la pantalla sin perder lo que se ve | No aplica | Sí |
| Compartir un texto desde otra app hacia Cuadra | No aplica | Sí, con la app abierta y cerrada |
| Compartir un archivo (Excel, CSV, del banco, respaldo) hacia Cuadra | No aplica | Sí, en el emulador (Android 16): con la app cerrada, abierta y bloqueada |
| Imprimir un informe | Sin probar | Se ve la vista previa; sin imprimir en papel |
| Icono adaptable | No aplica | Sí. El monocromo, sin mirar |

### Lo que se sabe que va peor

- **Los ejemplos tardan en Android.** Son unas 22.500 consultas a SQLite, una a una, y en Android cada una es un viaje de ida y vuelta entre la pantalla y Rust. En el emulador tardaron 2 minutos y 11 segundos; en Linux, 31 segundos. En un teléfono real no se ha medido. Anotar un movimiento son unas 20 consultas. El arreglo de fondo sería cargarlos desde un respaldo ya hecho.
- **El emulador dibuja por software y, con el equipo cargado, cada cuadro tarda cerca de un segundo.** Las respuestas de Rust esperan a ese mismo hilo, así que la app parece lenta: leer un texto compartido llegó a tardar más de 30 segundos, y 9 con el equipo más libre. También salieron tres avisos de «no responde» al abrir la app con el equipo sin CPU ni memoria; Ajustes de Android tardaba entonces 6 segundos en abrir. Con más margen abre en 1,2 segundos y no hubo avisos. Falta confirmarlo todo en un teléfono.
- **Si se cierra la app mientras carga los ejemplos**, queda un espacio de ejemplo a medias. Se puede eliminar.

## Dónde quedan los datos

| Sistema | Carpeta |
|---|---|
| Linux | `~/.local/share/app.cuadra.desktop/cuadra-2.sqlite3` |
| Windows | `%APPDATA%\app.cuadra.desktop\cuadra-2.sqlite3` |
| macOS | `~/Library/Application Support/app.cuadra.desktop/cuadra-2.sqlite3` |
| Android | Almacenamiento privado de la app. Se borra al desinstalarla o al borrar sus datos |

El navegador y la app nativa son libros distintos, aunque estén en el mismo equipo. Para pasar de uno a otro: respaldo y restaurar.

En Android, la copia de seguridad de Google no incluye el libro; el traspaso directo de un teléfono a otro, sí.

## Dos ejecutables

En escritorio el paquete lleva `cuadra-app`, que es la ventana, y `cuadra`, el ayudante que usan los programas de IA y la terminal ([ARCHITECTURE.md, 3.21](ARCHITECTURE.md)). Los dos van en la misma carpeta y uno sin el otro no conecta nada.

| Sistema | Dónde queda `cuadra` | Estado |
|---|---|---|
| Linux, deb y rpm | `/usr/bin/cuadra`, ya en la ruta | El deb lleva los dos en `/usr/bin` (mirado por dentro). Sin instalar ninguno |
| Linux, AppImage | Copia en `~/.local/share/app.cuadra.desktop/puente/bin/`, que se renueva al arrancar | Sin probar |
| Windows | Copia en `%APPDATA%\app.cuadra.desktop\puente\bin\`. No se pone en el `PATH` | Solo se comprobaron los tipos |
| macOS | Dentro de `Cuadra.app` | Solo se comprobaron los tipos. `release.yml` comprueba que los dos ejecutables lleven las dos arquitecturas |

- **Antes de mandar la clave, el ayudante comprueba que quien contesta es del mismo usuario**: en Linux y macOS, por el socket; en Windows, por el dueño de la tubería. En la duda no conecta.
- **`pnpm tauri dev` no compila el ayudante.** Para probar las conexiones en desarrollo, antes: `cargo build --bin cuadra` dentro de `src-tauri`.
- **Con otro identificador** (`--config '{"identifier":"app.cuadra.pruebas"}'`) la app usa otra carpeta de datos y no toca el libro de siempre. La entrada que escribe en los programas lleva entonces `CUADRA_ENLACE` con la ruta de su enlace.

## Compilar

Hace falta en todos los sistemas: Node 26, pnpm (la versión de `packageManager` en `package.json`; `corepack enable` la instala) y Rust 1.90 o posterior con [rustup](https://rustup.rs). La primera compilación tarda varios minutos y ocupa unos gigas en `src-tauri/target`.

```bash
pnpm install
pnpm tauri dev                 # con recarga en caliente
pnpm tauri build --no-bundle   # solo el ejecutable
pnpm tauri build               # el ejecutable y los instaladores de tu sistema
```

No uses `cargo build` a secas: el ejecutable buscaría la web en `localhost:5173`.

### Windows

1. **Herramientas de C++ de Microsoft.** Instala [Build Tools para Visual Studio](https://visualstudio.microsoft.com/es/visual-cpp-build-tools/) y marca «Desarrollo para el escritorio con C++». Rust y SQLite no compilan sin ellas.
2. **WebView2.** Viene con Windows 11 y con Windows 10 al día. Si falta, instala el «Evergreen Bootstrapper» desde la [página de WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).
3. **Rust** con [rustup-init.exe](https://rustup.rs). Tiene que decir `stable-x86_64-pc-windows-msvc` (`rustup show`); el de `gnu` no sirve.
4. **Node 26**, y luego `corepack enable` en una terminal de administrador.
5. Cierra y abre la terminal para que tome el `PATH`, y compila como arriba.

Si algo falla:

- `link.exe not found`: falta el paso 1, o la terminal es anterior a instalarlo.
- PowerShell no deja ejecutar `pnpm`: usa `pnpm.cmd`, o `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- La compilación va muy lenta o se bloquean archivos: excluye la carpeta del proyecto en Windows Defender. No la pongas dentro de OneDrive.
- Rutas demasiado largas: clona cerca de la raíz (`C:\dev\cuadra`).

El instalador queda en `src-tauri\target\release\bundle\nsis\`. Como va sin firmar, SmartScreen avisa: «Más información» y «Ejecutar de todas formas».

### Linux

Debian y Ubuntu (22.04 o posterior):

```bash
sudo apt install build-essential curl file libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev patchelf
```

Fedora:

```bash
sudo dnf install webkit2gtk4.1-devel openssl-devel librsvg2-devel patchelf && sudo dnf group install c-development
```

Arch:

```bash
sudo pacman -S --needed base-devel webkit2gtk-4.1 openssl librsvg patchelf
```

Si la ventana sale en blanco (pasa con algunos controladores de NVIDIA): `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./cuadra-app`. Con esa variable, o sin composición acelerada por otra causa, las pantallas cambian sin animación, porque ahí WebKitGTK cierra la página al animar el cambio.

### macOS

`xcode-select --install` y compila como arriba. Sin firma de Apple, la primera vez hay que abrir la app desde Ajustes del Sistema, en Privacidad y seguridad.

### Android

Se puede compilar desde Windows, Linux o macOS. Lo más cómodo es instalar [Android Studio](https://developer.android.com/studio) y, en su SDK Manager, marcar:

- Android SDK Platform 37 y SDK Build-Tools 36
- NDK (Side by side) 27.2.12479018
- Android SDK Command-line Tools

Variables de entorno (ajusta las rutas; en Windows el SDK suele estar en `%LOCALAPPDATA%\Android\Sdk`):

```bash
export JAVA_HOME=/ruta/al/jdk-21           # vale el de Android Studio (carpeta jbr)
export ANDROID_HOME=$HOME/Android/Sdk
export NDK_HOME=$ANDROID_HOME/ndk/27.2.12479018
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
```

```bash
pnpm tauri android dev                                    # en un emulador o un teléfono con depuración USB
pnpm tauri android build --apk --target aarch64           # APK para teléfonos de hoy
pnpm tauri android build --apk --target aarch64 armv7 x86_64
```

El APK queda en `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. En Windows hay que activar antes el «Modo para desarrolladores»: Tauri crea enlaces simbólicos.

**`src-tauri/gen/android` está en git, y no se regenera.** Ahí vive código nuestro que `tauri android init` no sabe crear: `MainActivity.kt` (barras del sistema, teclado, texto compartido, impresión), el manifest sin permiso de INTERNET, las reglas de copia de seguridad, el icono adaptable y la firma. Lo que Tauri vuelve a generar en cada compilación lo excluyen los `.gitignore` de dentro. Al subir de versión de Tauri conviene generar uno nuevo en otra carpeta y comparar.

Los iconos salen de `src-tauri/icons/android-src/`: `pnpm tauri icon src-tauri/icons/android-src/iconos.json -o <carpeta>` y se copian los `mipmap-*` a `gen/android/app/src/main/res/`.

## Publicar una versión

1. Sube la versión en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/puente/Cargo.toml`, `src-tauri/Cargo.lock` y `APP_VERSION` (`src/core/services/backup.ts`). `version.test.ts` comprueba que coinciden.
2. Pon la fecha en `site/src/content/novedades/`.
3. `git tag v0.2.0 && git push origin v0.2.0`. Con guion (`v0.2.0-beta.1`) sale marcada como versión de prueba.
4. `.github/workflows/release.yml` compila Linux (deb, rpm, AppImage), Windows (instalador), macOS (dmg universal) y Android (APK), y deja un **borrador** de release con `SHA256SUMS.txt`.
5. Alguien descarga, prueba y publica el borrador.
6. Vuelve a publicar el sitio con `CUADRA_RELEASES=1`: las descargas salen de la última versión publicada, también si es de prueba.

Lo publicado no se toca: las migraciones de una versión que ya salió no se cambian, solo se añaden otras.

El dmg vale para los dos tipos de Mac: Tauri une las dos versiones de la ventana, y `scripts/ayudante-universal.mjs`, las del ayudante.

Para compilar los instaladores sin etiqueta ni release, sube la rama como `ensayo/lo-que-sea`: quedan en la propia ejecución, en Actions.

### Firma

**Android** ya tiene clave propia, en los secretos del repositorio. Una persona del equipo guarda la original fuera de él, con copia: si se pierde, no hay más actualizaciones, porque Android solo actualiza una app si la versión nueva lleva la misma firma. La huella del certificado, para comprobar un APK con `apksigner verify --print-certs`:

```
78:39:84:2C:11:CF:EF:4E:39:14:01:B7:3A:35:C9:D1:97:95:4A:94:2D:7C:E0:55:45:FC:4B:39:17:19:0B:C0
```

Una copia del repositorio sin esos secretos firma con una clave de usar y tirar y el archivo lleva «prueba» en el nombre: para cambiar de versión hay que desinstalar, **y eso borra el libro**. **Windows y macOS** van sin firmar.

| Secreto de GitHub | Contenido | ¿Lo usa ya `release.yml`? |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 cuadra.jks` | Sí |
| `ANDROID_KEYSTORE_PASSWORD` | Contraseña del almacén | Sí |
| `ANDROID_KEY_ALIAS` | `cuadra` | Sí |
| `ANDROID_KEY_PASSWORD` | Contraseña de la clave | Sí |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` | Certificado «Developer ID» (.p12 en base64), su contraseña y su nombre. Exige la cuenta de pago de Apple | No: hay que pasarlos como variables al paso de compilar |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Para que Apple certifique la app (notarización) | No, igual que los anteriores |
| Windows | Un certificado de firma de código o un servicio de firma en la nube; se configura en `bundle.windows` de `tauri.conf.json` | No |

Para firmar en local, crea `src-tauri/gen/android/keystore.properties` (git lo ignora) con `storeFile` (ruta absoluta), `storePassword`, `keyAlias` y `keyPassword`. Sin ese archivo se usa la clave de depuración de tu máquina.
