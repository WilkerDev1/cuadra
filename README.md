# Cuadra

Cuadra es una demo funcional de una libreta financiera (libro de caja, no partida doble) para negocios pequeños, contadores independientes y pymes. Registra entradas, salidas y transferencias entre cuentas, las filtra, las resume en gráficas e informes y deja rastro de cada cambio. No es un producto terminado: sirve para probar ideas.

**Sitio y guía: https://wilkerdev1.github.io/cuadra/** · **App: https://wilkerdev1.github.io/cuadra/app/**. Se puede instalar como app en Android y en escritorio desde el navegador. Los datos viven solo en el dispositivo; no hay servidor.

## Capturas

<p>
  <img src="docs/screens/demo-panel-escritorio-claro.png" alt="Panel de escritorio, tema claro" width="100%">
</p>
<p>
  <img src="docs/screens/demo-inicio-movil.png" alt="Inicio en móvil" width="260">
  &nbsp;
  <img src="docs/screens/demo-anotar-movil.png" alt="Anotar una salida en móvil con teclado numérico propio" width="260">
</p>
<p>
  <img src="docs/screens/demo-movimientos.png" alt="Lista de movimientos con filtros y totales" width="100%">
</p>
<p>
  <img src="docs/screens/demo-informe.png" alt="Informe resumido por categoría" width="100%">
</p>

## Qué puedes probar en la demo

- **Datos de ejemplo.** Desde la bienvenida se cargan cuatro espacios ficticios con unos 14 meses de actividad, generados con semilla fija: un colmado, un cliente de despacho contable, unas finanzas personales y una iglesia (organización sin fines de lucro).
- **Anotar.** Entrada, salida y transferencia, con teclado numérico propio en móvil (admite sumas, restas y multiplicaciones) y sugerencias de concepto.
- **Anotar varios.** Una sola hoja para escribir, pegar (también desde Excel) o fotografiar varios movimientos, compararlos con lo que suma el papel y guardarlos juntos en un lote que se puede anular o restaurar.
- **Plantillas.** Negocio pequeño, despacho contable, organización, finanzas personales y en blanco. Un espacio se guarda como plantilla y se exporta o importa como archivo.
- **Traer lo que ya tienes.** Un Excel, un CSV, un archivo del banco o una lista pegada, en una sola pantalla que enseña cómo quedará, pregunta solo lo dudoso y se deshace de un toque. Hay plantilla modelo descargable.
- **Exportar CSV y XLSX.** Desde Movimientos y desde los informes.
- **Respaldo y restauración.** Respaldo completo a un ZIP con el libro y las fotos aparte, que se abre con cualquier programa. Si el acceso tiene contraseña, sale cifrado con ella (`.cuadra`); si no, en claro. Antes de restaurar, Cuadra guarda una copia de lo que había y se puede volver a ella.
- **Acceso local.** Contraseña, pantalla de bloqueo, clave de recuperación, espera creciente tras intentos fallidos y bloqueo automático por inactividad configurable.
- **Historial.** Cada edición, anulación (con motivo) y restauración queda registrada, por movimiento y en general. Los movimientos no se borran, se anulan. Borrar un espacio entero sí elimina sus datos y su historial.
- **Informes.** Resumido y detallado, con vistas guardables, impresión a PDF, CSV y Excel.
- **Panel y resumen.** Panel de escritorio con gráficas que se adaptan al periodo (el mes día a día, el trimestre por semanas, el año y los 12 meses por mes; saldo con comparación del periodo anterior y lo programado a futuro) e interactivas (clic en una barra abre los movimientos que la forman), resumen por periodo y por cualquier campo, y una lista de pendientes con lo que toca pagar, cobrar o revisar.

## Cómo correrlo

Se usa Node 26 (la versión del workflow de GitHub Pages; `package.json` no declara `engines`) y pnpm (el repositorio fija `pnpm@12.21.0` en `packageManager`).

```bash
pnpm install
pnpm dev         # servidor de desarrollo (Vite)
pnpm prueba      # mientras trabajas: tipos, pruebas y recorridos de lo que cambiaste
pnpm test        # Vitest
pnpm lint        # tsc -b
pnpm build       # compilación web/PWA en dist/
pnpm build:pages # sitio público y app, como se publican, en dist-pages/
pnpm e2e         # Playwright (móvil 390x844 y escritorio 1440x900)
```

`pnpm e2e` compila la app y la sirve con `vite preview` en el puerto 4173. Usa el Chromium que tenga instalado Playwright.

El sitio público está en `site/` (Astro) y la guía de uso en `docs/guia/`. Para verlo mientras se edita: `pnpm --filter cuadra-site dev`.

Escritorio (Linux, Windows, macOS) y Android, con Tauri 2:

```bash
pnpm tauri build --no-bundle                      # el ejecutable de escritorio
pnpm tauri android build --apk --target aarch64   # el APK
```

Hacen falta Rust 1.90 o posterior y las herramientas de cada sistema. Los requisitos, qué está probado y qué no, y cómo se publica una versión: [docs/PLATAFORMAS.md](docs/PLATAFORMAS.md). No uses `cargo build` a secas: el ejecutable buscaría la web en `localhost:5173`.

## Stack y arquitectura

TypeScript, React 19 y Vite, con SQLite compilado a WASM como base local. La lógica de dominio es TypeScript puro y habla con la base a través de un único puerto asíncrono (`SqlDriver`), de modo que el mismo SQL corre en el navegador, en Node (pruebas) y en Tauri. Tauri 2 es solo una cáscara fina para escritorio y Android. Los montos son enteros en unidad menor, nunca flotantes. Detalle completo en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Capas:

- `src/features/`: pantallas, una carpeta por área; se registran solas en el shell y no se importan entre sí.
- `src/app/`: shell, enrutado, y lectura/mutación con TanStack Query invalidada por eventos del núcleo.
- `src/ui/` e `src/i18n/`: sistema de diseño y cadenas en español.
- `src/core/`: dominio sin DOM ni React: dinero, cuentas, movimientos, campos, consultas, historial, plantillas, respaldo, importación, cifrado y datos de ejemplo.
- `src/data/`: migraciones SQL y adaptadores del puerto: worker WASM con OPFS (con candado entre pestañas), respaldo en memoria más IndexedDB si no hay OPFS, `node:sqlite` para pruebas y Tauri con `rusqlite`.
- `src-tauri/`: cáscara nativa en Rust: comandos `db_*`, diálogo «Guardar como» y el proyecto de Android (`gen/android`).

## Decisiones de producto

Se partió de unos documentos de origen (inventario, especificación v2 y su análisis crítico). Lo que se tomó, lo que se cambió y lo que quedó fuera está en [docs/PLAN.md](docs/PLAN.md). Resumen:

**Se tomó** la idea central: libreta local con captura rápida, campos personalizables, historial de cambios, informes y respaldo, pensada para negocios pequeños y contadores.

**Se rediseñó**
- Un "libro" es una **cuenta** (dónde está el dinero). Fondo, centro de costo, categoría y contacto son campos de lista. Era el hueco más serio del modelo original.
- "Proyecto" pasó a llamarse **espacio**: un contador tiene uno por cliente.
- Lo específico de cada tipo de negocio vive en plantillas de datos, no en código.
- Traer datos lee CSV, XLSX, archivos del banco y texto con reglas fijas, sin IA.
- El acceso local protege lo que sale del equipo: la contraseña cifra los respaldos (AES-256-GCM con clave derivada por PBKDF2-SHA256).
- Stack: TypeScript, React y SQLite WASM para web/PWA, con Tauri 2 para escritorio, en lugar de Rust más escritorio solamente.

**Quedó fuera de la demo**
- Sincronización y servidor, y multiusuario: los datos son locales y no se decidió qué modelo de nube usar.
- Licencias y suscripción: no se construye la caja antes de saber qué se cobra.
- Asistente de IA: costo, privacidad (los datos no salen del equipo) y ningún usuario lo pidió.
- Respaldo a Drive: se cubre con archivo manual y copia local antes de operaciones destructivas.
- Conciliación bancaria, presupuestos, movimientos recurrentes, adjuntos y varias monedas. El modelo no los impide.
- App nativa para Android: la PWA instalable cubre Android.

## Límites conocidos

- **La base local no va cifrada.** La contraseña protege la entrada a la app y cifra los respaldos, pero quien tenga acceso al almacenamiento del dispositivo puede leer los datos.
- **El historial es honesto contra errores, no contra fraude.** Quien tenga el archivo puede alterarlo.
- **Tauri solo tiene prueba de humo en Linux (Wayland).** El binario arranca, carga la app incrustada y crea la base con las 12 tablas. No se recorrió la interfaz dentro de Tauri (no hay WebDriver de WebKitGTK), no se probó guardar un archivo con un clic real y no se probó Windows ni macOS.
- **No se probó la impresión real a PDF** (existe la vista imprimible con CSS `@media print`) **ni Safari/WebKit**. Las pruebas E2E corren en Chromium.
- **Una sola pestaña a la vez.** OPFS admite una sola conexión: la segunda pestaña muestra «Cuadra está abierta en otra pestaña» y ofrece tomar la base, con lo que la primera la cede. Sin OPFS, la base cae a memoria con volcado a IndexedDB.
- **El respaldo es un JSON de tablas**, no el archivo `.sqlite`. Las migraciones que cambien la forma de una tabla deberán traer su convertidor de respaldos (por ahora no hay ninguno registrado).
- **Los campos de tipo número se guardan como `REAL`**: sirven para cantidades, no para dinero.
- **Android nativo no existe** (faltan NDK y JDK 21 en el entorno de desarrollo); se usa la PWA.
- Estado de las pruebas al cierre de la Oleada 4 según la documentación: `pnpm test` con 980 pruebas y `pnpm e2e` con 33 en verde y 1 omitida (el panel en móvil).

## Licencia

El código de este repositorio se publica bajo la [licencia MIT](LICENSE). Las licencias de las dependencias de terceros están en [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
