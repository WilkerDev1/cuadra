# Primeros pasos

De cero a Cuadra abierta en tu equipo, y de ahí a tu primer PR. Si algo no sale, mira [Errores típicos](#errores-típicos) antes de pedir ayuda.

Para la app web **no necesitas Rust** ni compiladores. Rust solo hace falta para empaquetar la app de escritorio.

## 1. Qué hay que instalar

| Programa | Versión | Comprueba con |
|---|---|---|
| Git | la actual | `git --version` |
| Node.js | 26 (la del CI) | `node -v` |
| pnpm | 12.21.0 (la fijada en `package.json`) | `pnpm -v` |

Sirve cualquier editor. Si no tienes uno, Visual Studio Code.

### Windows

Abre **PowerShell** y ejecuta:

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
```

Cierra PowerShell y ábrelo de nuevo. Permite los scripts de tu usuario, o `npm` y `pnpm` fallarán:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
git config --global core.longpaths true
```

`node -v` debe empezar por `v26`. Si no, descarga la 26 desde <https://nodejs.org>.

### macOS

```bash
xcode-select --install      # trae Git
```

Para Node, ve a <https://nodejs.org/es/download>, elige la versión 26 con **nvm** y copia los comandos que muestra. Con nvm no hace falta `sudo` para nada de lo que sigue.

### Linux

Instala Git con el gestor de tu distribución. Para Node, lo mismo que en macOS (nvm desde <https://nodejs.org/es/download>): el Node de muchas distribuciones es antiguo.

### pnpm (los tres sistemas)

```bash
npm install -g --allow-scripts=pnpm pnpm@12.21.0
pnpm -v
```

Si ya tenías otro pnpm, no pasa nada: dentro del proyecto cambia solo a la versión fijada. Corepack ya no viene con Node 26, no lo busques.

## 2. Dile a Git quién eres

```bash
git config --global user.name "Tu nombre"
git config --global user.email "tu-correo"
```

El repositorio es público y el correo queda en cada commit. Si no quieres que se vea, usa el correo privado que GitHub te da en *Settings → Emails → Keep my email addresses private*.

## 3. Clonar y ejecutar

En Windows, clona en una carpeta corta y fuera de OneDrive (por ejemplo `C:\dev`).

```bash
git clone https://github.com/wilkerdev1/cuadra.git
cd cuadra
pnpm install
pnpm revisar
pnpm dev
```

- `pnpm revisar` comprueba versiones, dependencias, puertos y navegador de pruebas, y dice qué hacer con cada cosa.
- `pnpm dev` deja la app en <http://localhost:5173>. Déjalo corriendo: la página se actualiza al guardar. Para pararlo, `Ctrl+C`.

## 4. Datos de ejemplo

En la bienvenida, pulsa **Ver con datos de ejemplo**. Crea varios negocios ficticios; tarda un momento.

Los datos se guardan en el navegador, **atados a esa dirección**: `localhost:5173`, `127.0.0.1:5173` y `localhost:5174` son tres bases distintas. Para empezar de cero en Chrome o Edge: `F12` → *Application* → *Storage* → *Clear site data*, y recarga.

## 5. Tu primera rama y tu primer PR

```bash
git switch main
git pull
git switch -c docs/mi-primer-cambio
```

Haz un cambio pequeño (una errata, un texto de `src/i18n/es/`) y míralo en el navegador. Después:

```bash
pnpm antes-de-subir          # tipos, pruebas y compilación
git status                   # comprueba qué vas a subir
git add ruta/del/archivo
git commit -m "docs: corrige una errata"
git push -u origin docs/mi-primer-cambio
```

La primera vez, Git abre el navegador para que entres en GitHub. Después, en la página del repositorio aparece **Compare & pull request**: púlsalo, rellena la plantilla y crea el PR.

Si `git push` responde `403` o `Permission denied`, no tienes permiso de escritura. Pide que te añadan como colaborador o haz un *fork* en GitHub, y apunta tu clon a él:

```bash
git remote rename origin upstream
git remote add origin https://github.com/TU-USUARIO/cuadra.git
git push -u origin docs/mi-primer-cambio
```

Las reglas del equipo están en [CONTRIBUTING.md](../CONTRIBUTING.md) y el reparto de tareas en [EQUIPO.md](EQUIPO.md).

## 6. Pruebas E2E (opcional)

Abren la app en un navegador de verdad y la usan. El CI las corre en cada PR, así que solo las necesitas si tocas pantallas o flujos.

```bash
pnpm exec playwright install chromium               # Windows y macOS, una vez
pnpm exec playwright install --with-deps chromium   # Linux, una vez (pide sudo)
pnpm prueba                                         # solo las que pasan por lo que cambiaste, con tipos y unitarias
pnpm e2e                                            # todas
pnpm e2e anotar                                     # solo un archivo de e2e/
```

Todas tardan varios minutos y compilan la app antes de empezar. `pnpm e2e` usa el puerto 4173; `pnpm prueba`, uno libre.

## Escritorio (opcional)

`pnpm tauri dev` necesita además Rust y las bibliotecas de tu sistema: <https://tauri.app/start/prerequisites/>. No hace falta para casi ninguna tarea.

## Errores típicos

**«la ejecución de scripts está deshabilitada en este sistema»** (Windows)
Falta `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`. Si el equipo no te deja cambiarlo, usa `npm.cmd` y `pnpm.cmd`, o la terminal **Git Bash**.

**`pnpm` o `node` «no se reconoce como comando»**
Cierra todas las terminales (y el editor) y ábrelas de nuevo.

**`EACCES` al instalar pnpm** (macOS o Linux)
Tu Node se instaló como administrador. Instálalo con nvm y repite.

**`Port 5173 is already in use`** o **`Found another Vite dev process`**
Ya hay un `pnpm dev` abierto, o el puerto lo usa otro programa. Cierra la otra terminal. Si no la encuentras:

```powershell
netstat -ano | findstr :5173     # Windows: el último número es el PID
taskkill /PID 1234 /F
```

```bash
lsof -i :5173                    # macOS y Linux
kill 1234
```

Puedes usar otro puerto con `pnpm dev --port 5174`, pero verás otra base de datos (ver sección 4).

**Las E2E fallan y el 4173 está ocupado**
Las pruebas usan lo que ya esté en ese puerto, aunque sea una versión vieja. Ciérralo o usa otro:

```powershell
$env:CUADRA_PORT=4300; pnpm e2e      # PowerShell
```

```bash
CUADRA_PORT=4300 pnpm e2e            # macOS y Linux
```

**`Filename too long`** (Windows)
`git config --global core.longpaths true` y clona cerca de la raíz, como `C:\dev\cuadra`.

**`EPERM` o `EBUSY` al instalar** (Windows)
Cierra `pnpm dev` y el editor, comprueba que la carpeta no esté en OneDrive y repite `pnpm install`.

**`CRLF will be replaced by LF`**
Es un aviso, no un error. El repositorio usa finales de línea LF y Git los corrige solo.

**«Cuadra está abierta en otra pestaña»**
Solo una pestaña puede usar la base. Cierra la otra o pulsa **Usar aquí**.

**Nada de lo anterior**
Ejecuta `pnpm revisar` y abre un issue con la plantilla **Fallo**, pegando la salida y el error completo.

## Qué se comprobó

En Linux: la instalación de pnpm con npm, `pnpm install` y `pnpm revisar` en un clon limpio, `pnpm dev`, los dos mensajes de puerto ocupado y `pnpm antes-de-subir`. **No se probó en Windows ni en macOS.** Tampoco los comandos de `winget`, `xcode-select`, nvm, PowerShell, `netstat` y `taskkill`, ni el push a GitHub. Si algo falla, corrige esta guía en tu primer PR.
