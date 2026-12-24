# Licencias de terceros

Este archivo lista las dependencias directas de Cuadra y los recursos de terceros que se distribuyen o se usan en el desarrollo. Las licencias de npm se leyeron del campo `license` de `node_modules/<paquete>/package.json`; las de las crates, del `Cargo.toml` de cada crate en el registro local de Cargo, con la versión fijada en `src-tauri/Cargo.lock`. Las dependencias transitivas no se listan una a una (ver la sección de copyleft).

## Dependencias de npm (`package.json`)

### dependencies

| Paquete | Versión | Licencia (SPDX) | Proyecto |
|---|---|---|---|
| @fontsource-variable/radio-canada | 5.3.1 | OFL-1.1 | https://fontsource.org/fonts/radio-canada |
| @sqlite.org/sqlite-wasm | 3.54.1-build1 | Apache-2.0 | https://github.com/sqlite/sqlite-wasm |
| @tanstack/react-query | 5.108.4 | MIT | https://tanstack.com/query |
| @tanstack/react-virtual | 3.14.28 | MIT | https://tanstack.com/virtual |
| @tauri-apps/api | 2.12.5 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |
| date-fns | 4.4.0 | MIT | https://github.com/date-fns/date-fns |
| lucide-react | 1.81.0 | ISC | https://lucide.dev |
| papaparse | 5.7.1 | MIT | https://www.papaparse.com/ |
| pdfjs-dist | 6.5.438 | Apache-2.0 | https://mozilla.github.io/pdf.js/ |
| react | 19.3.1 | MIT | https://react.dev/ |
| react-dom | 19.3.1 | MIT | https://react.dev/ |
| react-router | 8.5.3 | MIT | https://github.com/remix-run/react-router |
| read-excel-file | 9.3.20 | MIT | https://gitlab.com/catamphetamine/read-excel-file |
| workbox-window | 7.4.1 | MIT | https://github.com/GoogleChrome/workbox |
| write-excel-file | 4.1.1 | MIT | https://gitlab.com/catamphetamine/write-excel-file |
| zustand | 5.1.0 | MIT | https://github.com/pmndrs/zustand |
| zxing-wasm | 3.1.9 | MIT | https://github.com/Sec-ant/zxing-wasm |

### devDependencies

Solo se usan para compilar, probar y generar iconos; no se distribuyen en la aplicación.

| Paquete | Versión | Licencia (SPDX) | Proyecto |
|---|---|---|---|
| @material/material-color-utilities | 0.3.0 | Apache-2.0 | https://github.com/material-foundation/material-color-utilities |
| @playwright/test | 1.65.1 | Apache-2.0 | https://playwright.dev |
| @tauri-apps/cli | 2.12.6 | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |
| @types/node | 26.6.11 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/papaparse | 5.5.2 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/react | 19.3.3 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/react-dom | 19.3.0 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @vite-pwa/assets-generator | 2.0.0 | MIT | https://github.com/vite-pwa/assets-generator |
| @vitejs/plugin-react | 6.3.0 | MIT | https://github.com/vitejs/vite-plugin-react |
| typescript | 7.0.2 | Apache-2.0 | https://www.typescriptlang.org/ |
| vite | 8.4.0 | MIT | https://vite.dev |
| vite-plugin-pwa | 2.0.0 | MIT | https://github.com/vite-pwa/vite-plugin-pwa |
| vitest | 5.1.2 | MIT | https://vitest.dev |

### Sitio público (`site/package.json`)

Solo compilan el sitio. Lo que se publica es HTML, CSS, imágenes y la fuente Archivo; ninguno de estos paquetes viaja en él.

| Paquete | Versión | Licencia (SPDX) | Proyecto |
|---|---|---|---|
| astro | 7.5.2 | MIT | https://astro.build |
| fontkit | 3.1.1 | MIT | https://github.com/foliojs/fontkit |
| sharp | 0.35.6 | Apache-2.0 | https://sharp.pixelplumbing.com |

`sharp` usa libvips (LGPL-3.0-or-later) como biblioteca aparte, en binarios `@img/sharp-libvips-*` que se descargan al instalar. Cuadra no la modifica ni la distribuye.

## Crates de Rust (`src-tauri/Cargo.toml`)

| Crate | Versión (Cargo.lock) | Licencia (SPDX) | Proyecto |
|---|---|---|---|
| tauri | 2.12.7 | Apache-2.0 OR MIT | https://tauri.app/ |
| tauri-build (build-dependency) | 2.7.6 | Apache-2.0 OR MIT | https://tauri.app/ |
| tauri-plugin-dialog | 2.8.4 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace |
| tauri-plugin-fs (solo Android) | 2.7.1 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace |
| tauri-plugin-single-instance (solo escritorio) | 2.5.5 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace |
| tauri-plugin-window-state (solo escritorio) | 2.5.0 | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace |
| percent-encoding | 2.3.2 | MIT OR Apache-2.0 | https://github.com/servo/rust-url |
| rusqlite (features `bundled`, `limits`) | 0.43.0 | MIT | https://github.com/rusqlite/rusqlite |
| serde | 1.0.229 | MIT OR Apache-2.0 | https://serde.rs |
| serde_json | 1.0.154 | MIT OR Apache-2.0 | https://github.com/serde-rs/json |

### Puente con otras IA (`src-tauri/puente/Cargo.toml`)

El ejecutable `cuadra`, y la parte de la app que le contesta.

| Crate | Versión (Cargo.lock) | Licencia (SPDX) | Proyecto |
|---|---|---|---|
| rmcp (features `server`, `transport-io`) | 3.17.0 | Apache-2.0 | https://github.com/modelcontextprotocol/rust-sdk |
| tokio | 1.54.1 | MIT | https://tokio.rs |
| toml_edit | 0.25.21 | MIT OR Apache-2.0 | https://github.com/toml-rs/toml |
| windows-sys (solo Windows) | 0.61.2 | MIT OR Apache-2.0 | https://github.com/microsoft/windows-rs |

## Bibliotecas de Android (`src-tauri/gen/android/app/build.gradle.kts`)

Las pone la plantilla de Tauri: `androidx.webkit` 1.14.0, `androidx.appcompat` 1.7.1, `androidx.activity` 1.10.1, `androidx.lifecycle` 2.10.0 y `com.google.android.material` 1.12.0, todas Apache-2.0. El envoltorio de Gradle (`gradlew`, `gradle-wrapper.jar`) también es Apache-2.0 y solo se usa para compilar.

## Recursos incluidos

### Fuente Radio Canada

- Licencia: SIL Open Font License 1.1 (OFL-1.1).
- Se distribuye mediante `@fontsource-variable/radio-canada`, que incluye el texto de la licencia en su archivo `LICENSE`.
- Titulares de derechos: The Radio-Canada Project Authors (https://github.com/cbcrc/radiocanadafonts).
- La OFL permite usar, incrustar y redistribuir la fuente con el software, siempre que se conserve el aviso de derechos y la licencia, y que la fuente no se venda por separado.

### Fuente Shantell Sans (solo en el sitio)

- Licencia: SIL Open Font License 1.1 (OFL-1.1). El texto completo está en `site/src/fonts/cuadra-mano.LICENSE.txt` y en la página de licencias del sitio.
- Titulares de derechos: The Shantell Sans Project Authors (https://github.com/arrowtype/shantell-sans).
- `site/src/fonts/cuadra-mano.woff2` es un recorte de la fuente: solo lleva los caracteres que se escriben a mano en la portada.

### SQLite

- Licencia: dominio público (https://www.sqlite.org/copyright.html).
- Se usa por dos vías: la compilación WebAssembly de `@sqlite.org/sqlite-wasm` (la capa de empaquetado npm es Apache-2.0) y el SQLite en C que `rusqlite` compila con la feature `bundled`. Ambos contienen el código de SQLite, de dominio público.

### PDF.js

- Licencia: Apache-2.0, texto en el `LICENSE` de `pdfjs-dist`. Titular: Mozilla Foundation.
- Se distribuye la compilación «legacy» (`legacy/build/pdf.mjs`, su worker y el de dibujo), sin modificar. No se incluyen los mapas de caracteres, las fuentes ni los perfiles de color del paquete. Tampoco su dependencia opcional `@napi-rs/canvas`, que se deja sin instalar (`pnpm-workspace.yaml`).
- De sus módulos WebAssembly viajan dos, para ver las hojas escaneadas, sin modificar: `jbig2.wasm` (CCITT y JBIG2; del código de PDFium, licencia BSD de 3 cláusulas, con el envoltorio de Mozilla, Apache-2.0) y `openjpeg.wasm` (JPEG 2000; OpenJPEG, BSD de 2 cláusulas).

### ZXing-C++

- Se distribuye `zxing_reader.wasm`, el lector de códigos que trae `zxing-wasm`, sin modificar. El envoltorio de JavaScript es MIT (Copyright (c) 2023 Ze-Zheng Wu); el motor compilado es ZXing-C++ (https://github.com/zxing-cpp/zxing-cpp), Apache-2.0.
- Solo se incluye el lector. El generador de códigos del paquete, que lleva Zint, no viaja en la aplicación.

### Iconos Lucide

- Licencia: ISC (https://lucide.dev/license), a través de `lucide-react`.
- Parte de los iconos de Lucide derivan de Feather (MIT).
- El `LICENSE` del paquete lleva el aviso "Copyright (c) 2026 Lucide Icons and Contributors" y, para los iconos derivados de Feather, el aviso MIT de ese proyecto.

### Iconos de otros programas (`src/features/connections/glyphs.ts`)

- Claude, Claude Code, ChatGPT (OpenAI) y Antigravity: trazos de Lobe Icons (`@lobehub/icons-static-svg` 1.107.0), licencia MIT, Copyright (c) 2023 LobeHub (https://github.com/lobehub/lobe-icons).
- T3 Code: trazo de su repositorio, licencia MIT, Copyright (c) 2026 T3 Tools Inc. (https://github.com/pingdotgg/t3code).
- La licencia cubre el dibujo, no la marca: cada nombre y cada logotipo es de su dueño. Cuadra los usa solo para que se reconozca el programa que se conecta, a un color, y no tiene relación con ninguno.

### Skill modern-web-guidance (GoogleChrome)

- Ubicación: `.claude/skills/modern-web-guidance`.
- Licencia: Apache-2.0. El archivo `LICENSE` de la carpeta contiene el texto estándar de la Apache License 2.0 (versión 2.0, enero de 2004). Incluye la plantilla del apéndice sin rellenar (`Copyright [yyyy] [name of copyright owner]`), así que no declara titular concreto.
- No hay archivo `NOTICE` en la carpeta, por lo que no hay avisos adicionales que reproducir.
- Es una herramienta de desarrollo para el asistente de código; no forma parte de la aplicación distribuida.

## Copyleft

- Al compilar el sitio, `sharp` trae libvips (LGPL) como dependencia transitiva; ver arriba.
- No hay ninguna dependencia directa con licencia GPL, AGPL, LGPL ni MPL. Todas las directas son MIT, ISC, Apache-2.0, OFL-1.1 o dobles de MIT/Apache-2.0. SQLite, de dominio público, va incluido dentro de `@sqlite.org/sqlite-wasm` y de `rusqlite`.
- Dependencias transitivas con MPL-2.0 (copyleft débil, a nivel de archivo) en `src-tauri/Cargo.lock`, con la licencia leída en el registro local de Cargo: `option-ext` 0.2.0, `cssparser` 0.37.0, `cssparser-macros` 0.7.1, `dtoa-short` 0.3.5 y `selectors` 0.38.0. El lockfile también fija `cssparser` 0.38.0 y `selectors` 0.41.0, que no están descargados; su licencia no se pudo leer, aunque es de esperar que sea la misma. `option-ext` llega por `dirs-sys` y `dirs` (que usan `tauri`, `tauri-build`, `tray-icon` y `wry`); `cssparser` y `selectors` llegan por `dom_query`, que usan `tauri-utils` y `wry`. MPL-2.0 exige publicar las modificaciones a esos archivos si se modifican; usarlas sin modificar como dependencia no impone obligaciones sobre el código propio. Cuadra no las modifica.
- No se auditó el árbol transitivo completo, ni el de npm ni el de Cargo. Antes de una distribución pública conviene generarlo con una herramienta como `cargo license` o `cargo deny` para Rust y `pnpm licenses list` para npm.

## Nota sobre la investigación previa

`docs/RESEARCH.md` estudió proyectos con licencia copyleft (AGPL y GPL, entre ellos Firefly III, Sure, Maybe Finance y Wallos) solo como referencia de ideas de comportamiento. No se copió código, textos, esquemas ni recursos gráficos de ellos.
