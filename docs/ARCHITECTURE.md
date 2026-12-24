# Arquitectura de Cuadra

**Estado:** contrato técnico de la demo. Las firmas y el DDL de este documento son el punto de partida obligatorio para los implementadores. Si el código discrepa y el cambio es mejor, se corrige este documento en el mismo commit.

**Lectura previa:** [PLAN.md](PLAN.md) (alcance) y [DESIGN.md](DESIGN.md) (dirección visual). Este documento no define colores ni tipografías.

**Convenciones:** documentación e interfaz en español; código, identificadores, tablas y columnas en inglés. Las rutas de la URL van en español porque el usuario las ve.

---

## 0. Resumen en una pantalla

```
                ┌──────────────────────────────────────────────────────────┐
  React 19      │ src/features/<x>   (pantallas, una carpeta por área)     │
                │      │ usa                                               │
                │ src/app/data  (hooks TanStack Query + eventos)           │
                │ src/app/registry (tipos para registrarse en el shell)    │
                │ src/ui (sistema de diseño)   src/i18n (cadenas, formato) │
                └──────┼───────────────────────────────────────────────────┘
                       ▼ llama a la fachada `Cuadra`
  TS puro       ┌──────────────────────────────────────────────────────────┐
                │ src/core  dominio: tipos, Money, reglas, servicios, SQL  │
                │           depende solo del puerto SqlDriver (core/ports) │
                └──────┼───────────────────────────────────────────────────┘
                       ▼ implementa el puerto
  Adaptadores   ┌──────────────────────────────────────────────────────────┐
                │ src/data  migraciones .sql + runner                      │
                │   wasm/  sqlite-wasm + opfs-sahpool en Worker (+ candado)│
                │   wasm/  respaldo :memory: + IndexedDB si no hay OPFS    │
                │   node/  node:sqlite (solo pruebas)                      │
                │   tauri/ invoke → rusqlite (escritorio y Android)       │
                └──────────────────────────────────────────────────────────┘
  Rust          src-tauri: cáscara fina, 8 comandos db_* + guardar + el puente con otras IA (3.21)
```

Un solo dialecto SQL (SQLite ≥ 3.45, en la práctica 3.54.1 en WASM y en Node 26). El núcleo escribe ese SQL una vez y los tres adaptadores lo ejecutan sin traducir.

---

## 1. Estructura de carpetas

Un solo paquete pnpm. Nada de monorepo: la separación se hace con carpetas y con una prueba de dependencias (ver 1.3).

```
cuadra/
├── package.json                 # "type": "module"; scripts dev/build/test/lint/tauri
├── pnpm-lock.yaml
├── index.html                   # <div id="root">, meta theme-color, manifest lo inyecta vite-plugin-pwa
├── vite.config.ts               # react, pwa, worker format 'es', optimizeDeps.exclude sqlite-wasm, base './'
├── vitest.config.ts             # environment 'node', include src/**/*.test.ts, setupFiles src/test/setup.ts
├── tsconfig.json                # referencias a los dos de abajo; noEmit
├── tsconfig.app.json            # src/** excepto src/data/node/** y *.test.ts; lib DOM, WebWorker; sin @types/node
├── tsconfig.node.json           # vite/vitest config, src/data/node/**, **/*.test.ts, src/test/**; @types/node
├── playwright.config.ts         # e2e en Ola 4
├── public/                      # iconos PWA generados (192, 512, maskable-512), favicon.svg
├── docs/                        # PLAN, ARCHITECTURE, DESIGN, RESEARCH, LICENSES; guia/ (guía de uso, la publica el sitio)
├── site/                        # sitio público (Astro): portada, guía, legales, novedades. ADR-10
├── e2e/                         # pruebas Playwright (Ola 4)
├── scripts/
│   ├── gen-icons.ts             # @vite-pwa/assets-generator
│   └── pages/                   # arma y revisa dist-pages/ (sitio + app/ + service worker de relevo)
├── src-tauri/                   # cáscara Rust (sección 7.3)
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   └── src/{main.rs, lib.rs, db.rs}
└── src/
    ├── main.tsx                 # arranque: boot() → <App/>
    ├── vite-env.d.ts
    ├── core/                    # DOMINIO PURO. Sin React, sin DOM, sin node:*
    │   ├── index.ts             # export createCuadra + tipos públicos (la única entrada que usa la UI)
    │   ├── ports.ts             # SqlDriver, SqlExecutor, Clock, IdGen  (el puerto vive en el núcleo)
    │   ├── types.ts             # tipos de dominio
    │   ├── errors.ts            # DomainError + códigos
    │   ├── result.ts            # Result<T,E>
    │   ├── money.ts             # Money: parse/format/sum/allocate sin flotantes
    │   ├── dates.ts             # IsoDate, periodos relativos, rangos (date-fns)
    │   ├── ids.ts               # uuidv7 + IdGen por defecto
    │   ├── text.ts              # normalizeSearch (minúsculas, sin tildes)
    │   ├── events.ts            # ChangeEvent, EventBus
    │   ├── uow.ts               # unidad de trabajo: transacción + auditoría + eventos
    │   ├── compose.ts           # varias operaciones como una: ensayarla, y guardarla si da lo mismo (3.18)
    │   ├── gate.ts              # el driver de fuera: si `compose` se cuelga, lo que esperaba turno no se hace (3.18)
    │   ├── undo.ts              # la inversa de cada acción del historial, y deshacer un grupo (3.18)
    │   ├── author.ts            # con quién se hizo: lo que va en `audit_log.meta`
    │   ├── agent/               # las herramientas del asistente (3.19) y la puerta de las IA de fuera (3.21)
    │   │   ├── coverage.ts      # qué se hace con cada método de Cuadra; no compila si falta uno
    │   │   ├── session.ts       # quien las corre: valida, recorta y convierte los fallos en algo corregible
    │   │   ├── out.ts, schema.ts, refs.ts, filter.ts   # lo que sale, lo que entra, las referencias y el filtro
    │   │   ├── tools/           # una por archivo
    │   │   └── catalogo.json    # lo mismo como dato; lo escribe `pnpm build`
    │   ├── mutex.ts             # serializa llamadas y transacciones; lo usan `compose` y los adaptadores
    │   ├── recipes.ts           # TxFilter, GroupBy, ViewRecipe (v1) + validación/resolución
    │   ├── denominations.ts     # billetes y monedas por moneda, para el arqueo
    │   ├── signals.ts           # umbrales de las señales y su cálculo puro
    │   ├── split.ts             # repartir un total sin perder un centavo
    │   ├── attachments.ts       # topes, tipo por contenido y nombre de fotos y PDF
    │   ├── integrity/           # cadena del historial, verificación, códigos y periodos cerrados (3.10)
    │   ├── books/               # los libros: catálogo, reglas de la partida doble, sumas y estados (3.11)
    │   ├── sql/                 # SQL compartido (fragmentos y compilador de filtros)
    │   │   ├── filter.ts        # compileFilter(TxFilter) → { where, params }
    │   │   └── rows.ts          # mapeo fila SQL ↔ tipo de dominio
    │   ├── services/            # un archivo por servicio; cada uno exporta createXService(deps)
    │   │   ├── workspaces.ts
    │   │   ├── accounts.ts
    │   │   ├── transactions.ts  # create/update/void/restore/duplicate/transfer/opening/createMany
    │   │   ├── batches.ts       # anotar varios, total de control, anular lote
    │   │   ├── validation.ts    # validaciones duras y suaves
    │   │   ├── fields.ts        # campos y opciones (desactivar, fusionar)
    │   │   ├── queries.ts       # listado, totales, saldos, resumen, inicio
    │   │   ├── reports.ts       # informe resumido/detallado → ReportDocument
    │   │   ├── views.ts         # vistas guardadas (filtros, resúmenes, informes)
    │   │   ├── audit.ts         # AuditWriter (interno) + lectura
    │   │   ├── settings.ts
    │   │   ├── templates.ts     # aplicar plantilla JSON
    │   │   ├── backup.ts        # respaldo: exportar, comprobar, restaurar, copias
    │   │   ├── copies.ts        # cuántas copias automáticas se quedan; almacén en memoria
    │   │   ├── integrity.ts     # verificar el libro, emitir y buscar códigos
    │   │   ├── closings.ts      # cierre y reapertura de periodos
    │   │   ├── cash.ts          # arqueo de caja
    │   │   ├── signals.ts       # señales y su revisión
    │   │   ├── books.ts         # diario, mayor, balanza, estados y asientos de ajuste
    │   │   ├── available.ts     # disponible = saldo − apartado, en un solo sitio (3.13)
    │   │   ├── goals.ts         # apartados
    │   │   ├── budgets.ts       # topes y metas por categoría
    │   │   ├── receipts.ts      # SQL: qué es un recibo y qué movimientos van juntos
    │   │   ├── splits.ts        # dividir una compra y volver a juntarla
    │   │   ├── attachments.ts   # fotos y PDF
    │   │   └── importCsv.ts     # mapeo, vista previa, confirmación
    │   ├── tabular/             # celdas, fechas, montos y columnas de CSV y Excel (importar y conciliar)
    │   ├── statements/          # leer estados de cuenta, emparejar y proponer (3.12). Puro
    │   ├── archive/             # ZIP sin comprimir y cifrado por bloques, ambos por partes (3.7)
    │   ├── export/              # tablas neutras para CSV/XLSX a partir de ReportDocument
    │   │   ├── tabular.ts
    │   │   └── books.ts         # los libros como hojas
    │   └── demo/                # generador determinista de datos de ejemplo
    │       ├── prng.ts
    │       ├── colmado.ts
    │       ├── despacho.ts
    │       └── seed.ts
    ├── data/                    # ADAPTADORES del puerto + esquema
    │   ├── index.ts             # openDatabase(): elige adaptador, migra, devuelve SqlDriver
    │   ├── migrate.ts           # runner de migraciones
    │   ├── migrations/
    │   │   ├── index.ts         # [{ version: 1, name: 'init', sql }] (import '?raw')
    │   │   ├── 001_init.sql
    │   │   ├── 002_porvenir_y_control.sql
    │   │   ├── 003_perf_indexes.sql   # solo índices (docs/RENDIMIENTO.md)
    │   │   ├── 004_contabilidad.sql   # contactos, impuestos, facturas, conciliación, asientos… (PLAN-0.2 §9)
    │   │   ├── 005_tejido.sql         # enlaces contables con fecha, comprobantes, perfil fiscal, presentado, preguntas
    │   │   ├── 006_vida_diaria.sql    # suscripciones, corte de tarjeta, sanes y sus rondas; accounts.held_for
    │   │   ├── 007_adjuntos.sql       # índice de los archivos de un movimiento, quitados incluidos
    │   │   ├── 008_fiscal.sql         # detalle del perfil fiscal y de los comprobantes, cifras de lo presentado
    │   │   └── 009_fijos.sql          # deshacer un «Pagado» vuelve a pedir la fecha; se restaura lo que fue suscripción (dos disparadores)
    │   ├── copies.ts            # las copias automáticas en IndexedDB (`cuadra-2-copias`), aparte del libro
    │   ├── serialDriver.ts      # SqlDriver común: mutex + BEGIN IMMEDIATE/COMMIT/ROLLBACK + errores
    │   ├── errors.ts            # SqlError, DataError (fallos del adaptador), RAISE → DomainError
    │   ├── sha256.ts            # checksum de migraciones en JS puro (crypto.subtle no existe en http://ip-lan)
    │   ├── wasm/
    │   │   ├── db.worker.ts     # sqlite-wasm + opfs-sahpool / :memory:+IDB
    │   │   ├── wasmDriver.ts    # SqlDriver sobre postMessage con ids
    │   │   ├── protocol.ts      # mensajes worker ↔ cliente
    │   │   ├── workerHost.ts    # lógica del worker (probable en Node con MessageChannel)
    │   │   ├── tabLock.ts       # navigator.locks + BroadcastChannel ("usar aquí")
    │   │   └── idbStore.ts      # get/put de bytes en IndexedDB (libro sin OPFS e imágenes `snapshot:`)
    │   ├── node/
    │   │   └── nodeDriver.ts    # node:sqlite DatabaseSync envuelto en Promise (SOLO pruebas)
    │   └── tauri/
    │       └── tauriDriver.ts   # invoke('db_*')
    ├── templates/               # DATOS, no código
    │   ├── schema.ts            # tipo TemplateFile + validador
    │   ├── index.ts             # import.meta.glob('./*.json', { eager: true })
    │   ├── negocio.json
    │   ├── personal.json
    │   ├── despacho.json
    │   ├── organizacion.json
    │   └── blanco.json
    ├── app/                     # SHELL
    │   ├── App.tsx              # providers + RouterProvider
    │   ├── boot.ts              # openDatabase → createCuadra → estado de arranque
    │   ├── router.tsx           # createHashRouter a partir del registro
    │   ├── shell/               # privado del shell: BootView (carga, «abierta en otra pestaña», cedida,
    │   │                        # error), AppShell (+ avisos de solo-memoria y versión nueva), NavBar,
    │   │                        # Rail, SectionTabs, Anotar, ToastHost, NotFound, WorkspaceStatus, bootInfo
    │   ├── registry/            # PÚBLICO para features
    │   │   ├── types.ts         # FeatureModule, FeatureRoute, NavEntry, QuickAction, HomeCardDef...
    │   │   ├── collect.ts       # import.meta.glob('../../features/*/index.ts', { eager: true })
    │   │   ├── destinations.ts  # los ocho destinos fijos (DESIGN.md §5)
    │   │   ├── navigation.ts    # useGo(): navegar con transición de vista
    │   │   ├── links.ts         # resolveTo(), hrefOf()
    │   │   └── hooks.ts         # useDestinations(), useNav(), useQuickActions(), useHomeCards(), useSettingsSections()
    │   ├── data/                # PÚBLICO para features
    │   │   ├── CuadraProvider.tsx
    │   │   ├── queryClient.ts
    │   │   ├── useCuadraQuery.ts
    │   │   ├── useCuadraMutation.ts
    │   │   └── hooks.ts         # useWorkspace, useAccounts, useFields, useBalances, useSetting...
    │   ├── record/              # PÚBLICO: piezas de la ficha de un registro que usan varias features: Receipts (fotos
    │   │                        # y PDF), SplitParts (reparto), TaxChips, ChangeHistory (historial con palabras),
    │   │                        # ChangeLines (antes y después), relations
    │   ├── proposals/           # PÚBLICO: lo que propone o hace otra IA (3.22): ProposalCard, Waiting, Ink, EditingStrip,
    │   │                        # useProposed (rellenar un formulario con una propuesta)
    │   ├── moments/             # PÚBLICO: qué se celebra, se confirma o solo se responde (§5.1)
    │   ├── day/                 # DayWatcher: el día nuevo y los fijos vencidos de cada espacio (§5.1)
    │   └── state/
    │       ├── day.ts           # useToday(): el día de hoy, que cambia solo; PÚBLICO
    │       ├── useVirtualDays.ts # lista por días, virtualizada (Movimientos, Historial); PÚBLICO
    │       └── uiStore.ts       # zustand: tema, hoja abierta, borradores; PÚBLICO (solo lectura de tipos)
    ├── ui/                      # SISTEMA DE DISEÑO
    │   ├── tokens.css           # variables CSS (DESIGN.md)
    │   ├── base.css             # reset, tipografía, utilidades mínimas
    │   ├── index.ts
    │   ├── primitives/          # Button, IconButton, Card, Sheet, Dialog, ButtonGroup, Chip, Input,
    │   │                        # Select (con "+ Crear …"), Switch, DateField, Toast, EmptyState,
    │   │                        # Skeleton, List y ListItem (acciones al deslizar), InfoTip, Banner, Stack
    │   ├── domain/              # presentacionales con tipos del núcleo: AmountText, AmountKeypad,
    │   │                        # KindBadge, AccountChip, FieldInput, FilterChips, PeriodPicker
    │   └── charts/              # SVG a mano: Bars, Donut, Line, Sparkline (+ uPlot opcional)
    ├── i18n/
    │   ├── index.ts             # t(), useT(ns), tipos de claves
    │   ├── format.ts            # formatMoney, formatDate, formatRelativeDay, formatPeriod
    │   └── es/
    │       ├── index.ts         # import.meta.glob('./*.ts', { eager: true }) → diccionario
    │       ├── common.ts        # dueño: shell
    │       ├── errors.ts        # mensajes de DomainError y avisos (dueño: núcleo)
    │       └── <feature>.ts     # uno por feature, dueño: esa feature
    ├── features/                # UNA CARPETA POR ÁREA. Cada una exporta `feature` desde index.ts
    │   ├── workspaces/          # P-01 elegir espacio, archivar
    │   ├── onboarding/          # P-02 aviso, plantilla, moneda, saldos iniciales, datos de ejemplo
    │   ├── home/                # P-03 inicio (pinta las HomeCards del registro)
    │   ├── accounts/            # P-04 cuentas: lista, orden, archivo, la página de cada una y contar la caja
    │   ├── ledger/              # P-05 lista, ficha, dividir, cambiar varios, filtros guardados y lotes
    │   ├── capture/             # P-06 formulario + teclado, P-07 anotar varios, P-08 transferencia
    │   ├── upcoming/            # Por venir: agenda, fijos y suscripciones (un formulario y una ficha), proyección, presupuesto, apartados, repartir
    │   ├── insights/            # P-10 resumen que se abre por dentro, hasta los movimientos
    │   ├── reports/             # P-11 informes + exportación
    │   ├── audit/               # P-12 historial general
    │   ├── settings/            # P-13 configuración del espacio: campos, opciones, cuentas, vistas
    │   ├── import/              # P-18 traer datos: Excel, CSV, banco o lista
    │   ├── reconcile/           # Conciliar con el banco: empezar, la mesa, emparejar a mano y la terminada (3.12)
    │   ├── backup/              # P-14 respaldo y restauración + P-15 ajustes de instalación
    │   └── _gallery/            # galería del sistema de diseño (#/_ui), solo en dev
    └── test/
        ├── setup.ts
        ├── harness.ts           # createTestCuadra(): node:sqlite :memory: + migrate + reloj fijo
        └── architecture.test.ts # verifica las reglas de dependencia (1.3)
```

Cada feature sigue la misma forma interna:

```
src/features/<x>/
├── index.ts          # SOLO el descriptor `feature` (rutas lazy, nav, acciones, tarjetas). Liviano.
├── routes/           # componentes de pantalla (cargados con lazy)
├── components/       # piezas privadas de la feature
├── hooks.ts          # hooks privados que componen app/data
└── <x>.css           # estilos propios, solo con tokens
```

### 1.2 Por qué el puerto vive en `src/core/ports.ts`

El encargo pedía el puerto en `src/data`. Lo pongo en el núcleo (inversión de dependencias): los servicios del núcleo dependen del puerto, y si el puerto estuviera en `data`, el núcleo importaría `data`. `src/data/index.ts` reexporta los tipos para quien los busque allí. Los adaptadores importan el tipo desde `core/ports`.

### 1.3 Reglas de dependencia

| Capa | Puede importar | No puede importar |
|---|---|---|
| `core/**` | `core/**`, `date-fns`, `papaparse` (solo en `tabular/csv.ts`), tipos de `templates/schema.ts` | React, DOM (`window`, `document`), `node:*`, `data/**`, `app/**`, `ui/**`, `features/**` |
| `data/**` | `core/ports`, `core/errors`, `core/mutex`, `@sqlite.org/sqlite-wasm`, `@tauri-apps/api` | `core/services/**`, `app/**`, `ui/**`, `features/**`. `data/node/**` no lo importa nada fuera de pruebas |
| `templates/**` | `core/types` (solo `import type`) | todo lo demás |
| `i18n/**` | `core/money`, `core/dates`, `core/types` | `app/**`, `features/**` |
| `ui/**` | `core/types`, `core/money`, `core/dates` (puros), `i18n/**`, `lucide-react`, `motion` | `core/services/**`, `core/index` (fachada), `app/**`, `features/**`, `data/**` |
| `app/registry`, `app/data`, `app/state`, `app/moments`, `app/paper`, `app/proposals` | `core/index`, `ui/**`, `i18n/**`, `@tanstack/react-query`, `zustand` | `features/**`, `app/shell/**` |
| `app/shell`, `app/router`, `app/App`, `app/boot` | todo lo de arriba + `data/index` | `features/<x>/**` salvo `features/*/index.ts` vía `collect.ts` |
| `features/<x>/**` | `core/index` y módulos puros de `core`, `ui/**`, `i18n/**`, `app/registry`, `app/data`, `app/state`, `app/moments`, `app/paper`, `app/proposals` | **otras features**, `app/shell/**`, `data/**`, `core/services/**` directo |

Reglas adicionales:

- La UI nunca escribe SQL ni llama al driver: todo pasa por la fachada `Cuadra`.
- Lo que dos features necesitan compartir se sube a `ui/domain` (si es presentacional) o a `app/data/hooks.ts` (si consulta datos). Nunca se importa de la feature vecina.
- `src/test/architecture.test.ts` recorre los archivos con expresiones regulares de `import` y falla si se viola la tabla. Es barato y evita que la base se degrade con los cambios.

---

## 2. Esquema SQLite (migración 001)

### 2.1 Decisiones del esquema

- **Ids:** `TEXT` con UUIDv7 (orden temporal, mejor localidad en índices, se exporta/importa sin choques). Generados en el núcleo (`IdGen`), nunca por SQLite.
- **Fechas:** `date` como `TEXT 'YYYY-MM-DD'` (sin hora ni zona). Marcas del sistema (`recorded_at`, `updated_at`, `at`) como `TEXT` ISO-8601 UTC con milisegundos (`2026-11-26T23:59:01.123Z`).
- **Dinero:** `amount_minor INTEGER ≥ 0` + `direction 'in'|'out'`. El encargo decía "entero positivo"; uso `≥ 0` porque la especificación (F-48) pide **avisar** del monto cero, no bloquearlo. La validación suave lo marca.
- **Tablas `STRICT`** y `CHECK` en todo lo enumerable; `PRAGMA foreign_keys = ON` lo activa cada adaptador al abrir (no se puede dentro de una transacción).
- **Nada se borra desde el programa:** triggers que abortan `DELETE` en `workspaces`, `accounts`, `transactions`, `batches`, `audit_log`, `audit_log_changes`, y `UPDATE` en el historial. El único escape es el **modo mantenimiento** (fila `sys.maintenance` en `settings`), que se abre y se cierra dentro de la misma transacción (quién puede usarlo, en 3.20). Es honestidad contra errores, no contra fraude (F-59).
- **`seq` por cuenta sin huecos ni reutilización:** `accounts.next_seq` se reserva con `UPDATE … RETURNING` en la misma transacción que el `INSERT`; un trigger rechaza cualquier `seq` que no sea el recién reservado y otro impide que `next_seq` baje. Como nunca se borra un movimiento y **la cuenta de un movimiento no se puede cambiar** (ver ADR-5), no hay huecos.
- **Valores de campos personalizables: EAV tipado** (`transaction_field_values` con una columna por tipo), no una columna JSON. Justificación:
  1. **Integridad:** `value_option_id` tiene FK a `field_options`. Renombrar una opción no toca movimientos; fusionar es un `UPDATE` de una columna indexada (lo cerrado no se toca: 3.8, «Opciones canónicas»).
  2. **"¿Se usó alguna vez?"** (F-30) lo responde el propio motor: la FK impide borrar un campo u opción con valores, incluidos los de anulados.
  3. **Selección única** (F-33) la garantiza la clave primaria `(transaction_id, field_id)`.
  4. **Agrupar y filtrar** por cualquier campo es un `LEFT JOIN` con índice `(field_id, value_option_id)`; con JSON sería `json_extract` sin índice útil por campo dinámico.
  5. **Tipos correctos** por columna (`REAL`, `INTEGER 0/1`, fecha ISO) con `CHECK` de "exactamente un valor".
  El coste (una fila por valor, joins) es irrelevante con decenas de miles de movimientos.
- **Campos de tipo número** se guardan en `REAL`: son cantidades (unidades, kilómetros), no dinero. El dinero solo vive en `amount_minor`. Si un día hace falta un campo "monto", se añade el tipo `money` con `INTEGER`.
- **Búsqueda de texto:** columna `search_text` normalizada (minúsculas, sin tildes, descripción + notas) que mantiene el núcleo; `LIKE` sobre ella. "cafe" encuentra "Café". FTS5 queda para después.
  - Lo escrito se lee con `readQuery` (`core/search/read.ts`) en trozos: palabras, montos y fechas. Cada trozo acota. Los meses y semanas son los del espacio; el número que sigue a «factura», «ncf» o «cédula» es texto, no dinero; lo que solo son signos se busca tal cual, igual que lo pegado con demasiados trozos.
  - Algo puede llamarse como un número o una fecha («Julio», «Caja 2», «Caja B»). Una fecha busca también, por palabras enteras, en los nombres (cuenta, opciones, personas); un número o una letra suelta, solo en los nombres que además llevan otra de las palabras escritas. Si lo escrito entero, con su número, es el nombre de una cuenta, una opción o una persona, se busca como nombre. Un día con el mes entero detrás de una palabra («Caja 2 marzo», «Tienda 24 de marzo») puede ser una fecha o el número de un nombre y su mes (`readAsName`): manda el nombre si «caja 2» completa, seguido y con palabras enteras, el de una cuenta, una persona o una categoría, o si con la fecha no sale ningún movimiento y sin ella sí.
  - `core/sql/text-filter.ts` es la única regla de qué coincide, y la comparten la lista, los totales, los informes, las acciones en bloque y el buscador. Una palabra vale en el concepto y las notas, la cuenta, las categorías y personas (también por el nombre que tenían antes de fusionarse, razón social y RNC), los campos de texto y el número de comprobante; un monto, por la cifra o como texto; una fecha, por el día o como texto.

### 2.2 DDL completo

```sql
-- src/data/migrations/001_init.sql
-- Requiere SQLite >= 3.45 (STRICT, RETURNING, ->>, json_valid). PRAGMA foreign_keys lo pone el adaptador.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  checksum    TEXT NOT NULL,              -- sha-256 hex del .sql aplicado
  applied_at  TEXT NOT NULL
) STRICT;

-- Ajustes de instalación (scope_id = '') y por espacio (scope_id = workspaces.id).
-- Va primero porque los triggers consultan sys.maintenance.
CREATE TABLE settings (
  scope_id    TEXT NOT NULL DEFAULT '',
  key         TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 100),
  value       TEXT NOT NULL CHECK (json_valid(value)),
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (scope_id, key)
) STRICT, WITHOUT ROWID;

CREATE TABLE workspaces (
  id               TEXT PRIMARY KEY NOT NULL,
  name             TEXT NOT NULL CHECK (length(trim(name)) > 0),
  owner_name       TEXT NOT NULL DEFAULT '',          -- negocio o persona (aparece en informes)
  template_id      TEXT,                              -- 'negocio', 'despacho'... solo informativo
  currency_code    TEXT NOT NULL DEFAULT 'DOP' CHECK (length(currency_code) = 3),
  currency_symbol  TEXT,                              -- NULL: el que da Intl para el locale
  minor_digits     INTEGER NOT NULL DEFAULT 2 CHECK (minor_digits IN (0, 2, 3)),
  logo_data_url    TEXT CHECK (logo_data_url IS NULL OR logo_data_url LIKE 'data:image/%'),
  color            TEXT,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  is_demo          INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  archived_at      TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
) STRICT;
CREATE INDEX workspaces_order ON workspaces (archived_at, sort_order);

CREATE TABLE accounts (
  id            TEXT PRIMARY KEY NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspaces (id),
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  type          TEXT NOT NULL DEFAULT 'cash'
                CHECK (type IN ('cash', 'bank', 'card', 'savings', 'wallet', 'other')),
  color         TEXT,
  icon          TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  next_seq      INTEGER NOT NULL DEFAULT 1 CHECK (next_seq >= 1),
  archived_at   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
) STRICT;
CREATE INDEX accounts_ws_order ON accounts (workspace_id, sort_order);
CREATE UNIQUE INDEX accounts_ws_name_active
  ON accounts (workspace_id, name COLLATE NOCASE) WHERE archived_at IS NULL;

CREATE TABLE batches (
  id                         TEXT PRIMARY KEY NOT NULL,
  workspace_id               TEXT NOT NULL REFERENCES workspaces (id),
  account_id                 TEXT REFERENCES accounts (id),   -- NULL en lotes multi-cuenta (demo, plantilla)
  source                     TEXT NOT NULL CHECK (source IN ('capture', 'import', 'template', 'demo')),
  label                      TEXT NOT NULL DEFAULT '',
  control_total_minor        INTEGER CHECK (control_total_minor IS NULL OR control_total_minor >= 0),
  control_mismatch_accepted  INTEGER NOT NULL DEFAULT 0 CHECK (control_mismatch_accepted IN (0, 1)),
  meta                       TEXT CHECK (meta IS NULL OR json_valid(meta)),  -- import: archivo, mapeo
  created_at                 TEXT NOT NULL
) STRICT;
CREATE INDEX batches_ws ON batches (workspace_id, created_at);

CREATE TABLE fields (
  id              TEXT PRIMARY KEY NOT NULL,
  workspace_id    TEXT NOT NULL REFERENCES workspaces (id),
  key             TEXT NOT NULL CHECK (key GLOB '[a-z]*' AND key NOT GLOB '*[^a-z0-9_]*'),
  label           TEXT NOT NULL CHECK (length(trim(label)) > 0),
  type            TEXT NOT NULL CHECK (type IN ('text', 'number', 'date', 'list', 'bool')),
  role            TEXT CHECK (role IS NULL OR role IN
                    ('category', 'contact', 'fund', 'cost_center', 'payment_method', 'reference', 'reconciled')),
  applies_to      TEXT NOT NULL DEFAULT 'both' CHECK (applies_to IN ('both', 'in', 'out')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  show_in_list    INTEGER NOT NULL DEFAULT 0 CHECK (show_in_list IN (0, 1)),
  deactivated_at  TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (workspace_id, key)
) STRICT;
CREATE INDEX fields_ws_order ON fields (workspace_id, sort_order);

CREATE TABLE field_options (
  id              TEXT PRIMARY KEY NOT NULL,
  field_id        TEXT NOT NULL REFERENCES fields (id),
  key             TEXT,                                  -- clave estable de plantilla (opcional)
  label           TEXT NOT NULL CHECK (length(trim(label)) > 0),
  color           TEXT,
  applies_to      TEXT NOT NULL DEFAULT 'both' CHECK (applies_to IN ('both', 'in', 'out')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  deactivated_at  TEXT,
  merged_into_id  TEXT REFERENCES field_options (id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  CHECK (merged_into_id IS NULL OR deactivated_at IS NOT NULL),
  CHECK (merged_into_id IS NULL OR merged_into_id <> id)
) STRICT;
CREATE INDEX field_options_field ON field_options (field_id, sort_order);
CREATE UNIQUE INDEX field_options_label_active
  ON field_options (field_id, label COLLATE NOCASE) WHERE deactivated_at IS NULL;

CREATE TABLE transactions (
  id                 TEXT PRIMARY KEY NOT NULL,
  workspace_id       TEXT NOT NULL REFERENCES workspaces (id),
  account_id         TEXT NOT NULL REFERENCES accounts (id),
  seq                INTEGER NOT NULL CHECK (seq >= 1),
  kind               TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer', 'opening')),
  direction          TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount_minor       INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  date               TEXT NOT NULL CHECK (date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  description        TEXT NOT NULL CHECK (length(trim(description)) > 0),
  notes              TEXT NOT NULL DEFAULT '',
  search_text        TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
  void_reason        TEXT,
  voided_at          TEXT,
  voided_with_batch  INTEGER NOT NULL DEFAULT 0 CHECK (voided_with_batch IN (0, 1)),
  batch_id           TEXT REFERENCES batches (id),
  transfer_group_id  TEXT,
  recorded_at        TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (account_id, seq),
  CHECK ((kind = 'income'  AND direction = 'in')
      OR (kind = 'expense' AND direction = 'out')
      OR kind IN ('transfer', 'opening')),
  CHECK ((kind = 'transfer') = (transfer_group_id IS NOT NULL)),
  CHECK ((status = 'voided') = (voided_at IS NOT NULL)),
  CHECK (status = 'voided' OR (void_reason IS NULL AND voided_with_batch = 0))
) STRICT;
-- Un único saldo inicial por cuenta, en toda su vida (se edita, se anula y se restaura; no se duplica).
CREATE UNIQUE INDEX tx_one_opening_per_account ON transactions (account_id) WHERE kind = 'opening';
-- Una transferencia tiene exactamente un lado 'out' y uno 'in'.
CREATE UNIQUE INDEX tx_transfer_sides ON transactions (transfer_group_id, direction)
  WHERE transfer_group_id IS NOT NULL;
CREATE INDEX tx_ws_date      ON transactions (workspace_id, date, account_id, seq);
CREATE INDEX tx_account_date ON transactions (account_id, date, seq);
CREATE INDEX tx_ws_status    ON transactions (workspace_id, status, kind, date);
CREATE INDEX tx_batch        ON transactions (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX tx_ws_desc      ON transactions (workspace_id, description COLLATE NOCASE);
-- La 003 añade tx_ws_book, rehace tx_account_date y tx_ws_status y quita tx_ws_desc (docs/RENDIMIENTO.md).

CREATE TABLE transaction_field_values (
  transaction_id   TEXT NOT NULL REFERENCES transactions (id),
  field_id         TEXT NOT NULL REFERENCES fields (id),
  value_text       TEXT,
  value_number     REAL,
  value_date       TEXT CHECK (value_date IS NULL OR value_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  value_option_id  TEXT REFERENCES field_options (id),
  value_bool       INTEGER CHECK (value_bool IS NULL OR value_bool IN (0, 1)),
  PRIMARY KEY (transaction_id, field_id),
  CHECK ((value_text IS NOT NULL) + (value_number IS NOT NULL) + (value_date IS NOT NULL)
       + (value_option_id IS NOT NULL) + (value_bool IS NOT NULL) = 1)
) STRICT, WITHOUT ROWID;
CREATE INDEX tfv_field_option ON transaction_field_values (field_id, value_option_id);
CREATE INDEX tfv_option ON transaction_field_values (value_option_id) WHERE value_option_id IS NOT NULL;

-- Filtros, resúmenes e informes guardados como recetas (JSON versionado, ver ViewRecipe).
CREATE TABLE saved_views (
  id              TEXT PRIMARY KEY NOT NULL,
  workspace_id    TEXT NOT NULL REFERENCES workspaces (id),
  kind            TEXT NOT NULL CHECK (kind IN ('filter', 'summary', 'report')),
  name            TEXT NOT NULL CHECK (length(trim(name)) > 0),
  recipe          TEXT NOT NULL CHECK (json_valid(recipe)),
  recipe_version  INTEGER NOT NULL DEFAULT 1,
  pinned          INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  source          TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'template')),
  deleted_at      TEXT,                                -- "borrar" una vista = ocultarla (queda en historial)
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;
CREATE INDEX saved_views_ws_kind ON saved_views (workspace_id, kind, sort_order) WHERE deleted_at IS NULL;

-- Historial solo-añadir. Una fila = una acción del usuario; sus líneas en audit_log_changes.
CREATE TABLE audit_log (
  id            TEXT PRIMARY KEY NOT NULL,           -- uuidv7: ordena por tiempo
  workspace_id  TEXT REFERENCES workspaces (id),     -- NULL = acción de instalación (restaurar, ajustes)
  at            TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN (
                  'create', 'edit', 'void', 'restore', 'batch_create', 'batch_void', 'batch_restore',
                  'import', 'merge', 'config', 'archive', 'unarchive', 'template_apply',
                  'demo_seed', 'backup_restore', 'workspace_import')),
  entity_type   TEXT NOT NULL CHECK (entity_type IN (
                  'workspace', 'account', 'transaction', 'transfer', 'batch', 'field', 'option',
                  'view', 'settings', 'installation')),
  entity_id     TEXT,
  account_id    TEXT,                                -- para filtrar por cuenta (P-12); sin FK a propósito
  batch_id      TEXT,
  message       TEXT NOT NULL,                       -- clave i18n: 'audit.tx.edit', 'audit.option.merge'...
  params        TEXT CHECK (params IS NULL OR json_valid(params)),  -- parámetros del mensaje
  meta          TEXT CHECK (meta IS NULL OR json_valid(meta))       -- con quién se hizo y en qué grupo (3.18); NULL si lo hizo la persona
) STRICT;
CREATE INDEX audit_ws_at    ON audit_log (workspace_id, at);
CREATE INDEX audit_entity   ON audit_log (entity_type, entity_id, at);
CREATE INDEX audit_account  ON audit_log (account_id, at) WHERE account_id IS NOT NULL;
CREATE INDEX audit_action   ON audit_log (workspace_id, action, at);

CREATE TABLE audit_log_changes (
  action_id  TEXT NOT NULL REFERENCES audit_log (id),
  ord        INTEGER NOT NULL,
  entity_id  TEXT,                 -- lado concreto en transferencias, opción en fusiones...
  path       TEXT NOT NULL,        -- 'amount_minor' | 'date' | 'description' | 'notes' | 'kind' | 'status'
                                   -- | 'field:<fieldId>' | 'label' | '*' (instantánea al crear)
  old_value  TEXT CHECK (old_value IS NULL OR json_valid(old_value)),
  new_value  TEXT CHECK (new_value IS NULL OR json_valid(new_value)),
  PRIMARY KEY (action_id, ord)
) STRICT, WITHOUT ROWID;
CREATE INDEX audit_changes_entity ON audit_log_changes (entity_id) WHERE entity_id IS NOT NULL;

-- ───────────── Triggers de integridad ─────────────
-- Condición de mantenimiento reutilizada (texto literal en cada trigger):
--   NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')

-- Movimiento y cuenta deben ser del mismo espacio (F-02, F-21).
CREATE TRIGGER tx_same_workspace BEFORE INSERT ON transactions
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'workspace_mismatch'); END;

-- seq = el número recién reservado en accounts.next_seq (sin huecos).
CREATE TRIGGER tx_seq_reserved BEFORE INSERT ON transactions
WHEN NEW.seq <> (SELECT next_seq - 1 FROM accounts WHERE id = NEW.account_id)
 AND NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'seq_not_reserved'); END;

CREATE TRIGGER accounts_next_seq_monotonic BEFORE UPDATE OF next_seq ON accounts
WHEN NEW.next_seq < OLD.next_seq
BEGIN SELECT RAISE(ABORT, 'seq_decrease'); END;

-- Columnas inmutables del movimiento.
CREATE TRIGGER tx_immutable BEFORE UPDATE ON transactions
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id
  OR NEW.account_id IS NOT OLD.account_id OR NEW.seq IS NOT OLD.seq
  OR NEW.recorded_at IS NOT OLD.recorded_at OR NEW.batch_id IS NOT OLD.batch_id
  OR NEW.transfer_group_id IS NOT OLD.transfer_group_id
  OR (NEW.kind IS NOT OLD.kind AND (OLD.kind IN ('transfer', 'opening') OR NEW.kind IN ('transfer', 'opening')))
BEGIN SELECT RAISE(ABORT, 'immutable_column'); END;

CREATE TRIGGER fields_type_immutable BEFORE UPDATE OF type ON fields
WHEN NEW.type IS NOT OLD.type
BEGIN SELECT RAISE(ABORT, 'field_type_immutable'); END;

CREATE TRIGGER options_only_on_list BEFORE INSERT ON field_options
WHEN (SELECT type FROM fields WHERE id = NEW.field_id) IS NOT 'list'
BEGIN SELECT RAISE(ABORT, 'options_require_list_field'); END;

-- El valor usa la columna de su tipo y, si es opción, pertenece al campo.
CREATE TRIGGER tfv_type_check_ins BEFORE INSERT ON transaction_field_values
WHEN CASE (SELECT type FROM fields WHERE id = NEW.field_id)
       WHEN 'text'   THEN NEW.value_text IS NULL
       WHEN 'number' THEN NEW.value_number IS NULL
       WHEN 'date'   THEN NEW.value_date IS NULL
       WHEN 'bool'   THEN NEW.value_bool IS NULL
       WHEN 'list'   THEN NEW.value_option_id IS NULL
            OR (SELECT field_id FROM field_options WHERE id = NEW.value_option_id) IS NOT NEW.field_id
       ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'field_value_type_mismatch'); END;

CREATE TRIGGER tfv_type_check_upd BEFORE UPDATE ON transaction_field_values
WHEN NEW.field_id IS NOT OLD.field_id OR NEW.transaction_id IS NOT OLD.transaction_id
  OR CASE (SELECT type FROM fields WHERE id = NEW.field_id)
       WHEN 'text'   THEN NEW.value_text IS NULL
       WHEN 'number' THEN NEW.value_number IS NULL
       WHEN 'date'   THEN NEW.value_date IS NULL
       WHEN 'bool'   THEN NEW.value_bool IS NULL
       WHEN 'list'   THEN NEW.value_option_id IS NULL
            OR (SELECT field_id FROM field_options WHERE id = NEW.value_option_id) IS NOT NEW.field_id
       ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'field_value_type_mismatch'); END;

-- Nada se borra fuera del modo mantenimiento.
CREATE TRIGGER no_delete_workspaces BEFORE DELETE ON workspaces
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_accounts BEFORE DELETE ON accounts
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_transactions BEFORE DELETE ON transactions
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;
CREATE TRIGGER no_delete_batches BEFORE DELETE ON batches
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END;

-- Historial: solo crece.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_changes_no_update BEFORE UPDATE ON audit_log_changes
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
CREATE TRIGGER audit_changes_no_delete BEFORE DELETE ON audit_log_changes
WHEN NOT EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')
BEGIN SELECT RAISE(ABORT, 'audit_append_only'); END;
```

`fields`, `field_options` y `transaction_field_values` sí admiten `DELETE`: borrar un campo nunca usado (F-30) es legal y la FK lo impide si hay valores; vaciar un valor es una edición auditada.

### 2.3 Consultas canónicas (referencia para `core/services`)

```sql
-- Saldo por cuenta (activos; incluye saldo inicial y transferencias)
SELECT account_id,
       SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END) AS balance_minor
FROM transactions
WHERE workspace_id = ?1 AND status = 'active' AND (?2 IS NULL OR date <= ?2)
GROUP BY account_id;

-- Totales del espacio: transferencias y saldos iniciales fuera de entradas/salidas
SELECT
  SUM(CASE WHEN kind = 'income'  THEN amount_minor ELSE 0 END) AS in_minor,
  SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END) AS out_minor,
  SUM(CASE WHEN kind = 'transfer' AND direction = 'in'  THEN amount_minor ELSE 0 END) AS transfers_in_minor,
  SUM(CASE WHEN kind = 'transfer' AND direction = 'out' THEN amount_minor ELSE 0 END) AS transfers_out_minor,
  SUM(CASE WHEN kind = 'opening' THEN CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END ELSE 0 END) AS openings_minor,
  COUNT(*) AS count
FROM transactions t
WHERE t.workspace_id = ?1 AND t.status = 'active' /* AND <filtro compilado> */;

-- Agrupar por un campo de lista (incluye "Sin valor")
SELECT o.id AS key, o.label, o.color,
       SUM(CASE WHEN t.kind = 'income'  THEN t.amount_minor ELSE 0 END) AS in_minor,
       SUM(CASE WHEN t.kind = 'expense' THEN t.amount_minor ELSE 0 END) AS out_minor,
       COUNT(*) AS count
FROM transactions t
LEFT JOIN transaction_field_values v ON v.transaction_id = t.id AND v.field_id = ?2
LEFT JOIN field_options o ON o.id = v.value_option_id
WHERE t.workspace_id = ?1 AND t.status = 'active' AND t.kind IN ('income', 'expense')
GROUP BY o.id;

-- Saldo corrido para el listado de una cuenta (respeta orden fecha, seq)
SELECT t.*, SUM(CASE WHEN t.status = 'active' THEN CASE t.direction WHEN 'in' THEN t.amount_minor ELSE -t.amount_minor END ELSE 0 END)
       OVER (ORDER BY t.date, t.seq ROWS UNBOUNDED PRECEDING) AS running_minor
FROM transactions t WHERE t.account_id = ?1;
-- El saldo corrido se calcula sobre TODA la cuenta y luego se filtra en una consulta exterior,
-- para que siga cuadrando con el saldo real aunque haya filtros.
```

---

## 3. API pública del núcleo

### 3.1 Puerto `SqlDriver` e inyección

```ts
// src/core/ports.ts
export type SqlValue = string | number | null | Uint8Array;
export type SqlParams = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;
export type Row = Record<string, SqlValue>;

/** Lo mínimo para ejecutar SQL. Dentro de una transacción se recibe uno de estos. */
export interface SqlExecutor {
  all<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T[]>;
  get<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T | undefined>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>;
  /** Mismo SQL con muchas filas de parámetros, en una sola ida al worker. */
  runMany(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }>;
  /**
   * Sentencias DISTINTAS en orden, en una sola ida, atómicas. Opcional (Oleada 4): node, el worker WASM y
   * `serialDriver` lo tienen, y Tauri. Los servicios llaman al helper `runSeries(exec, steps)`, que usa el
   * método si existe y si no ejecuta sentencia a sentencia (mismo resultado dentro de una transacción).
   */
  runSeries?(steps: readonly SqlStep[]): Promise<{ changes: number[] }>;
}
export interface SqlStep { sql: string; params?: SqlParams }

export interface SqlDriverInfo {
  kind: 'wasm-opfs' | 'wasm-memory-idb' | 'node' | 'tauri';
  persistent: boolean;          // OPFS/archivo nativo: true; :memory:+IDB: true con riesgo; :memory: puro: false
  sqliteVersion: string;
}

export interface SqlDriver extends SqlExecutor {
  readonly info: SqlDriverInfo;
  /** Varias sentencias sin parámetros (migraciones). */
  exec(sql: string): Promise<void>;
  /**
   * BEGIN IMMEDIATE … COMMIT, o ROLLBACK si fn lanza. Todas las llamadas de fn van por `tx`.
   * Las llamadas al driver desde fuera esperan (mutex). Anidar: `tx` no tiene transaction();
   * los servicios componen pasando `tx` (ver uow.ts).
   */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  /** Archivo SQLite completo (copias automáticas antes de migrar/restaurar). */
  exportBytes(): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface Clock {
  now(): Date;                 // marcas del sistema
  today(): IsoDate;            // fecha local del usuario (no UTC)
}
export interface IdGen { next(): string }   // uuidv7
```

Reglas de los adaptadores:

- Al abrir: `PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL` (salvo OPFS: `TRUNCATE`; `:memory:`: `MEMORY`); `PRAGMA busy_timeout = 3000`. Comprobar `sqlite_version() >= '3.45'` o lanzar `DomainError('sqlite_too_old')`.
- Los errores `RAISE(ABORT, 'codigo')` llegan como texto; el adaptador los convierte en `DomainError(codigo)` si el mensaje coincide con un código conocido.
- Ningún adaptador interpreta ni reescribe el SQL.

Inyección:

```ts
// src/core/index.ts
export interface CuadraDeps {
  driver: SqlDriver;
  clock?: Clock;                 // por defecto: reloj del sistema
  ids?: IdGen;                   // por defecto: uuidv7 con crypto.getRandomValues
  locale?: string;               // 'es-DO'
  schemaVersion?: number;        // la da migrate() en boot/harness (el núcleo no ve src/data)
  appVersion?: string;           // se escribe en los respaldos; boot la toma de package.json (define de Vite)
  copies?: CopyStore;            // copias previas a reemplazar el libro (contrato en core/ports; almacén en src/data/copies.ts);
                                 // sin él, en memoria
  pbkdf2Iterations?: number;     // contraseña local y respaldos cifrados; 600 000 por defecto, 1 000 en el arnés
}
export function createCuadra(deps: CuadraDeps): Cuadra;

export interface Cuadra {
  readonly workspaces: WorkspacesService;
  readonly accounts: AccountsService;
  readonly transactions: TransactionsService;
  readonly batches: BatchesService;
  readonly fields: FieldsService;
  readonly queries: QueriesService;
  readonly reports: ReportsService;
  readonly views: ViewsService;
  readonly audit: AuditService;
  readonly auth: AuthService;          // inicio de sesión local (3.5, "Inicio de sesión")
  readonly settings: SettingsService;
  readonly templates: TemplatesService;
  readonly backup: BackupService;
  readonly importCsv: ImportCsvService;  // CSV y Excel (.xlsx): el nombre se conserva por compatibilidad
  readonly demo: DemoService;
  /** Varias operaciones como una sola, y ensayarla antes de guardar (3.18). */
  readonly compose: Compose<Services>;
  readonly undo: UndoService;
  /** Se emite tras cada COMMIT con las tablas tocadas. La UI invalida consultas con esto. */
  subscribe(listener: (e: ChangeEvent) => void): () => void;
  readonly info: { driver: SqlDriverInfo; schemaVersion: number };
}
```

```ts
// src/app/boot.ts (shell) — único sitio que conoce adaptadores. Corre fuera de React (main.tsx) para que
// StrictMode no pida el candado dos veces; informa por onState: loading | blocked(takeOver) | ready | released(reopen) | error.
const db = await openDatabase({ onBlocked, onReleaseRequested, onPersistError });  // src/data/index.ts → OpenedDatabase
const cuadra = createCuadra({ driver: db, locale: 'es-DO', schemaVersion: db.schema.to,
  appVersion: import.meta.env.VITE_APP_VERSION, copies });   // copies: src/data/copies.ts
// <App cuadra info={{ storage: db.storage, schema: db.schema, … }}/> → <CuadraProvider> (una QueryClient por fachada)
```

```ts
// src/test/harness.ts
export async function createTestCuadra(opts?: { today?: IsoDate; seed?: number }): Promise<{
  cuadra: Cuadra; driver: SqlDriver; clock: FixedClock; ids: SeqIdGen;
}>;
// node:sqlite ':memory:' + migrate() + FixedClock('2026-06-15T12:00:00Z') + ids deterministas
// + pbkdf2Iterations: 1 000 (las pruebas de contraseña y respaldo cifrado van rápidas)
```

### 3.2 Tipos de dominio

```ts
// src/core/types.ts
export type Id = string;                     // uuidv7
export type IsoDate = string;                // 'YYYY-MM-DD'
export type Timestamp = string;              // ISO-8601 UTC
export type Minor = number;                  // entero seguro en unidad menor (puede ser negativo en saldos)

export type TxKind = 'income' | 'expense' | 'transfer' | 'opening';   // entrada | salida | transferencia | saldo inicial
export type Direction = 'in' | 'out';
export type TxStatus = 'active' | 'voided';
export type AccountType = 'cash' | 'bank' | 'card' | 'savings' | 'wallet' | 'other';
export type FieldType = 'text' | 'number' | 'date' | 'list' | 'bool';
export type FieldRole = 'category' | 'contact' | 'fund' | 'cost_center' | 'payment_method' | 'reference' | 'reconciled'; // 'reconciled': solo libros de antes (3.12)
export type AppliesTo = 'both' | 'in' | 'out';

export interface Currency { code: string; minorDigits: 0 | 2 | 3; symbol?: string }

export interface Workspace {
  id: Id; name: string; ownerName: string; templateId: string | null;
  currency: Currency; logoDataUrl: string | null; color: string | null;
  sortOrder: number; isDemo: boolean; archivedAt: Timestamp | null;
  createdAt: Timestamp; updatedAt: Timestamp;
}
export interface WorkspaceSummary extends Workspace {
  balanceMinor: Minor; /* cuentas activas, hoy */ accountCount: number; lastMovementDate: IsoDate | null;
}

export interface Account {
  id: Id; workspaceId: Id; name: string; type: AccountType;
  color: string | null; icon: string | null; sortOrder: number;
  archivedAt: Timestamp | null; createdAt: Timestamp; updatedAt: Timestamp;
}
export interface AccountWithBalance extends Account {
  balanceMinor: Minor; scheduledMinor: Minor; reservedMinor: Minor; availableMinor: Minor | null; // services/balances.ts
  lastMovementDate: IsoDate | null; isNegative: boolean; // nunca en tarjetas
  openingTransactionId: Id | null;
}

export type FieldValue =
  | { type: 'text'; value: string }
  | { type: 'number'; value: number }
  | { type: 'date'; value: IsoDate }
  | { type: 'list'; optionId: Id }
  | { type: 'bool'; value: boolean };
export type FieldValues = Record<Id /* fieldId */, FieldValue>;

export interface Transaction {
  id: Id; workspaceId: Id; accountId: Id; seq: number;
  kind: TxKind; direction: Direction; amountMinor: Minor;
  date: IsoDate; description: string; notes: string;
  status: TxStatus; voidReason: string | null; voidedAt: Timestamp | null;
  batchId: Id | null; transferGroupId: Id | null;
  /** Solo en transferencias: la cuenta del otro lado y el id del otro movimiento. */
  counterpart: { accountId: Id; transactionId: Id; seq: number } | null;
  recordedAt: Timestamp; updatedAt: Timestamp;
  values: FieldValues;
}
/** Fila de listado: añade saldo corrido cuando el listado es de una sola cuenta. */
export interface TransactionRow extends Transaction { runningMinor: Minor | null }

export interface Field {
  id: Id; workspaceId: Id; key: string; label: string; type: FieldType;
  role: FieldRole | null; appliesTo: AppliesTo; sortOrder: number;
  showInList: boolean; active: boolean; deactivatedAt: Timestamp | null;
  options: FieldOption[];          // solo type 'list'; ordenadas; incluye inactivas
}
export interface FieldOption {
  id: Id; fieldId: Id; key: string | null; label: string; color: string | null;
  appliesTo: AppliesTo; sortOrder: number; active: boolean; mergedIntoId: Id | null;
}

export interface Batch {
  id: Id; workspaceId: Id; accountId: Id | null; source: 'capture' | 'import' | 'template' | 'demo';
  label: string; controlTotalMinor: Minor | null; controlMismatchAccepted: boolean;
  createdAt: Timestamp; activeCount: number; voidedCount: number;
}

export type Warning =
  | { code: 'zero_amount' }
  | { code: 'far_date'; days: number }
  | { code: 'possible_duplicate'; transactionId: Id; seq: number }
  | { code: 'before_opening'; openingDate: IsoDate }
  | { code: 'negative_balance'; accountId: Id; balanceAfterMinor: Minor }
  | { code: 'field_inactive'; fieldId: Id }
  | { code: 'field_missing'; fieldKeyOrId: string }
  | { code: 'option_inactive'; fieldId: Id; optionId: Id };

/** Resultado de toda mutación: lo creado/cambiado + avisos que no bloquearon. */
export interface Mutation<T> { value: T; warnings: Warning[]; auditActionId: Id | null; facts?: readonly DomainFact[] }   // facts: los mismos del evento, para quien guardó
```

```ts
// src/core/errors.ts
export type ErrorCode =
  | 'not_found' | 'workspace_archived' | 'account_archived' | 'workspace_mismatch'
  | 'invalid_amount' | 'invalid_date' | 'description_required'
  | 'opening_exists' | 'transfer_same_account' | 'transfer_requires_both_sides'
  | 'kind_change_forbidden' | 'account_change_forbidden'
  | 'already_voided' | 'not_voided'
  | 'field_inactive' | 'option_inactive' | 'field_in_use' | 'option_in_use'
  | 'field_type_immutable' | 'field_value_type_mismatch' | 'duplicate_label' | 'merge_same_option'
  | 'control_total_mismatch' | 'batch_empty'
  | 'backup_invalid' | 'backup_checksum' | 'backup_from_newer_version'
  | 'db_from_newer_version' | 'migration_failed' | 'migration_checksum'
  | 'currency_locked' | 'confirmation_mismatch' | 'sqlite_too_old'
  | 'seq_not_reserved' | 'immutable_column' | 'delete_forbidden' | 'audit_append_only'
  | 'seq_decrease' | 'options_require_list_field'   // los lanzan triggers de 001_init.sql
  | 'invalid_recipe'                                // receta de vista o de plantilla inválida
  // Oleada 2: estructura, ajustes y plantillas
  | 'name_required' | 'template_invalid' | 'invalid_currency' | 'invalid_setting' | 'merge_different_field'
  // Oleada 2: respaldo cifrado e inicio de sesión local
  | 'password_required' | 'wrong_password' | 'wrong_recovery_key' | 'too_many_attempts'
  | 'auth_not_enabled' | 'auth_already_enabled' | 'auth_locked' | 'password_too_short' | 'password_too_long'
  | 'profile_name_required' | 'invalid_auto_lock' | 'crypto_unavailable';
// 'not_implemented' (stubs de la Oleada 1) ya no existe: todos los servicios están implementados.
// Cada código tiene texto en src/i18n/es/errors.ts (prueba en core/errors.test.ts).

export class DomainError extends Error {
  constructor(readonly code: ErrorCode, readonly details?: Record<string, unknown>) { super(code); }
}
```

### 3.3 Money (sin flotantes)

```ts
// src/core/money.ts
export const MAX_MINOR = Number.MAX_SAFE_INTEGER;

export type MoneyParseError =
  | 'empty' | 'not_a_number' | 'too_many_decimals' | 'negative_not_allowed' | 'too_large';

export interface MoneyParseOptions {
  locale: string;               // 'es-DO' → decimal '.', grupo ','; 'es-ES' → decimal ',', grupo '.'
  currency: Currency;
  allowNegative?: boolean;      // solo saldo inicial de tarjeta/deuda
}

export const Money: {
  /**
   * Texto del usuario → unidad menor. Separadores del locale vía Intl.NumberFormat#formatToParts.
   * Ignora símbolo, código y espacios ("RD$ 1,250.50"). Acepta '(' ')' o '-' como negativo.
   * Regla de ambigüedad: si el texto solo tiene el separador de GRUPO del locale y lo siguen 1–2 dígitos
   * finales ("12.5" en es-ES), se interpreta como decimal (lo que la gente teclea en el móvil).
   * Nunca usa parseFloat: separa parte entera y fracción como strings y compone con enteros.
   */
  parse(input: string, opts: MoneyParseOptions): Result<Minor, MoneyParseError>;
  /** Teclado propio: "150+75.50-25" → 20050. Solo + y -, sin precedencias ni paréntesis. */
  parseExpression(input: string, opts: MoneyParseOptions): Result<Minor, MoneyParseError>;
  /** Intl.NumberFormat con style 'currency' y minimumFractionDigits = minorDigits.
   *  El valor se pasa como string decimal ("1234.50"), nunca como división flotante. */
  format(minor: Minor, opts: {
    locale: string; currency: Currency;
    display?: 'symbol' | 'code' | 'none';
    sign?: 'auto' | 'always' | 'never';
    compact?: boolean;                 // "RD$12.5 mil" para tarjetas
  }): string;
  /** "123450" con 2 dígitos → "1234.50". Canónico para CSV/respaldo. */
  toDecimalString(minor: Minor, minorDigits: number): string;
  fromDecimalString(s: string, minorDigits: number): Result<Minor, MoneyParseError>;
  add(a: Minor, b: Minor): Minor;              // lanza RangeError si sale de safe integer
  sub(a: Minor, b: Minor): Minor;
  sum(values: Iterable<Minor>): Minor;
  signed(amount: Minor, direction: Direction): Minor;
  /** Reparto sin perder centavos (patrón dinero.js): el resto va a los primeros. */
  allocate(total: Minor, ratios: readonly number[]): Minor[];
  isValidAmount(n: unknown): n is Minor;       // entero, 0 ≤ n ≤ MAX_MINOR
};

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };  // core/result.ts
```

### 3.4 Recetas: filtros, agrupaciones y vistas guardadas

```ts
// src/core/recipes.ts
export type PeriodPreset =
  | 'today' | 'this_week' | 'this_month' | 'last_month' | 'this_quarter' | 'last_quarter'
  | 'this_year' | 'last_year' | 'last_30_days' | 'last_12_months' | 'all';
export type DateRange = { preset: PeriodPreset } | { from?: IsoDate; to?: IsoDate };   // to inclusive

export type FieldCondition =
  | { fieldId: Id; op: 'any_of'; optionIds: Id[] }           // lista (OR dentro del campo)
  | { fieldId: Id; op: 'empty' }
  | { fieldId: Id; op: 'not_empty' }
  | { fieldId: Id; op: 'is'; value: boolean }                 // sí/no: sin valor = No (F-65)
  | { fieldId: Id; op: 'contains'; value: string }            // texto
  | { fieldId: Id; op: 'between'; min?: number; max?: number }// número
  | { fieldId: Id; op: 'date_between'; from?: IsoDate; to?: IsoDate };

/** Todos los criterios se combinan con AND (F-62, 8.3). */
export interface TxFilter {
  period?: DateRange;
  accountIds?: Id[];
  kinds?: TxKind[];
  amount?: { min?: Minor; max?: Minor };
  text?: string;                         // lo escrito en un buscador (ver «Búsqueda de texto», §2.1)
  status?: 'active' | 'voided' | 'all';  // por defecto 'active'
  batchId?: Id;
  // De una cifra a sus movimientos. Cada uno trae solo los suyos.
  ids?: Id[];                            // estos y no otros; vacía = ninguno (es la única lista en que vacío no es «todo»)
  taxIds?: Id[];                         // con alguno de estos impuestos
  groupId?: Id;                          // las partes de una compra dividida
  statementId?: Id;                      // lo marcado en una conciliación, terminada o no
  debtId?: Id;                           // préstamos y abonos de una deuda
  invoiceId?: Id;                        // los cobros de una factura
  scheduleId?: Id;                       // lo que registró un fijo; en una transferencia, el lado que sale
  ledgerAccountId?: Id;                  // los que tocan una cuenta de los libros (sql/ledger-account-filter.ts)
  reconciled?: boolean;                  // en una conciliación terminada; el campo «Conciliado» a mano va en `fields`
  hasAttachment?: boolean;
  receiptMissing?: boolean;              // salida que debe llevar comprobante y no lo tiene (§3.10)
  incomplete?: boolean;                  // entrada o salida sin categoría; ni deudas ni ajustes de arqueo (= «sin clasificar» de los libros)
  fields?: FieldCondition[];
  reconciled?: boolean;                  // en una conciliación terminada, o no (3.12)
}

export type GroupBy =
  | { by: 'period'; unit: 'day' | 'week' | 'month' | 'quarter' | 'year' }
  | { by: 'account' }
  | { by: 'kind' }
  | { by: 'field'; fieldId: Id };        // cualquier campo: lista, sí/no, texto, fecha (por mes)

export type ViewRecipe =
  | { v: 1; kind: 'filter'; filter: TxFilter; columns?: Id[]; sort?: TxSort }
  | { v: 1; kind: 'summary'; filter: TxFilter; groupBy: GroupBy; split?: GroupBy;
      measure: 'in' | 'out' | 'both' | 'net'; chart: 'bars' | 'donut' | 'line' | 'table' }
  | { v: 1; kind: 'report'; form: 'summary' | 'detailed' | 'custom'; filter: TxFilter;
      sections: ReportSection[]; groupByFieldIds: Id[]; columns: Id[]; includeVoided: boolean;
      signature: boolean };

export type ReportSection = 'header' | 'statement' | 'by_account' | 'by_field' | 'transfers'
  | 'movements' | 'voided' | 'audit' | 'signature';

export type TxSort = { by: 'date' | 'amount' | 'recorded_at' | 'seq'; dir: 'asc' | 'desc' };

export function resolvePeriod(range: DateRange | undefined, clock: Clock): { from: IsoDate | null; to: IsoDate | null; label: string };
/**
 * Revisa una receta contra los campos actuales y avisa de campos u opciones inactivos o que faltan.
 * Regla (Oleada 4): una vista NUNCA ensancha su filtro. Si todas las opciones de un `any_of` se borraron, la
 * condición se conserva con sus ids (no casa con nada) y avisa `option_missing`; si quedan opciones vivas, las
 * borradas se descartan (no cambian el resultado). Un campo borrado conserva su condición con `field_missing`.
 * Solo se descarta la condición cuyo operador no corresponde al tipo del campo (receta dañada).
 */
export function validateRecipe<R extends ViewRecipe>(recipe: R, fields: Field[]): { recipe: R; warnings: Warning[] };
/** Plantillas referencian claves ('categoria', 'categoria.ventas'); en la BD se guardan ids. */
export function resolveTemplateRecipe(recipe: unknown, keyMap: TemplateKeyMap): ViewRecipe;
// "Cuenta: Caja", … `names`: nombre de una deuda, un impuesto, un fijo…, si quien llama lo sabe; si no, "Deuda: una sola".
export function describeFilter(filter: TxFilter, ctx: { fields: Field[]; accounts: Account[]; names?: ReadonlyMap<Id, string> }): string[];

// src/core/sql/filter.ts
export function compileFilter(filter: TxFilter, ctx: { workspaceId: Id; clock: Clock; alias?: string }):
  { where: string; params: Record<string, SqlValue> };   // params con nombre :f0, :f1...
```

### 3.5 Servicios

```ts
// ── Espacios ───────────────────────────────────────────────────────────
export interface WorkspacesService {
  list(opts?: { includeArchived?: boolean }): Promise<WorkspaceSummary[]>;
  get(id: Id): Promise<Workspace>;
  create(input: { name: string; ownerName?: string; currency?: Currency; color?: string }): Promise<Mutation<Workspace>>;
  update(id: Id, patch: Partial<Pick<Workspace, 'name' | 'ownerName' | 'logoDataUrl' | 'color'>> & {
    currency?: Currency;    // minorDigits solo cambia si no hay movimientos → 'currency_locked'
  }): Promise<Mutation<Workspace>>;
  reorder(ids: Id[]): Promise<void>;
  archive(id: Id): Promise<Mutation<Workspace>>;
  unarchive(id: Id): Promise<Mutation<Workspace>>;
  /** F-03: exige escribir el nombre exacto; el llamador hace antes una copia automática. */
  purge(id: Id, confirmName: string): Promise<void>;
}

// ── Cuentas ────────────────────────────────────────────────────────────
export interface OpeningInput { amountMinor: Minor; direction: Direction; date: IsoDate }
export interface AccountsService {
  list(workspaceId: Id, opts?: { includeArchived?: boolean; asOf?: IsoDate }): Promise<AccountWithBalance[]>;
  get(id: Id): Promise<AccountWithBalance>;
  create(input: { workspaceId: Id; name: string; type?: AccountType; color?: string; icon?: string;
                  opening?: OpeningInput }): Promise<Mutation<Account>>;   // opening con 0 → no se crea
  update(id: Id, patch: Partial<Pick<Account, 'name' | 'type' | 'color' | 'icon'>>): Promise<Mutation<Account>>;
  reorder(workspaceId: Id, ids: Id[]): Promise<void>;
  archive(id: Id): Promise<Mutation<Account>>;       // conserva movimientos; rechaza nuevos
  unarchive(id: Id): Promise<Mutation<Account>>;
}

// ── Movimientos ────────────────────────────────────────────────────────
export interface TxDraft {
  accountId: Id;
  kind: 'income' | 'expense';
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  notes?: string;
  values?: FieldValues;
}
export interface TransferDraft {
  fromAccountId: Id; toAccountId: Id; amountMinor: Minor; date: IsoDate;
  description: string; notes?: string; values?: FieldValues;
}
export type TxPatch = Partial<Pick<TxDraft, 'kind' | 'amountMinor' | 'date' | 'description' | 'notes'>> & {
  values?: Record<Id, FieldValue | null>;   // null = vaciar
};

export interface TransactionsService {
  get(id: Id): Promise<Transaction>;
  /** Avisos suaves sin guardar (el formulario los muestra mientras se escribe). */
  check(workspaceId: Id, draft: TxDraft | TransferDraft, opts?: { editingId?: Id }): Promise<Warning[]>;
  create(draft: TxDraft): Promise<Mutation<Transaction>>;
  createTransfer(draft: TransferDraft): Promise<Mutation<{ out: Transaction; in: Transaction }>>;
  /** Crea o edita el único saldo inicial de la cuenta. */
  setOpening(accountId: Id, input: OpeningInput): Promise<Mutation<Transaction>>;
  /** En transferencias aplica a los dos lados (monto, fecha, descripción, notas, valores). */
  update(id: Id, patch: TxPatch): Promise<Mutation<Transaction>>;
  /** 'account_change_forbidden': para mover de cuenta, la UI ofrece "anular y registrar en otra". */
  void(id: Id, reason?: string): Promise<Mutation<Transaction>>;
  restore(id: Id): Promise<Mutation<Transaction>>;
  /** Devuelve un borrador (no guarda, no consume seq) con fecha de hoy y los mismos valores activos. */
  duplicate(id: Id, opts?: { date?: IsoDate }): Promise<TxDraft | TransferDraft>;
  history(id: Id): Promise<AuditEntry[]>;     // incluye el otro lado si es transferencia
  suggestDescriptions(workspaceId: Id, prefix: string, opts?: { kind?: TxKind; limit?: number }):
    Promise<Array<{ description: string; uses: number; lastValues: FieldValues }>>;
  /** Interno-público: inserción masiva en UNA transacción SQL y UNA acción de historial.
   *  Lo usan batches, importCsv y demo. */
  createMany(input: {
    workspaceId: Id;
    batch: { source: Batch['source']; accountId: Id | null; label: string;
             controlTotalMinor?: Minor | null; controlMismatchAccepted?: boolean; meta?: unknown };
    drafts: Array<TxDraft | (TransferDraft & { kind: 'transfer' }) | ({ kind: 'opening'; accountId: Id } & OpeningInput & { description?: string })>;
    voids?: Array<{ index: number; reason: string }>;   // demo: anulados creíbles
    audit: { action: 'batch_create' | 'import' | 'demo_seed'; message: string; params?: unknown };
  }): Promise<Mutation<{ batchId: Id; ids: Id[] }>>;
}

// ── Lotes y captura rápida ─────────────────────────────────────────────
export interface CaptureRow { amount: string | Minor; description: string; notes?: string; values?: FieldValues; date?: IsoDate }
export interface CaptureInput {
  workspaceId: Id; accountId: Id; kind: 'income' | 'expense'; date: IsoDate;
  rows: CaptureRow[]; controlTotalMinor?: Minor | null; acceptControlMismatch?: boolean; label?: string;
}
export type CaptureResult =
  | { status: 'saved'; batchId: Id; savedRowIndexes: number[];
      rowErrors: Array<{ index: number; error: ErrorCode | MoneyParseError }>; warnings: Array<{ index: number; warnings: Warning[] }> }
  | { status: 'control_mismatch'; sumMinor: Minor; controlTotalMinor: Minor; differenceMinor: Minor }  // nada guardado
  | { status: 'nothing_to_save'; rowErrors: Array<{ index: number; error: ErrorCode | MoneyParseError }> };

export interface BatchesService {
  /** F-44/45/46: filas de una sola clase y cuenta. Es un caso de `save` (ver «El papel de un lote»). */
  capture(input: CaptureInput): Promise<CaptureResult>;
  /** Es `preview` para las filas de `capture` (el pie de la tabla en vivo). */
  previewCapture(input: CaptureInput): Promise<{ sumMinor: Minor; differenceMinor: Minor | null;
    rowErrors: Array<{ index: number; error: string }>; validCount: number }>;
  /** Filas de cualquier clase y cuenta; `batchId` completa un lote. Guarda lo que está bien y devuelve lo demás. */
  save(input: BatchInput): Promise<Mutation<BatchSaveResult>>;
  /** Lo que pasaría al guardar, sin escribir. */
  preview(input: BatchInput): Promise<BatchPreview>;
  /** Repetir: las filas que siguen valiendo, con el monto como propuesta. */
  repeat(batchId: Id, opts?: { date?: IsoDate }): Promise<BatchRepeat>;
  /** Los lotes anotados a mano que se repiten por su nombre. */
  recurring(workspaceId: Id, opts?: { limit?: number }): Promise<RecurringBatch[]>;
  list(workspaceId: Id, opts?: { source?: Batch['source']; limit?: number }): Promise<Batch[]>;
  get(id: Id): Promise<Batch>;
  /** Anula todos los activos del lote (marca voided_with_batch=1). Una sola acción de historial. */
  void(id: Id, reason?: string): Promise<Mutation<{ voidedCount: number }>>;
  /** Restaura solo los que anuló el lote, no los anulados a mano antes. */
  restore(id: Id): Promise<Mutation<{ restoredCount: number }>>;
}

// ── Campos y opciones ──────────────────────────────────────────────────
export interface FormSchema {        // F-25: lo que el formulario pinta, ya ordenado
  fields: Array<Field & { options: FieldOption[] /* solo activas y aplicables al tipo */ }>;
}
export interface FieldsService {
  list(workspaceId: Id, opts?: { includeInactive?: boolean }): Promise<Field[]>;
  formSchema(workspaceId: Id, kind: 'income' | 'expense' | 'transfer'): Promise<FormSchema>;
  /** Campos disponibles para filtrar/agrupar: incluye inactivos (marcados) para lo histórico. */
  dimensions(workspaceId: Id): Promise<Array<Field & { groupable: boolean; filterable: boolean }>>;
  create(input: { workspaceId: Id; label: string; type: FieldType; key?: string; role?: FieldRole;
                  appliesTo?: AppliesTo; showInList?: boolean;
                  options?: Array<{ label: string; color?: string; appliesTo?: AppliesTo }> }): Promise<Mutation<Field>>;
  /** El tipo NO está en el parche (F-31). */
  update(id: Id, patch: Partial<Pick<Field, 'label' | 'role' | 'appliesTo' | 'showInList'>>): Promise<Mutation<Field>>;
  reorder(workspaceId: Id, ids: Id[]): Promise<void>;
  deactivate(id: Id): Promise<Mutation<Field>>;
  reactivate(id: Id): Promise<Mutation<Field>>;
  /** `elsewhere`: además lo usa algo que no es un movimiento (fijo, ficha, deuda, tope, impuesto…). */
  usage(id: Id): Promise<{ total: number; active: number; voided: number; elsewhere?: true }>;
  /** Solo si usage.total === 0 (incluye anulados) y nada más lo usa → si no, 'field_in_use'. */
  delete(id: Id): Promise<void>;

  addOption(fieldId: Id, input: { label: string; color?: string; appliesTo?: AppliesTo }): Promise<Mutation<FieldOption>>;
  updateOption(optionId: Id, patch: Partial<Pick<FieldOption, 'label' | 'color' | 'appliesTo'>>): Promise<Mutation<FieldOption>>;
  reorderOptions(fieldId: Id, ids: Id[]): Promise<void>;
  deactivateOption(optionId: Id): Promise<Mutation<FieldOption>>;
  reactivateOption(optionId: Id): Promise<Mutation<FieldOption>>;
  deleteOption(optionId: Id): Promise<void>;          // solo nunca usada
  /** Opciones parecidas al escribir (F-35 resuelto como "punto medio"): sin tildes, distancia ≤ 2. */
  similarOptions(fieldId: Id, label: string): Promise<FieldOption[]>;
  /** Movimientos por opción (de cualquier fecha y con los anulados; lo fusionado, en su destino) y si la usa algo más. */
  optionUses(fieldId: Id): Promise<Record<Id, { movements: number; elsewhere: boolean }>>;
  /** F-36: pasa lo abierto al destino, desactiva el origen con merged_into_id, una acción de historial. */
  mergeOptions(sourceId: Id, targetId: Id): Promise<Mutation<{ movedCount: number; keptCount: number }>>;
}
```

**F-35 decidido:** el selector de lista permite "+ Crear «texto»" en el momento, pero antes muestra `similarOptions` ("¿Querías decir *Electricidad*?"). Rápido y sin duplicados; la fusión limpia lo que se escape.

```ts
// ── Consultas ──────────────────────────────────────────────────────────
export interface Totals {
  inMinor: Minor; outMinor: Minor; netMinor: Minor;           // solo income/expense
  transfersInMinor: Minor; transfersOutMinor: Minor;         // aparte (F-20)
  openingsMinor: Minor;                                       // aparte (F-18)
  count: number; voidedCount: number;
}
export interface Page<T> { items: T[]; nextCursor: string | null }

export interface SummaryGroup {
  key: string | null;           // id de opción/cuenta, 'YYYY-MM', 'true'/'false', null = "Sin valor"
  label: string; color: string | null; inactive: boolean;
  inMinor: Minor; outMinor: Minor; netMinor: Minor; count: number;
  split?: SummaryGroup[];       // segunda agrupación
}
export interface SummaryResult {
  groups: SummaryGroup[];       // periodos sin datos se rellenan con 0 dentro del rango
  totals: Totals;               // suma de grupos == totales (prueba)
  period: { from: IsoDate | null; to: IsoDate | null; label: string };
  filtered: boolean; filterDescription: string[]; warnings: Warning[];
}

export interface QueriesService {
  listTransactions(workspaceId: Id, input: { filter: TxFilter; sort?: TxSort; limit?: number; cursor?: string }):
    Promise<Page<TransactionRow> & { totals: Totals; cash: CashTotals }>; // del conjunto filtrado completo; `cash`, hasta hoy
  /** Agrupado por día con subtotal diario, para la lista móvil. */
  listByDay(workspaceId: Id, input: { filter: TxFilter; limit?: number; cursor?: string }):
    Promise<Page<{ date: IsoDate; inMinor: Minor; outMinor: Minor; items: TransactionRow[] }>>;
  totals(workspaceId: Id, filter: TxFilter, opts?: { untilToday?: boolean }): Promise<Totals>;
  balances(workspaceId: Id, opts?: { asOf?: IsoDate }): Promise<{ byAccount: Record<Id, Minor>; totalMinor: Minor; archivedMinor: Minor }>;
  /** Serie de saldo diario/mensual (gráfica de línea). Sin cuentas, la del total del espacio. */
  balanceSeries(workspaceId: Id, input: { accountIds?: Id[]; period: DateRange; unit: 'day' | 'month' }):
    Promise<Array<{ key: string; balanceMinor: Minor }>>;
  summarize(workspaceId: Id, input: { filter: TxFilter; groupBy: GroupBy; split?: GroupBy }): Promise<SummaryResult>;
  /** P-03 en una llamada. */
  home(workspaceId: Id, input?: { month?: string /* 'YYYY-MM' */ }): Promise<{
    totalBalanceMinor: Minor; month: Totals; previousMonth: Totals;
    monthly: Array<{ key: string; inMinor: Minor; outMinor: Minor }>;   // últimos 12 meses
    isEmpty: boolean;   // lo pendiente, en attention.list (§3.10)
  }>;
  /** Panel de escritorio completo en una llamada (una transacción de lectura; tope de viajes en queryPlans.test.ts). */
  dashboard(workspaceId: Id, opts?: DashboardOptions): Promise<DashboardData>;
}
// DashboardOptions: { period?, months? (1–60, 12), seriesUnit? ('day'|'week'|'month'), breakdown?: GroupBy,
//   measure? ('in'|'out'|'net'), topLimit? (5), recentLimit? (8) }
// DashboardData: saldo y KPIs del periodo y del anterior, flujo mensual, series por cuenta, reparto con
//   comparación, top de categorías y contactos, recent, y para las gráficas del periodo (§5.5):
//   - daily: un punto por día del periodo { date, inMinor, outMinor, netMinor, balanceMinor, count }, hasta
//     hoy o, si hay movimientos con fecha posterior, hasta el último (sin pasar del fin del periodo). Las sumas
//     de los días hasta hoy son las de period.totals: lo fechado después aún no ha entrado ni salido. Como mucho 1 100 días (los últimos).
//   - dailyOpeningMinor: saldo total al cierre del día anterior al primer punto.
//   - previousDaily: { openingMinor, balances: [{ date, balanceMinor }] } del periodo anterior equivalente, o null.
//   - previousPeriod: sus totales, y los del reparto, llegan hasta `through`. Con el periodo en curso son los mismos
//     días que lleva este (sameDaysBefore: del 1 al 23 contra el 1 al 23; con años enteros, hasta la misma fecha); terminado, el periodo entero. Quien lo
//     escriba dice el día: «al 23 nov», no «noviembre».
//   Tipos exactos en src/core/services/queries.ts; la fachada exporta además groupFilter() (clic en
//   una barra o categoría → TxFilter) y previousRange().

// ── Informes ───────────────────────────────────────────────────────────
export interface StatementLine {
  periodOpeningMinor: Minor;     // saldo al día anterior a `from` (todo lo activo antes)
  openingsInPeriodMinor: Minor;  // saldos iniciales fechados dentro del periodo (línea propia)
  inMinor: Minor; outMinor: Minor;
  transfersInMinor: Minor; transfersOutMinor: Minor;
  closingMinor: Minor;           // = suma de todo lo anterior con signo (identidad 10.3)
}
export interface ReportDocument {
  meta: { workspaceName: string; ownerName: string; logoDataUrl: string | null; currency: Currency;
          period: { from: IsoDate | null; to: IsoDate | null; label: string };
          generatedAt: Timestamp; today: IsoDate; form: 'summary' | 'detailed' | 'custom';
          filtered: boolean; filterDescription: string[]; warnings: Warning[]; includeVoided: boolean };
  statement: StatementLine;               // cortado hoy (I-1), igual que byAccount, byField y transfers
  whole: StatementLine;                   // el periodo entero: es lo que guarda el código de verificación
  byAccount: Array<{ account: Account; scheduledMinor: Minor } & StatementLine>;
  byField: Array<{ field: Field; groups: SummaryGroup[] }>;
  transfers: Array<{ date: IsoDate; fromAccountId: Id; toAccountId: Id; amountMinor: Minor; description: string }>;
  movements: TransactionRow[] | null;     // detallado
  voided: TransactionRow[] | null;        // si includeVoided
  audit: AuditEntry[] | null;
  signature: boolean;
}
export interface ReportsService {
  /** `exact`: el periodo tal cual, sin cortarlo hoy. Es lo que usa el código de comprobación, para que no cambie solo porque pasa un día. */
  build(workspaceId: Id, recipe: Extract<ViewRecipe, { kind: 'report' }>, opts?: { exact?: boolean }): Promise<ReportDocument>;
  /** Recetas listas: resumido y detallado (10.1). */
  preset(form: 'summary' | 'detailed', period: DateRange): Extract<ViewRecipe, { kind: 'report' }>;
}
// src/core/export/tabular.ts — sin DOM; la feature reports lo pasa a papaparse / write-excel-file
export interface Sheet { name: string; columns: Array<{ header: string; type: 'text' | 'date' | 'money' | 'integer'; width?: number }>;
  rows: Array<Array<string | number | null>> /* dinero en unidad menor; el escritor aplica formato */ }
// `first`: una hoja que va delante en el mismo libro; ninguna otra repite su nombre.
export function reportToSheets(doc: ReportDocument, t?: (key: string, p?: object) => string, first?: Sheet): Sheet[];
// `today`: lo fechado después sale como «Programado» y con su renglón al pie.
export function transactionsToSheet(rows: TransactionRow[], fields: Field[], ctx: { accounts: Account[]; currency: Currency; today?: IsoDate }, t?: Translate): Sheet;

// ── Vistas guardadas ───────────────────────────────────────────────────
export interface SavedView<K extends ViewRecipe['kind'] = ViewRecipe['kind']> {
  id: Id; workspaceId: Id; kind: K; name: string; recipe: Extract<ViewRecipe, { kind: K }>;
  pinned: boolean; sortOrder: number; source: 'user' | 'template'; warnings: Warning[];
}
export interface ViewsService {
  list<K extends ViewRecipe['kind']>(workspaceId: Id, kind: K): Promise<SavedView<K>[]>;
  get(id: Id): Promise<SavedView>;
  save(input: { workspaceId: Id; name: string; recipe: ViewRecipe; pinned?: boolean }): Promise<Mutation<SavedView>>;
  update(id: Id, patch: { name?: string; recipe?: ViewRecipe; pinned?: boolean }): Promise<Mutation<SavedView>>;
  duplicate(id: Id, name?: string): Promise<Mutation<SavedView>>;
  remove(id: Id): Promise<void>;          // deleted_at; auditado
  reorder(workspaceId: Id, kind: ViewRecipe['kind'], ids: Id[]): Promise<void>;
}

// ── Historial ──────────────────────────────────────────────────────────
export type AuditAction = 'create' | 'edit' | 'void' | 'restore' | 'batch_create' | 'batch_void' | 'batch_restore'
  | 'import' | 'merge' | 'config' | 'archive' | 'unarchive' | 'template_apply' | 'demo_seed'
  | 'backup_restore' | 'workspace_import';
export interface AuditEntry {
  id: Id; workspaceId: Id | null; at: Timestamp; action: AuditAction;
  entityType: string; entityId: Id | null; accountId: Id | null; batchId: Id | null;
  message: string; params: Record<string, unknown> | null;
  changes: Array<{ entityId: Id | null; path: string; old: unknown; new: unknown }>;
}
export interface AuditService {
  list(workspaceId: Id, input: { from?: IsoDate; to?: IsoDate; accountId?: Id; actions?: AuditAction[];
                                  entityType?: string; entityTypes?: readonly string[]; limit?: number; cursor?: string }): Promise<Page<AuditEntry>>;
  forEntity(entityType: string, entityId: Id): Promise<AuditEntry[]>;
}
// Interno (core/services/audit.ts), lo usan todos los servicios dentro de la misma transacción:
export interface AuditWriter {
  record(tx: SqlExecutor, entry: Omit<AuditEntry, 'id' | 'at' | 'changes'> & {
    changes: Array<{ entityId?: Id; path: string; old?: unknown; new?: unknown }>;
  }): Promise<Id>;
}
/** Diff de dos instantáneas → líneas de cambio. Si no hay líneas, el servicio NO escribe acción. */
export function diffTransaction(before: Transaction, after: Transaction): Array<{ path: string; old: unknown; new: unknown }>;

// ── Ajustes ────────────────────────────────────────────────────────────
export interface SettingsMap {   // claves conocidas y su tipo
  'locale': string;                         // 'es-DO'
  'theme': 'system' | 'light' | 'dark';
  'disclaimer.acceptedAt': Timestamp | null;
  'backup.lastVerifiedAt': Timestamp | null;
  'backup.reminderDays': number;            // 30
  'workspace.lastOpened': Id | null;
  'demo.offered': boolean;
}
export interface WorkspaceSettingsMap {
  'capture.lastKind': 'income' | 'expense';
  'capture.lastAccountId': Id | null;
  'home.cards': string[];                   // ids de HomeCardDef visibles y su orden; vacío: las de la plantilla
  'ledger.columns': Id[];
  modules: Record<string, boolean>;         // puestos o quitados a mano; sin valor, el de la plantilla
  'modules.offered': Record<string, Timestamp>;
  'nav.bar': TemplateDestination[];         // barra del móvil; vacío: la de la plantilla
  'nav.order': TemplateDestination[];       // orden de los destinos; vacío: el de siempre
  'books.fiscalYearStart': number;
}
export interface SettingsService {
  get<K extends keyof SettingsMap>(key: K): Promise<SettingsMap[K]>;
  set<K extends keyof SettingsMap>(key: K, value: SettingsMap[K]): Promise<void>;
  getWs<K extends keyof WorkspaceSettingsMap>(workspaceId: Id, key: K): Promise<WorkspaceSettingsMap[K]>;
  setWs<K extends keyof WorkspaceSettingsMap>(workspaceId: Id, key: K, value: WorkspaceSettingsMap[K]): Promise<void>;
  all(): Promise<SettingsMap>;              // todos, con su valor por defecto
  allWs(workspaceId: Id): Promise<WorkspaceSettingsMap>;
  patchWs(workspaceId: Id, patch: Partial<WorkspaceSettingsMap>): Promise<void>;  // o entran todos o ninguno
}

// ── Plantillas ─────────────────────────────────────────────────────────
export type TemplateSource = string /* id empaquetado */ | TemplateFile /* archivo importado */;
export interface ApplyTemplateInput { name: string; ownerName?: string; currency?: Currency; color?: string;
  openingBalances?: Record<string /* account key */, OpeningInput>; isDemo?: boolean }
export interface TemplatesService {
  list(): TemplateFile[];                                    // síncrono: son datos empaquetados
  get(templateId: string): TemplateFile;                     // not_found si no existe
  preview(template: TemplateSource): TemplatePreview;        // lo que se va a crear (Frappe Books)
  apply(template: TemplateSource, input: ApplyTemplateInput): Promise<Mutation<Workspace>>;  // UNA acción template_apply
  applyWithKeys(template: TemplateSource, input: ApplyTemplateInput): Promise<Mutation<AppliedTemplate>>; // + keyMap
  validate(input: unknown): TemplateValidation;              // forma, claves y recetas; todas las incidencias a la vez
  parse(json: string): TemplateValidation;                   // texto de un .cuadra-plantilla.json
  exportFromWorkspace(workspaceId: Id, opts?: ExportTemplateOptions): Promise<TemplateFile>; // solo estructura
  serialize(file: TemplateFile): { json: string; fileName: string };
}
// Formato versionado 'cuadra-template' v1 en src/templates/schema.ts (las cinco plantillas empaquetadas se
// cargan allí porque core solo puede importar templates/schema). apply con forma inválida → template_invalid
// (details.issues); si solo fallan recetas de vistas → invalid_recipe.

// ── Respaldo ───────────────────────────────────────────────────────────
export type BackupInput = Blob | string;                      // string: solo un respaldo de formato 1
export interface BackupService {
  /** F-81/83/84: escribe el archivo por partes, lo relee entero y compara antes de devolverlo. */
  export(opts: BackupScope & { password?: BackupKey }): Promise<{
    blob: Blob; bytes: number; encrypted: boolean; verified: true; createdAt: Timestamp;
    counts: Record<BackupTable, number>; suggestedName: string }>;   // cuadra-2026-11-26.cuadra.zip, o .cuadra cifrado
  /** La UI llama esto cuando el archivo ya se guardó/descargó. */
  markVerified(at?: Timestamp): Promise<void>;
  /** Sin escribir nada. Cifrado sin contraseña → ok:false, encrypted:true, error:'password_required'. */
  inspect(input: BackupInput, opts?: { password?: BackupKey }): Promise<BackupInspection>;
  /** Leído, comprobado y subido a la versión actual. Las fotos se piden de una en una por su huella. */
  read(input: BackupInput, opts?: { password?: BackupKey }): Promise<{ file: BackupFile; photo(sha256: string): Promise<Uint8Array> }>;
  /** F-87: reemplaza TODO. Antes guarda una copia de lo que hay y la relee; si no puede, `copy_failed` y no sigue. */
  restoreAll(input: BackupInput, opts: { confirm: true; password?: BackupKey }): Promise<{ workspaces: number; transactions: number; copy: SafetyCopy }>;
  /** F-88: un espacio del respaldo entra como espacio NUEVO, con ids nuevos. */
  importWorkspace(input: BackupInput, sourceWorkspaceId: Id, opts?: { rename?: string; password?: BackupKey }): Promise<Mutation<Workspace>>;
  /** Para quien vaya a reemplazar el libro por otra vía (reviews.openBook). `settle()` retira las más viejas. */
  copyBefore(reason: CopyReason): Promise<{ copy: SafetyCopy; settle(): Promise<void> }>;
  copies(): Promise<SafetyCopy[]>;                             // de la más reciente a la más antigua
  copyFile(id: Id): Promise<Blob>;
  restoreCopy(id: Id, opts: { confirm: true }): Promise<{ workspaces: number; transactions: number; copy: SafetyCopy }>;
  deleteCopy(id: Id): Promise<void>;
}
export interface BackupInspection {
  ok: boolean; error?: ErrorCode; encrypted: boolean; formatVersion: number; schemaVersion: number; appVersion: string;
  createdAt: Timestamp; scope: 'all' | 'workspace';
  workspaces: Array<{ id: Id; name: string; transactions: number; accounts: number }>;
  counts: Partial<Record<BackupTable, number>>;
  needsUpgrade: boolean;
}

// ── Importación CSV y Excel ────────────────────────────────────────────
// La UI lee el .xlsx con read-excel-file y pasa las filas a fromRows(); el .csv con decode() + parse().
export type Cell = string | number | boolean | Date | null | undefined;
export interface RawTable { headers: string[]; rows: Cell[][]; delimiter?: string; encoding?: 'utf-8' | 'latin1' }
export type DateFormat = 'auto' | 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd' | 'dd-MM-yyyy' | 'd/M/yy' | 'excel_serial';
export interface ColumnMapping {
  date: { column: number; format: DateFormat };
  amount:
    | { mode: 'signed'; column: number }                          // negativo = salida
    | { mode: 'split'; inColumn: number; outColumn: number }       // columnas Debe/Haber, Entrada/Salida
    | { mode: 'with_type'; column: number; typeColumn: number; inValues: string[] };
  amountLocale: string | 'auto';                                   // cómo vienen los números en el archivo
  account?: { column: number };                                    // columna de cuenta (por nombre)
  optionMap?: Record<Id /* fieldId */, Record<string, Id>>;        // alias editables texto → opción
  description: { column: number } | { fixed: string };
  notes?: { column: number };
  fields: Record<Id, { column: number }>;                          // listas: el texto se casa con opciones
  createMissingOptions: boolean;
}
export type ImportRowStatus = 'ok' | 'warning' | 'error' | 'duplicate' | 'opening_suspect' | 'empty';
export interface ImportPreviewRow {
  index: number; status: ImportRowStatus; skipByDefault: boolean;
  draft: TxDraft | null; issues: Array<ErrorCode | MoneyParseError | Warning['code'] | 'unparseable_date'>;
  raw: string[];
}
export interface ImportPreview {
  rows: ImportPreviewRow[];
  totals: { inMinor: Minor; outMinor: Minor; count: number };     // solo filas que se importarían
  newOptions: Array<{ fieldId: Id; label: string; rowCount: number }>;
  accountHasOpening: boolean;
}
export interface ImportCsvService {
  parse(text: string, opts?: { delimiter?: string }): RawTable;            // papaparse, detecta delimitador y BOM
  decode(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'latin1' }; // UTF-8 o windows-1252
  fromRows(rows: readonly (readonly Cell[])[], opts?: { headerRow?: number }): RawTable;  // filas de Excel
  detectColumns(raw: RawTable, fields?: Field[]): ColumnGuess[];
  suggestMapping(raw: RawTable, fields: Field[]): Partial<ColumnMapping>;   // "Fecha", "Monto", "Débito", "Concepto"...
  preview(workspaceId: Id, accountId: Id, raw: RawTable, mapping: ColumnMapping,
          opts?: { fileTotalMinor?: Minor; fileTotalInMinor?: Minor; fileTotalOutMinor?: Minor }): Promise<ImportPreviewResult>;
  // ImportPreviewResult = ImportPreview + fileTotals, fileTotalDifference, resolved (formato y locale elegidos);
  // cada fila gana opening, pendingOptions y duplicateOf; newOptions trae `similar`.
  /** Nada se guarda antes de esto. Crea opciones nuevas + un lote 'import'. Nunca toca movimientos existentes. */
  commit(workspaceId: Id, accountId: Id, preview: ImportPreview,
         opts: { include: number[] /* índices de filas */; fileName: string; mapping: ColumnMapping }):
    Promise<Mutation<{ batchId: Id; imported: number; skipped: number; createdOptions: number;
      check: { file: ImportTotals; book: ImportTotals; matches: boolean } | null }>>; // el lote releído contra el archivo entero
  /** CSV modelo con las columnas de los campos del espacio (Frappe Books). */
  templateCsv(workspaceId: Id): Promise<string>;
  /** Lo mismo como tabla, para escribir un .xlsx con write-excel-file. */
  templateTable(workspaceId: Id): Promise<{ headers: string[]; rows: string[][] }>;
}
// commit crea las opciones nuevas en una transacción propia (sin acción) y luego UN createMany con lote
// 'import' y acción 'import'; si createMany falla, borra esas opciones (nadie las usa). El aviso far_date
// solo salta a más de 90 días en el futuro o más de 10 años atrás.

// ── Inicio de sesión local ─────────────────────────────────────────────
// Persistencia en settings (scope ''), claves auth.*: solo hashes PBKDF2 con sal, nunca la contraseña ni la
// clave de recuperación. La sesión vive en memoria: un reinicio arranca bloqueado. La base local NO se cifra.
export interface AuthStatus { enabled: boolean; locked: boolean; hasRecoveryKey: boolean; autoLockMinutes: number;
  profileName: string | null; failedAttempts: number; retryAt: Timestamp | null; passwordChangedAt: Timestamp | null }
export interface AuthService {
  status(): Promise<AuthStatus>;                 // relee la base y aplica el auto-bloqueo
  snapshot(): AuthStatus | null;                 // síncrono, para useSyncExternalStore
  setup(input: { profileName: string; password: string }): Promise<{ recoveryKey: string }>; // se muestra UNA vez
  unlock(password: string): Promise<void>;       // 5 intentos libres; luego 30 s que se doblan hasta 15 min
  unlockWithRecoveryKey(recoveryKey: string, newPassword: string): Promise<void>;
  lock(): void;
  changePassword(current: string, next: string): Promise<void>;
  regenerateRecoveryKey(password: string): Promise<{ recoveryKey: string }>;
  disable(password: string): Promise<void>;
  setAutoLock(minutes: number): Promise<void>;   // 0 = nunca; 1–1440; 5 por defecto
  touch(): void;                                 // la UI lo llama con cada interacción
  checkIdle(): boolean;                          // la UI lo llama cada ~15 s y en visibilitychange
  confirmPassword(password: string): Promise<void>; // antes de algo delicado; no toca la sesión, mismo límite de intentos
  encrypt(plaintext: string): Promise<EncryptedEnvelope>;   // con la contraseña de la sesión abierta
  decrypt(envelope: EncryptedEnvelope): Promise<string>;
  subscribe(listener: (s: AuthStatus) => void): () => void;
}
// Sin crypto.subtle (http://ip-de-la-red) todo lanza crypto_unavailable; la UI usa isCryptoAvailable().
// Respaldo: las claves auth.* no salen nunca y restaurar conserva las del equipo (como sys.*).

// ── Datos de ejemplo ───────────────────────────────────────────────────
export type DemoProfileId = 'colmado' | 'despacho' | 'personal' | 'iglesia';
export interface DemoService {
  profiles(): Array<{ id: DemoProfileId; name: string; description: string; templateId: string }>;
  /** Plan puro, sin escribir (determinismo y vista previa). */
  plan(profile: DemoProfileId, opts?: { seed?: number; months?: number; anchor?: IsoDate }): Promise<DemoPlan>;
  /** Crea un espacio nuevo is_demo=1 con ~14 meses que terminan en clock.today(). Avisos: saldo negativo FINAL. */
  seed(profile: DemoProfileId, opts?: DemoSeedOptions): Promise<Mutation<DemoSeedResult>>;
  /** Los cuatro, en orden. `opts.onBook` avisa de cada libro en cuanto está entero (6, «Entrar sin esperar»). */
  seedAll(opts?: DemoSeedOptions): Promise<Array<Mutation<DemoSeedResult>>>;
  /** Para el constructor: anota el libro en una base en blanco y devuelve sus filas. */
  build(profile: DemoProfileId, opts?: DemoSeedOptions): Promise<DemoBook>;
  /** Los que todavía están por llegar, y traerlos al volver a abrir. */
  pending(): Promise<DemoProfile[]>;
  resume(): Promise<void>;
}
```

**Buscador** (`core/services/search.ts`). `find(ws, { text, only?, skip? })` busca en todo el espacio y devuelve grupos por tipo, lo que va primero si un nombre coincide entero, qué trozo sobra cuando no hay nada y si lo escrito se lee como un movimiento. El total de movimientos es el de la lista con `searchFilter(text)`. Las cifras de cada resultado salen de las mismas funciones que las de su pantalla, y solo de los que se enseñan. `lookup(ws, refs)` y `frequent(ws)` sirven a lo que se ve sin escribir. En la interfaz, `app/data/search.ts` (`useSearch`, `useSearchStart`) lo dice en la lengua de la pantalla. Con 50 000 movimientos cada tecla responde en unos 100 ms (`search.perf.test.ts`).

### 3.6 Unidad de trabajo y eventos

```ts
// src/core/events.ts
export type TableName = 'workspaces' | 'accounts' | 'transactions' | 'transaction_field_values'
  | 'batches' | 'fields' | 'field_options' | 'saved_views' | 'audit_log' | 'settings';
export interface ChangeEvent {
  workspaceId: Id | null; tables: TableName[]; reason: string;
  action: { id; action; entityType; entityId; params } | null;  // lo que se escribió en el historial
  facts: readonly DomainFact[];                                 // umbrales cruzados (facts.ts); casi siempre vacío
}

// src/core/uow.ts
export interface UowCtx {
  tx: SqlExecutor; clock: Clock; ids: IdGen; audit: AuditWriter;
  touch(...tables: TableName[]): void;
  warn(w: Warning): void;
  fact(f: DomainFact | null): void;
}
/** Abre transacción, ejecuta fn, hace COMMIT y emite UN ChangeEvent. Todo servicio que escribe pasa por aquí. */
export function mutate<T>(deps: CoreDeps, workspaceId: Id | null, reason: string,
  fn: (ctx: UowCtx) => Promise<T>): Promise<Mutation<T>>;
```

Patrón obligatorio dentro de cada mutación: (1) leer estado previo, (2) validar duro → `DomainError`, (3) escribir, (4) `audit.record` con el diff, (5) `touch(...)`. Si el diff está vacío no hay acción ni evento. Un mensaje nuevo en el historial pide su línea en `INVERSES` (3.18). Dentro de `compose` hay un solo evento para todo, tras el COMMIT.

**Hechos (0.2).** Lo que la acción no cuenta por sí sola va en `event.facts`: `debt_cleared`, `invoice_paid`, `statement_balanced`, `goal_reached`, `batch_balanced`. `core/facts.ts` tiene una función pura por hecho: recibe la cifra de antes y la de después, que el servicio ya leyó, y devuelve null si no se cruzó nada; el servicio hace `ctx.fact(goalReached(goal, antes, después))`. Reglas: solo al cruzar, no por estar ya cruzado; ninguna lectura de más; salen tras el COMMIT, y si se deshace no salen. Cerrar un mes, saldar una deuda o terminar una conciliación ya lo dice `event.action`. Quien avise o celebre mira `reason`: `schedules.runDue`, `import.*`, `demo.*` y `backup.*` no se cuentan uno por uno.

### 3.7 Formato del respaldo (ZIP con el libro y las fotos aparte)

Desde el formato 2 el respaldo es un ZIP corriente, sin comprimir, que se abre con cualquier programa: `libro.json` (el `BackupFile` de abajo, sin la columna `bytes`) y cada foto en `fotos/<sha256>`, con la extensión de su tipo. Se escribe y se lee de foto en foto. Al abrir solo se admite lo que `core/archive/zip.ts` sabe escribir: nada comprimido, ningún nombre raro, y cada foto se contrasta con su huella. Los `.cuadra.json` de formato 1, con las fotos en base64, se siguen abriendo.

```ts
// src/core/services/backup.ts
export interface BackupFile {
  format: 'cuadra-backup';
  formatVersion: 1 | 2;              // 2: ZIP con las fotos aparte; 1: un solo JSON
  schemaVersion: number;             // migración de la BD que lo produjo (001 → 1)
  appVersion: string;                // package.json version
  createdAt: Timestamp;
  scope: 'all' | 'workspace';
  workspaceIds: Id[];
  /** sha-256 hex de JSON.stringify(tables) con claves en orden fijo (crypto.subtle). */
  checksum: string;
  counts: Record<BackupTable, number>;
  tables: Record<BackupTable, { columns: string[]; rows: SqlValue[][] }>;
}
export type BackupTable = 'workspaces' | 'accounts' | 'batches' | 'fields' | 'field_options'
  | 'transactions' | 'transaction_field_values' | 'saved_views' | 'audit_log' | 'audit_log_changes' | 'settings';
```

- **Tablas, no objetos de dominio:** el respaldo es un volcado fiel (incluye `seq`, `next_seq`, historial). Legible con cualquier visor JSON (espíritu de Paisa/Ledger).
- **Excluido:** `schema_migrations` y las claves `sys.*` y `auth.*` de `settings` (estado interno y hashes de la contraseña del equipo). Restaurar conserva las de la instalación: un respaldo nunca cambia la contraseña local.
- **Cifrado opcional:** el ZIP entero va cifrado por bloques de 1 MB (`core/archive/sealed.ts`, construcción STREAM sobre AES-256-GCM, clave PBKDF2-SHA256, sal y nonce nuevos por archivo). El número de bloque y la marca de último van en el nonce, y la cabecera autentica todos los bloques: quitar, cortar o cambiar de orden no descifra. Se llama `.cuadra`, porque ya no lo abre un programa de ZIP. Los sobres antiguos (`EncryptedEnvelope`) se siguen abriendo. Un respaldo hecho antes de cambiar la contraseña se abre solo con la contraseña con la que se hizo.
- **Versiones:** `schemaVersion > actual` → `backup_from_newer_version` ("actualiza Cuadra"). `schemaVersion < actual` → se aplican en memoria los *upgraders* `src/core/services/backup-upgrades/<n>.ts` (uno por cada migración que cambie forma) antes de insertar. 001 no necesita ninguno. Un respaldo del esquema 1 no trae las tablas de la 002 (`backupTablesOf`): se restauran vacías y `ensureSealed` estrena la cadena.
- **Restaurar todo:** `copyBefore('restore')` (un respaldo entero en `CuadraDeps.copies`, releído; si falla, `copy_failed` y no se restaura) → transacción: `INSERT sys.maintenance` → `DELETE` de todas las tablas en orden inverso de FK → `INSERT` en orden de FK por bloques de 200 filas y en tandas de `ROWS_PER_TRIP` (de una en una, con triggers, escribía gigas de temporales; en un solo `SAVEPOINT` el tiempo crece con el cuadrado de las filas) → `DELETE sys.maintenance` → acción `backup_restore` en historial → `PRAGMA foreign_key_check` vacío o ROLLBACK.
- **Copias de este equipo:** se guarda una antes de restaurar, de volver a otra copia y de abrir encima el libro de un cliente. Quedan las 3 últimas (`MAX_COPIES`), y la más vieja sale cuando la nueva ya sirvió. Las de otro libro encontrado en el navegador no se retiran nunca solas. También se enseñan las imágenes de antes de migrar, salvo en Tauri, donde la CSP no deja abrir el worker que las convierte. Van en claro, como el libro.
- **Importar un espacio:** se genera un mapa `idViejo → idNuevo` para todas las filas del espacio (incluidos `transfer_group_id`, `merged_into_id`, `params/meta` que contengan ids conocidos) y se inserta en modo mantenimiento (para conservar `seq`).

### 3.8 Notas de la Oleada 2 (donde el código cambió el contrato)

**Una migración para el volumen: no se hizo** (la 002 que existe hoy es otra cosa: 3.10). `createMany` con 5 000 borradores tarda 415–494 ms en Node (la referencia mínima que impone el trigger, reservar e insertar fila a fila, es 304 ms). Queda para la Oleada 4 medirlo en el navegador real (OPFS); si pasa de ~1,5 s, el diseño propuesto para la 002 es que el trigger exija `seq = MAX(seq) + 1` y `seq < next_seq`, reservar un bloque por cuenta con un solo UPDATE e insertar con `runMany`. Tampoco se añadió el índice de cobertura `tx_ws_agg` que propuso 2C (baja el cubo del panel de ~15 a ~10 ms en Node): necesitaría esa migración.

**Movimientos (2A).**
- Crear con un campo u opción inactivos es error duro (`field_inactive`, `option_inactive`); editar conserva los valores que no cambian y vaciar siempre se permite. Editar un anulado → `already_voided`; `duplicate` de un saldo inicial → `opening_exists`.
- `far_date.days` lleva signo (positivo = futuro). `createMany` solo avisa del saldo final negativo por cuenta; los avisos por fila salen en `batches.capture` o con `computeWarnings` (validation.ts).
- `createMany().ids` trae un id por borrador en orden (transferencia → su lado de salida). `insertBatch(ctx, input)` es `createMany` sin transacción ni historial, para componer un guardado con UNA acción propia (importación, demo).
- Historial: las transferencias son `entityType 'transfer'` con el id del grupo; un alta lleva una línea `'*'` con la instantánea; anular/restaurar un lote escribe una línea `status` por fila; `history`/`forEntity` van de lo más reciente a lo más antiguo e incluyen la acción que creó el lote. `setOpening` sobre un saldo inicial anulado lo edita y restaura en la misma acción.
- Reutilizar el último `seq` choca con UNIQUE (SqlError), no con el trigger; los no reservados o saltados dan `seq_not_reserved`.

**Estructura (2B).** Moneda por espacio con decimales bloqueados si hay movimientos (`currency_locked`). `workspaces.purge(id, nombreExacto)` borra en modo mantenimiento y deja una acción en el historial general. Reordenar y cambiar ajustes no escriben historial (solo evento); desactivar o borrar campos/opciones → `config`; renombrar → `edit` con `audit.*.rename`. `insertOpeningTx` (accounts.ts) crea saldos iniciales al crear cuentas y aplicar plantillas dentro de la transacción del llamador.

**Consultas e informes (2C).** `ReportDocument` gana `recipe`, `accounts` y `fields` (se pinta y exporta sin más consultas). En `Totals` los montos solo suman activos; `count` cuenta el conjunto pedido y `voidedCount` los anulados que cumplen el resto del filtro. Los grupos de un resumen solo cuentan entradas y salidas. En un campo sí/no, "sin valor" cuenta como "No". Vistas: nombre único por tipo sin distinguir mayúsculas (`duplicate_label`), nombre vacío → `name_required`, borrar = acción `archive` con `audit.view.remove`. Cursor o filtro con forma inválida (incluidas fechas inexistentes) → `invalid_recipe`. Exportación tabular en `src/core/export/tabular.ts` (`transactionsToSheet`, `summaryToSheet`, `auditToSheet`, `reportToSheets`, `sheetToRows`; columnas con `key` y tipo `'number'`).

**Respaldo e importación (2D).** Ver 3.5 y 3.7. `APP_VERSION` del núcleo es el valor por defecto; la cáscara pasa la real. Upgraders en `services/backup-upgrades/` (ninguno registrado: la 001 no lo necesita). `suggestMapping` toma Débito/Cargo/Retiro como salida y Crédito/Abono/Depósito como entrada (extracto bancario), pero Debe como entrada y Haber como salida (libro de caja); la UI debe dejar cambiarlo.

**Inicio de sesión (2F).** Ver `AuthService` en 3.5. Contraseña de 8 a 1 024 caracteres (normalizada a NFC); la clave de recuperación (6 grupos de 4 símbolos Crockford, el último de control) sigue sirviendo tras usarla; los intentos fallidos no van al historial; si otra vía reescribe `auth.*`, el servicio relee y bloquea.

**Por venir (0.2).** `schedule-rule.ts` calcula las fechas de un fijo (puro, sin reloj). `services/schedules.ts` (`cuadra.schedules`) las registra, `services/debts.ts` (`cuadra.debts`) lleva las deudas y `services/forecast.ts` (`cuadra.forecast`) proyecta el saldo; ninguno guarda totales.

**Guarda de vínculos (0.2).** Todo cambio de un movimiento (`transactions.update`, `void`, `restore`, `batches.void`, `batches.restore`) pasa por `services/movement-guard.ts`: `linksOf` lee en un viaje a qué está enlazado (deuda, fecha de un fijo, conciliación, facturas, impuestos, compra dividida, arqueo), `rulesFor` lanza lo que lo impide y `applyEffects` escribe lo que cambia con él en la misma acción de historial. Lo terminado manda: un periodo cerrado, una conciliación terminada o una deuda perdonada no se tocan. Anular el pago de una deuda ya pagada la reabre con sus fijos (`debt_reopened`). Una deuda no se cierra como pagada si le falta (`debt_has_balance`). Una compra dividida cambia entera (fecha, concepto, tipo, anular, restaurar); un lote que solo trae una de sus partes no la anula suelta (`split_mismatch`). `transactions.moveToAccount` anula y anota en la otra cuenta con los vínculos heredados (`inheritLinks`), y `transactions.setVoidReason` escribe el motivo después. Quien añada otra cosa que se enlace a un movimiento la añade a `linksOf` y decide ahí qué pasa al anular, restaurar, editar y mover.

**Uno que pasó a otra cuenta no vuelve con el nuevo vivo.** Entre los dos solo queda el historial (`audit.tx.move`, `audit.bulk.account`, la vuelta atrás de este y, si el pase se hizo en la copia del contador, las líneas `moved_to` y `moved_from` que escribe la devolución). `linksOf` sigue la familia en los dos sentidos y `applyRules` lanza `movement_moved` con el vivo (`transactionId`, `seq`, `account`), por cualquier camino: de uno en uno, «Deshacer», en bloque (se salta como `moved`) o devolviendo un lote (se niega entero). Con todos anulados sí vuelve cualquiera, y se trae la línea de la deuda y la fecha del fijo que se había llevado el otro. Quien cree otra forma de sustituir un movimiento por otro la suma a `MOVE_LINE`.

**Quién rellena solo (0.2).** `core/autofill.ts`, una regla para el formulario, el texto, importar y conciliar. Precedencia: lo dicho, lo esperado (un fijo o una deuda), la costumbre exacta del concepto (el mismo, cifra por cifra; mayúsculas, tildes y signos no cuentan), la del contacto, un concepto parecido o el mismo con otras cifras (solo tipo y categoría, `low`) y los impuestos de la categoría. Nunca monto ni fecha, ni una persona, un método o una cuenta por parecido. `transactions.fillContext(ws)` lee una vez lo que hace falta (500 conceptos, campos, cuentas, impuestos por categoría) y `autofill(borrador, contexto)` es puro: se puede llamar en cada tecla. `matchExpected(borrador, agenda, deudas)` dice con qué de lo pendiente encaja y `clear` si se puede ofrecer sin preguntar cuál. Qué deuda paga una línea lo decide `debtsPaidBy`, la misma al importar y al conciliar: hace falta el nombre de la deuda o de su persona, y que el monto quepa en lo que falta. La costumbre no se guarda: es lo último que se hizo, así que corregir o fusionar una categoría la corrige sola. `parseQuickText` usa la misma función; `partialOf` pasa un borrador suyo a la forma común. Las cuatro pantallas le pasan el mismo contexto (`src/test/proposals.doors.test.ts` las recorre): el texto rápido no escribe lo que sale de la costumbre, lo propone el formulario; y en una hoja cada fila propone lo de su concepto, sin volver a poner lo que la persona quitó. El formulario propone cuando el concepto está dicho (una pausa, elegirlo o guardar), y si guardar metería una cuenta o un impuesto que no está a la vista, lo enseña primero.

**Relacionado y bloqueos (0.2).** `relations.of(ref)` devuelve lo que tiene alrededor una cosa (`related`, con su `ref` para abrirla) y, de un movimiento, lo que no se le puede hacer (`locks`: operación, código de error y quién lo impide). Los bloqueos no son otra lista de reglas: se prueba cada cambio contra `rulesFor`, la misma guarda que lo impediría al guardar. El nombre del vínculo es el mismo por los dos lados: el abono `pays` la deuda, y la deuda enseña ese abono con `pays`. A dónde lleva cada `EntityRef` lo sabe solo `hrefFor` (`app/registry/links.ts`); `links.test.ts` lista las que aún no tienen pantalla. Un movimiento con comprobante lleva a su mes en Impuestos (`reported_in` → `tax_month`, con id `AAAA-MM`); solo se enseña con el módulo encendido, y es la única «cosa» que no es una ficha sino una pantalla puesta en ese mes.

**Importar es atómico (0.2).** `importCsv.commit` crea las opciones nuevas y los movimientos en la misma transacción y la misma acción (`reason: 'import.commit'`); si algo falla no queda nada. `preview` añade a cada fila `filled` (lo que se propone) y `match` (el fijo o la deuda que cumple, solo si está claro y cada fecha una vez), con las mismas lecturas sean cuantas sean las filas. Nada entra sin aceptarlo: `commit({ fill: [filas] })` pone los valores propuestos, y `match` se acepta después con `schedules.link` o `debts.addPayment` y el movimiento de `value.rows`.

**Opciones canónicas (0.2).** Fusionar pasa al destino lo que sigue vivo (movimientos de periodos abiertos, fijos, deudas, borradores de factura, comprobantes de meses abiertos, la ficha del contacto) y no toca lo cerrado, lo emitido ni los cargos: conservan la opción de antes y cuentan por el destino. Quien agrupe por opción pasa la clave por `canonicalOf` (`core/canonical.ts`); quien filtre con `any_of` no hace nada, porque `sql/filter.ts` ya trae las absorbidas; quien busque por su cuenta usa `withMerged`. Los topes de presupuesto se suman al leer. Cuenta contable e impuestos: gana el destino (`merge_links_differ`), y si no tiene, hereda. Dos documentos distintos no se juntan (`contact_exists`, `reason: 'tax_id'`). Una fusionada no se reactiva. `services/option-links.ts` guarda la lista de tablas que apuntan a una opción (`OPTION_USES`): borrar, desactivar y cambiar de papel la usan, y una prueba la compara con las claves ajenas del esquema. Solo un campo activo puede tener cada papel de `category`, `contact`, `payment_method` y `reference` (`role_in_use`).
- `schedule_occurrences` solo tiene filas de lo ya resuelto (`posted`, `skipped`) o retenido (`pending`: nunca se registra solo). Lo demás se calcula de la regla. Una fecha registrada no se vuelve a pedir sola aunque se anule su movimiento; a mano se puede registrar de nuevo (`post`) o enlazar con otro (`link`). Deshacer (`undo(auditActionId)`, para «Pagado», «Anotar los 6», enlazar y omitir) es otra cosa: no se pagó, así que anula lo registrado y la vuelve a pedir. La fecha a la que se le volvió a contestar después se queda como está y vuelve en `failed` (`occurrence_resolved`). La 009 es lo único que lo permite en la base, y solo con el movimiento anulado o enlazado a mano. Un fijo en pausa no cubre la deuda que paga (`debtItems`): mientras dure la pausa, la deuda se pide entera.
- `runDue` registra lo automático vencido, cada fecha en su propia unidad de trabajo; con más de 31, o con un impedimento, no registra y devuelve el motivo. La UI lo llama al abrir, al cambiar el día y al crear un fijo automático.
- Registrar una fecha es UNA acción (`post`) que incluye el movimiento y, si el fijo paga una deuda, su abono. Para eso `transactions.ts` expone `insertMovements(ctx, ws, drafts)`: el alta sin transacción ni historial propios.
- Quien ya anotó el pago lo enlaza: `schedules.link(fijo, fecha, movimiento)` da la fecha por registrada sin anotar nada, y abona la deuda del fijo si el movimiento no la abonaba ya. Las condiciones (misma cuenta y tipo, 5 días, mismo monto o a menos de un 35 % si es estimado) están en `core/schedule-match.ts`, que también propone: `matchSchedules` con lo que aún no se guardó, `schedules.linkCandidates` con lo guardado. `clear` dice si una sola fecha encaja mejor que las demás. Nada se enlaza solo. Un movimiento cumple una sola fecha. `schedules.noted` hace la pregunta al revés: qué fechas pendientes ya están anotadas.
- Un espacio importado llega con sus fijos automáticos en pausa (aviso `schedules_paused`): una copia que anota sola se aparta del libro original. Restaurar un respaldo entero no los toca.
- El saldo de una deuda depende de sus movimientos: quien lo muestre debe refrescar también con los cambios de `transactions`.
- `schedules.suggest` propone fijos con una regla explicable (cabecera de `schedule-suggest.ts`). `dismiss` recuerda la `key` de lo que se descartó.
- Cada fijo trae `monthlyMinor` y `yearlyMinor`, y el resumen del mes, `outMinor` y `outYearlyMinor`: lo que pesa, sea cual sea su regla. Quien pinta no multiplica por doce.
- `subscriptions.keep` guarda en `keptOn` que se miró y se sigue usando; con la fecha de antes, lo deshace. `accept` también lo guarda: quien acaba de decir que la paga no necesita otra pregunta. `subscriptions.dismiss(ws, key, false)` vuelve a ofrecer lo descartado.
- `forecast.get({ trying })` proyecta un fijo cambiado (regla o monto) sin guardarlo, con la misma `patchRule` que usa `update`: lo que se prueba es lo que sale.
- `forecast.get` da de cada cosa cuánto mueve el saldo (`netMinor`: lo que solo cambia de cuenta, cero) y `crowded`, el día de más adelante en que se junta más de lo que sale: dos cosas o más y al menos un cuarto del tramo.
- `schedules.settled(ws, { from, to })` es lo ya resuelto, de lo último a lo primero: fechas de fijos, abonos y pagos de tarjeta. Cada cosa de la agenda dice de quién es (`contactId`) o que es de un san.
- `services/allocation.ts` (`cuadra.allocation`) reparte lo que llegó: aparta y pasa a ahorros en una sola acción, y `undo` la devuelve entera. La cifra de partida es la de `payday`. La última vez queda en el ajuste `allocation.last`.

**Revisión adversarial (cierre de la Oleada 2).** Pruebas en `src/test/adversarial.test.ts` y `src/test/identity.random.test.ts` (modelo independiente con BigInt sobre operaciones aleatorias deterministas). Cambios de contrato que salieron de ahí:
- *Techo de volumen por espacio:* la suma de `amount_minor` de todos los movimientos del espacio (activos y anulados; una transferencia cuenta sus dos lados) no pasa de `MAX_MINOR` (unos 90 billones de pesos). Lo comprueban `assertWorkspaceCapacity` (validation.ts) al crear y al editar al alza, y `insertOpeningTx`; si no cabe → `invalid_amount` con `details.reason = 'workspace_total_too_large'`. Así ningún saldo, total ni grupo sale de los enteros seguros (antes, dos montos cercanos a 2^53 rompían `Money.add` con un `RangeError` y dejaban el panel sin leer).
- *Captura e importación:* la fila que haría pasar la suma del lote o del archivo de `MAX_MINOR` sale como `too_large` (error de fila), no como `RangeError`.
- *Restaurar e importar un espacio* comprueban, antes de salir del modo mantenimiento, I-7 (`seq` 1..n y `next_seq = n + 1`), I-9 (transferencias de dos lados coherentes), fechas reales (`date(x) = x`) y el techo de volumen; si algo falla → `backup_invalid` con `details.reason = 'integrity'` y ROLLBACK. El checksum no es una firma: un archivo editado a mano con el checksum recalculado llegaba a dejar cuentas inservibles.
- *CSV:* `sheetToRows` antepone `'` a las celdas de texto que empiezan por `= + - @`, tabulador o retorno (inyección de fórmulas); el dinero sale aparte como decimal canónico.
- *Fechas de saldo inicial:* `validateOpening` usa `isStorableDate` (años 1000–2999), como el resto.

**Mensajes del historial.** Cada acción guarda `message` (clave i18n) y `params`; los textos están en `src/i18n/es/audit.ts` (y `auth.audit.*` en `auth.ts`). Los montos viajan en unidad menor y la UI los formatea con `Money.format`; una prueba comprueba que toda clave `audit.*` del núcleo tiene texto.

### 3.9 Notas de la Oleada 4 (cambios de API y de rendimiento)

**Puerto.** `SqlExecutor.runSeries?` (ver 3.1) y el helper `runSeries(exec, steps)`. Se exportan desde `src/core/index.ts` `csvSafeText` y el tipo `SqlStep`.

**Escritura en bloque.** `insertRows` (de `createMany`, `insertBatch`, importación y demo) calcula los `seq` de antemano y manda el INSERT del lote más los pares «reservar `seq` + INSERT» en un solo `runSeries`; el trigger `tx_seq_reserved` no cambia y aborta si algún número no cuadra, así que no hubo que cambiarlo. `loadWorkspaceContext` lee espacio, cuentas, campos y opciones en una sola consulta JSON. En `insertBatch` el saldo final solo se consulta para las cuentas que bajan. Carga de los datos de ejemplo en producción (`vite preview`, perfil nuevo): de 22,0 s y 26 930 mensajes al worker a unos 6 s y 8 461 mensajes, mismo resultado.

**Lecturas.**
- `listTransactions`: las páginas con cursor reutilizan los totales de la primera si el filtro resuelto es el mismo y `total_changes()` no cambió (una sola conexión, ADR-9). El tipo de retorno no cambia.
- `dashboard`: los posibles duplicados se buscan solo en los últimos 30 días y con la regla de las señales (3.10, «Duplicados»). Con 100 000 movimientos, 17 ms de los 144 del panel del mes en Node; el cruce anterior, de 90 días, costaba 29.
- Worker `memory-idb`: un `run` solo cuenta como escritura si `sqlite3_stmt_readonly` dice que puede escribir, y un `exec` de solo BEGIN/COMMIT/END/ROLLBACK no cuenta. Las lecturas ya no vuelcan la base a IndexedDB.

**Vistas.** Una vista nunca ensancha su filtro: ver la regla en 3.4. Aviso nuevo `{ code: 'option_missing'; fieldId; optionId }`, con su texto en `errors.warning.option_missing`.

**Lotes.** `Batch.restorableCount` cuenta las filas anuladas con el lote (`voided_with_batch = 1`). «Restaurar lote» se ofrece mientras sea mayor que 0, aunque haya filas activas. `batches.restore` devuelve `restoredCount` en movimientos lógicos (una transferencia cuenta 1), así que con transferencias los dos números pueden no coincidir.

**El papel de un lote.** Una sola cuenta dice lo que suma (`core/paper-sum.ts`, `paperSum`): la usan la vista previa, el guardado, `batches.list/get` (`Batch.paper`), los avisos, la ficha, las pantallas y `createMany`. Nadie más suma un lote. El papel se lee desde sus cuentas: la de arriba o, si no la hay, las de sus entradas y salidas; una entrada suma, una salida resta, una transferencia cuenta con su signo en esas cuentas y entre dos de ellas no cambia nada. Si todo es de un lado, la cifra es esa suma; con mezcla, entradas menos salidas; sin cuenta y solo con transferencias, lo que se pasó. `mode` (`net` | `in` | `out`) elige mirar solo un lado. Una compra dividida suma por sus partes; la propina y el ITBIS van dentro del monto; con retención cuenta lo que se movió; el 0.15 % del banco se anota en el lote y queda fuera; un monto en otra moneda no se entiende y es un error de fila.

Lo que hay que recordar va en `batches.meta.control` (`services/batch-paper.ts`), sin migración: `mode`, `negative` (la columna guarda el total sin signo), `accepted` (las sumas con las que se aceptó que no cuadraba) y `aside`. Un lote anterior, con total y sin `meta.control`, suma sin signo, como se comprobó al guardarlo, y si se aceptó vale la suma que anotó su entrada del historial. Un descuadre aceptado calla en Inicio y Pendientes mientras la suma sea una de las aceptadas; la ficha lo sigue diciendo, y si algo cambia después (una fila anulada o corregida) vuelve a avisar.

**Guardar un lote** (`services/batch-save.ts`) es `batches.save`; `capture` es un caso suyo y comparte `insertBatch` con `createMany`, que sigue siendo todo o nada. Lo que está bien entra en una transacción con una acción; lo demás vuelve con su fila y su motivo, también lo que solo se sabe al escribir. El total de un lote nuevo se compara con todo lo que se quiere guardar; si no cuadra ni así y no se aceptó, no se guarda nada (`control_mismatch`). Con filas fuera, el descuadre no queda aceptado. Completar (`batchId`) añade al mismo lote con su total y su modo (mensaje `audit.batch.append`); si el lote se quedó sin movimientos, nace otro igual. Deshacer lo añadido anula solo eso, y deshacer el guardado original no se lleva lo añadido. Con `draft`, lo guardado sale del borrador en la misma transacción. «Cuadra» (`BatchPreview.squared`) exige total, suma igual y ninguna fila a medias, con error ni propuesta; `hint` dice la única explicación del descuadre (cifras cambiadas de sitio, fila repetida o signo al revés), y calla si hay dos.

**Repetir** (`services/batch-repeat.ts`): los movimientos vivos en el orden en que se escribieron, una transferencia una vez y las partes de una compra sueltas; sin comprobante, notas, fechas, total ni 0.15 %. Lo archivado, desactivado o fuera de fecha no se arrastra y se dice; lo fusionado pasa a la opción de ahora. `recurring` agrupa los lotes a mano por su nombre sin fecha ni número (`batchNameStem`) y ofrece los que hay al menos dos veces.

**Traer datos (0.2).** `features/import` es una sola pantalla. `source.ts` reconoce el archivo por su contenido y da una tabla o un texto; `importCsv.preview` propone; `core/importing/review.ts` guarda las decisiones de la persona como una lista y las repite sobre cada lectura, así que cambiar de hoja, de columna o de cuenta no pierde lo contestado. Un archivo del banco se lee según la cuenta (lo conciliado, el signo de una tarjeta): al cambiarla se vuelve a abrir (`reread`), sus filas siguen en el mismo puesto y lo puesto a mano se conserva, salvo lo que ya no le vale a la fila (una categoría de entradas en una salida, un «está bien» sobre otro lado). `DOUBTS` es el orden en que se pregunta, y una respuesta vale para las filas iguales (`equalRows`). Se importa con un solo `commit`, así que «Deshacer» es `batches.void`, que también devuelve las deudas a su saldo. Si se marcó un fijo como pagado, antes va `schedules.undo`: anular el movimiento no vuelve a pedir la fecha.

**Entró o salió, al traer.** Lo decide `directionOf` (`core/importing/direction.ts`), que dice además si es seguro; lo dudoso sale con `unclear_kind`. El signo normal de una columna Débito o Crédito es el de la mayoría de sus movimientos; en una tarjeta, una columna de montos con la mayoría en positivo es de cargos (lo positivo sale, lo negativo es un abono); «Todos salen» o «Todos entran» dicho por la persona (`mode: 'one_side'`) no mira signos ni mayorías, aunque una marca escrita en la fila sigue valiendo. Sin signos en los montos, basta que la columna Tipo reconozca algo para que decida y lo demás se pregunte; «Contado» dice cómo se pagó, no el lado. Lo que la columna Estado dice anulado, rechazado o pendiente no entra. Un archivo del banco de una tarjeta no se voltea solo por su saldo si la mayoría de las líneas ya vienen en negativo. El lado que solo sale de una costumbre de confianza baja (el concepto con otras cifras, o uno parecido) se propone y se pregunta, salvo que las palabras de la línea digan lo mismo. La moneda declarada (columna, monto, cabecera o archivo del banco) distinta de la del libro deja la fila fuera (`foreign_currency`). La vista previa lleva `taxDefaults`: la revisión recalcula `filled.taxIds` al corregir y `commit` guarda solo eso. Los impuestos van con su categoría: si solo se parece se proponen con ella, también `low`, y entran si ella entra (aceptada, corregida o en `alike`); la pantalla cuenta solo las que van a guardarlos (`taxedOf`).

**Totales del archivo.** Un «Total» se compara con lo que tiene encima o con lo que entra y sale de verdad. «Total transferencias», «Total saldos iniciales» y «Total programado», los renglones de nuestro pie, con lo de su tipo (columnas Tipo, Contrapartida y Estado).

**Saldo inicial anulado y vuelto a traer.** Una cuenta solo tiene uno y `batch_id` no cambia, así que `commit` revive el anulado, lo apunta en `meta.adopted` del lote nuevo y en `meta.released` del que lo tenía. Las filas de un lote son siempre `batchRowsSql` (`core/sql/filter.ts`), nunca `batch_id` a secas.

**Hojas con fórmulas (0.2).** `Sheet.rows` lleva siempre el valor; `formulas` dice qué celdas son fórmula en Excel y `footer` son filas de totales que el CSV no escribe. En Movimientos, «Total» es solo entradas y salidas; transferencias, saldos iniciales y lo programado van en renglones propios. `sheetsToXlsxBlob` guarda la fórmula con su resultado al lado, porque la vista previa de un teléfono no calcula. `ExportSource.sheets(formato)`: para CSV se da una sola tabla cuando la pantalla es una lista.

**CSV y Excel.** `sheetToRows` protege también las cabeceras con `csvSafeText`, igual que el CSV modelo. `parseCsvText` aplica `csvUnsafeText`, la inversa exacta, a todas las celdas, así que exportar e importar devuelve el texto tal cual. `tableFromRows` y los exportadores de informes ya no usan `Math.max(...)` ni `push(...)` con miles de argumentos: con 130 000 filas leen en unos 170 ms.

**Respaldo.** `backup.lastVerifiedAt` es un ajuste local (`LOCAL_ONLY_SQL`): restaurar no lo pisa con la marca del archivo. Un respaldo cifrado se llama `cuadra-AAAA-MM-DD.cuadra`, sin el nombre del espacio. La interfaz cifra con la contraseña de la sesión (`auth.fileKey`) y ya no ofrece una contraseña aparte para el respaldo. Los archivos antiguos hechos con otra contraseña se siguen abriendo pidiéndola. `saveFile` responde `saved` (escrito), `sent` (descarga normal: el navegador no dice si llegó) o `cancelled`, y lanza si no se pudo escribir. `saveBackup` (`app/data/backupFile.ts`) solo marca «Último respaldo» si no falló; para eliminar un espacio, `sent` no basta: el diálogo enseña el nombre del archivo y pide un segundo toque.

**Periodos.** `PRESET_NAMES` dice «Mes/Trimestre/Año anterior», igual que el selector. Los nombres de las vistas de plantilla también cambiaron, pero los espacios ya creados conservan el nombre guardado.

**Arranque y PWA (shell).**
- El bloque de entrada pesa 207 kB (62 kB gzip), frente a los 940 kB de antes. `react` (218 kB) y `core` (315 kB) van en grupos propios que se precargan en paralelo, y la app (router y features) se pide mientras se abre la base.
- El plugin `bootHints` añade `preload` del wasm y del worker y, detrás, `modulepreload` de los bloques de la app y del Inicio.
- Los libros de ejemplo (`src/core/demo`) van en su propio bloque: se piden al cargar uno. El worker que los arma (6) lleva además su propia copia del núcleo y del pegamento de SQLite, unos 1,6 MB más de precache.
- `main.tsx` registra el service worker siempre: unos segundos después de abrir el libro (para no competir por la red con la primera pantalla) o al momento si no se abre. Y el precache ya no lleva la galería ni la fuente vietnamita (112 entradas).
- Al compilar se añade un meta CSP con `wasm-unsafe-eval` y `connect-src 'self' ipc: http://ipc.localhost` para Tauri.
- **Los lectores no van en el precache.** El de QR y el de PDF, con sus dos hilos y sus dos decodificadores, pesan 3,2 MB (1,1 MB comprimidos) y hay quien no los usa nunca. Se guardan en la caché `cuadra-lectores` la primera vez que se abre la pantalla que los necesita (Nuevo, los dos, si el libro admite facturas; Traer, el de PDF), en un rato libre y sin gastar datos si el aparato pide ahorrarlos (`app/data/readers.ts`). Desde ahí funcionan sin conexión. Quien nunca abrió esa pantalla con conexión lee un aviso que lo dice. En la app nativa van en el ejecutable.

### 3.10 Integridad del libro y control (0.2)

Diseño de [PLAN-0.2.md](PLAN-0.2.md) §3. El esquema está en `002_porvenir_y_control.sql`; el código, en `src/core/integrity/` y en los servicios `integrity`, `closings`, `cash`, `signals` y `attention`.

**La cadena.** Cada acción del historial ocupa una posición en la cadena de su ámbito (el espacio, o `''` para el historial de instalación) y guarda el hash de la anterior (`audit_chain`). La escribe la unidad de trabajo al final de cada `mutate`, en la misma transacción. Un servicio que cambie movimientos sin dejar acción hace fallar la transacción.

| Qué se resume | Contenido | Dónde queda |
|---|---|---|
| Sello de un movimiento | Todas sus columnas menos `search_text` y `updated_at`, más los valores de sus campos. 128 bits de SHA-256 | `audit_seals`, uno por cada acción que lo tocó |
| Eslabón | Ámbito, posición, hash anterior, la acción completa, sus líneas de cambio y los sellos que produjo. SHA-256 entero | `audit_chain` |
| Código de verificación | Espacio, tipo, título, receta con fechas concretas, cifras impresas y el punto de la cadena en que se emitió. 60 bits en base32 de Crockford | `verification_codes` y el papel |
| Huella del libro | Moneda, cuentas, campos y opciones, sellos de todos los movimientos, deudas, fijos, cierres y arqueos. 40 bits | No se guarda: sale en cada verificación |

El sello se calcula con lo que se lee de la base, no con lo que el servicio cree haber escrito. Unos triggers apuntan en `sys_unsealed` cada movimiento tocado y cómo estaba antes del primer cambio (vista `sys_movement_image`). Si ese «antes» no coincide con su último sello, alguien lo cambió por fuera: se queda con el sello viejo y verificar lo señala, así que editarlo después desde la app no lo blanquea. Al empezar cada `mutate` se quitan las marcas y el modo mantenimiento que hubiera dejado alguien por fuera.

Los libros de antes de la 0.2 estrenan la cadena con `integrity.ensureSealed()`, que se llama en cada arranque: encadena el historial que había y sella los movimientos como estén ese día. De lo anterior no responde; `IntegrityReport.since` dice desde cuándo cubre.

**Qué detecta `verify`.** Cada fila de la tabla tiene una prueba que manipula la base de verdad, quitando los triggers (`integrity/verify.test.ts`).

| Problema | Qué pasó por fuera de la app |
|---|---|
| `movement_changed` | Se cambió un movimiento o un valor de sus campos |
| `movement_unsealed`, `movement_missing` | Se metió un movimiento, o se borró uno que tenía sello |
| `seq_gap` | Falta un número de una cuenta |
| `chain_broken`, `chain_gap`, `action_unchained` | Se cambió, se quitó o se añadió una acción del historial |
| `closing_drift` | Un periodo cerrado ya no suma lo que sumaba |
| `count_changed` | Un arqueo ya no dice lo que se anotó, o falta |
| `journal_changed` | Un asiento de ajuste se cambió, se borró o se metió (3.11) |
| `invoice_changed` | Una factura, cotización o nota de crédito emitida se cambió, se borró, se metió o se anuló (3.14) |
| `collection_changed` | Lo cobrado de una factura ya no es lo que dicen sus cobros: se tocó el reparto, o uno anulado volvió a contar (3.14) |
| `attachment_changed`, `attachment_missing` | Se cambió, se ocultó, se metió o se borró una foto o un PDF (3.13) |
| `statement_changed` | Una conciliación terminada ya no dice lo que decía, o falta |
| `code_orphan` | Un código emitido se cambió, se borró o apunta a un punto de la cadena que ya no es ese |

**Qué no detecta.** No hay clave secreta: el libro está en el equipo de quien lo usa, y quien sepa programar puede calcular los mismos hashes.

- Rehacer la cadena entera, cortar el final o borrarla para que se estrene de nuevo. Solo lo delata algo que esté fuera del equipo: un código impreso, la huella apuntada o un respaldo guardado en otro sitio. Si se borró, además, `since` es reciente.
- Volver a un respaldo antiguo completo: es un libro coherente, solo que de antes. Los códigos impresos después salen como `unknown`.
- Lo que se anotó mal o con mentira desde la propia app. Para eso están las señales y el historial.
- El nombre de una cuenta o de una opción no entra en los sellos. Cambia la huella, pero no sale como problema.
- La hora: es la del equipo y no se comprueba.

**La huella** sirve para comparar dos equipos, o un respaldo restaurado, leyéndola en voz alta. No incluye el historial (imprimir un informe deja una acción y no cambia el libro) ni colores, orden, vistas o ajustes. Un espacio importado estrena ids, así que su huella no es la del original. 40 bits notan una diferencia, pero no resisten a quien busque a propósito dos libros con la misma.

```ts
export interface IntegrityService {
  ensureSealed(): Promise<Id[]>;                 // espacios en los que se estrenó la cadena; idempotente
  /** null: historial de instalación. Por lotes, no escribe nada. Cancelar lanza signal.reason. */
  verify(workspaceId: Id | null, opts?: { onProgress?(p: { done: number; total: number }): void;
    signal?: AbortSignal }): Promise<IntegrityReport>;
  issueCode(input): Promise<{ code: string; display: string }>;  // para un informe, mejor reports.issueCode
  verifyCode(text: string): Promise<VerificationResult>;         // admite guiones, minúsculas, O por 0, I y L por 1
}
export interface ClosingsService {
  suggest(workspaceId: Id): Promise<{ throughDate: IsoDate | null; minDate: IsoDate | null; maxDate: IsoDate }>;
  preview(workspaceId: Id, throughDate: IsoDate): Promise<ClosingPreview>;  // saldos, totales y attention.closing
  close(workspaceId: Id, input: { throughDate: IsoDate; note?: string }): Promise<Mutation<PeriodClosing>>;
  reopen(id: Id, reason: string): Promise<Mutation<PeriodClosing>>;
  list(workspaceId: Id): Promise<PeriodClosing[]>;               // también los reabiertos
  current(workspaceId: Id): Promise<PeriodClosing | null>;
}
export interface CashService {
  expected(accountId: Id): Promise<{ accountId: Id; date: IsoDate; expectedMinor: Minor;
    denominations: Denomination[] | null; last: CashCount | null }>;
  count(input: { accountId: Id; countedMinor?: Minor; breakdown?: Array<{ valueMinor: Minor; quantity: number }>;
    note?: string; adjustment?: { description?: string; values?: FieldValues } }): Promise<Mutation<CashCount>>;
  list(workspaceId: Id, opts?: { accountId?: Id; limit?: number }): Promise<CashCount[]>;
  last(accountId: Id): Promise<CashCount | null>;
}
export interface SignalsService {
  list(workspaceId: Id, opts?: { from?: IsoDate; to?: IsoDate; includeReviewed?: boolean }): Promise<Signal[]>;
  review(key: string, note?: string): Promise<Mutation<Signal>>;
  unreview(key: string): Promise<Mutation<void>>;
}
export interface AttentionService {
  list(workspaceId: Id, opts?: { snoozed?: boolean }): Promise<AttentionItem[]>; // lo de ahora, lo más urgente primero; con `snoozed`, también lo pospuesto, con su `snoozedUntil`
  closing(workspaceId: Id, period: { from: IsoDate | null; to: IsoDate }): Promise<AttentionItem[]>;
  /** Hasta 7 días. Devuelve cómo estaba cada clave: pasárselo otra vez deshace. `null` lo devuelve a la lista ya. */
  snooze(workspaceId: Id, keys: readonly string[], until: IsoDate | null): Promise<Mutation<Record<string, IsoDate | null>>>;
  waiting(opts?: { except?: Id }): Promise<Array<{ workspaceId: Id; name: string; count: number }>>; // lo de ahora en los demás espacios
}
// reports.issueCode(workspaceId, doc, título): código de un ReportDocument ya armado, para imprimirlo en él.
```

**Verificar.** `problems` trae como mucho 100, repartidos entre los tipos, y `problemCount` el total. Se puede seguir anotando mientras corre: al final, una transacción corta lee lo que haya cambiado.

**Lo entregado.** `integrity.issued(ws)` lista los papeles que salieron con código, el último primero: título, fechas, cuándo y si llevan balanza. Informes y Libros lo leen para decir qué ya se entregó. No vuelve a calcular nada: para eso está `verifyCode`.

**Códigos.** `match`: el libro da las mismas cifras y su historial de entonces sigue ahí. `changed`: algo cambió. Con `historyIntact` en `false`, el historial de entonces se reescribió. En `true` sigue ahí: el cambio está en el historial o, si se hizo por fuera, lo señala `verify`. `unknown`: no salió de este libro. Pedir dos veces el código del mismo informe, sin nada anotado en medio, da el mismo. Emitir uno deja una acción. El de los libros (`books.issueCode`) guarda además la balanza de su periodo: `booksChanged` dice cuántas cuentas ya no dan lo mismo (también por un asiento o un enlace, que no mueven ningún movimiento); `null`, el código no es de libros.

**Cierres.** Hasta la fecha cerrada no se crea, edita, anula ni restaura nada. El servicio responde `period_closed` con `details.throughDate`, y un trigger lo impide por debajo. Al importar sale como error de cada fila. Guardar sin cambios un movimiento de un periodo cerrado no es un error. El cierre empieza el día siguiente al anterior, guarda saldos, totales y último número de cada cuenta, y emite su código. Solo se reabre el último, y con motivo; si hay contraseña, la interfaz la pide antes con `auth.confirmPassword`, porque el núcleo no sabe quién está delante. `attention` es lo que devuelve `attention.closing`: avisa y no impide cerrar.

**Arqueo.** Lo esperado es el saldo con fecha de hoy o anterior, y se vuelve a calcular al guardar. La diferencia queda anotada siempre. El ajuste es opcional: un movimiento normal, con fecha de hoy, en la misma unidad de trabajo. Las piezas de cada moneda están en `src/core/denominations.ts` (DOP, USD y EUR); con otra moneda, `denominations` es `null` y se pide solo el total.

- `compare(id, contado)` dice la diferencia sin guardar nada. Si sobra y el espacio lleva ventas, trae `day`: la venta del día por diferencia, con las partes que la suman y los movimientos de cada una (`ids`).
- `explain(id, diferencia)` da pistas: un movimiento repetido, uno anotado al revés o uno que vale justo eso; y lo anotado desde el último conteo.
- `count({ mode: 'day_sales' })` anota lo que sobra como entrada en Ventas y guarda lo esperado igual a lo contado: en los libros es una venta, no un sobrante. `otherSales` anota lo vendido que entró en otra cuenta. Si falta dinero, es un conteo normal.
- `count` devuelve `movementIds`. Deshacer es anularlos; el conteo se queda, porque se contó.
- `deposit(id)` propone llevar al banco lo contado menos el fondo que quedó la última vez.

**Señales.** Son consultas sobre lo ya anotado, no se guardan. Los umbrales, cada uno con su porqué, están en `src/core/signals.ts`. Se guarda solo la revisión, por `key`, que lleva los valores que dispararon la señal: si cambian, es otra señal. El texto lo compone la interfaz con `facts`, donde siempre está `on` (el día en que pasó) y, si una señal representa a un lote entero, `batchCount` y `batchMinor` (cuántos y cuánto suman; con eso se compara `signals.minMinor`). En las de un movimiento están además `seq`, `description`, `kind`, `direction` y `amountMinor`. Desde qué monto avisan (`signals.minMinor`) se cambia en «Reglas y protección» y cada cambio queda en el historial.

| Regla | Salta cuando | `facts` propios |
|---|---|---|
| `backdated` | Se anotó 45 días o más después de su fecha | `days` |
| `lowered` | El monto se rebajó al menos un 5 %, pasadas 24 h | `originalMinor`, `days` |
| `late_void` | Se anuló 7 días o más después de anotarlo | `days`, `reason` |
| `changed_after_count` | Se tocó algo que ya entraba en un arqueo, o se añadió con fecha de más de 3 días antes | `change`, `countDate` |
| `unusual_amount` | Está muy por encima de lo habitual en su categoría (mediana y MAD sobre el logaritmo, con 12 movimientos o más) | `category`, `usualMinor`, `times`, `samples` |
| `duplicate` | Misma cuenta, sentido y monto, con descripción parecida y a 3 días o menos | `otherId`, `otherSeq`, `otherDate`, `days` |
| `count_difference` | Un arqueo no cuadró por un 0,5 % o más de lo esperado | `account`, `expectedMinor`, `countedMinor`, `differenceMinor`, `adjusted` |

**Duplicados.** Hay una sola regla (`core/duplicates.ts`; las consultas, en `services/duplicates.ts`) para los cinco sitios que avisan: anotar, Anotar varios, importar, las señales e Inicio. No se avisa dentro de una misma tanda, ni con números de factura distintos, ni con números distintos en la descripción, ni de lo que se anota casi cada día. Una transferencia cuenta una vez y una compra dividida, entera. Revisar la señal quita el aviso en los demás sitios, también al corregir cualquiera de los dos; si después cambian el monto o la fecha, vuelve a salir. Importar distingue además lo idéntico, que se salta por defecto, y lo repetido dentro del archivo. `services/duplicates.test.ts` pasa cada caso por los cinco sitios.

**Lo pendiente.** `services/attention.ts` es el único sitio que decide qué está atrasado, descuadrado o por revisar. Inicio, las insignias y los avisos leen `list`; la hoja de cierre, `closing`. Cada línea trae `kind`, `facts` para componer el texto, `ref` y `destination` para el enlace, `count`, `amountMinor` (lo que falta o lo que está en juego), `date` (la más atrasada) y una `key` que no cambia mientras el asunto sea el mismo. `urgency` dice cuánto apura, y solo `now` cuenta en la insignia.

| `kind` | Sale cuando | Urgencia |
|---|---|---|
| `schedule_due` | Un fijo tiene una fecha hasta hoy sin registrar ni omitir. Un asunto por fecha: la de enero no hereda lo que se pospuso en diciembre | `now` |
| `schedule_held` | Lo mismo, pero algo impide registrarlo; `facts.reason` dice qué | `now` |
| `debt_due`, `invoice_overdue` | Una deuda venció o vence hoy, o una factura emitida pasó su fecha. Lo que se debe sale tres días antes. Lo que ya dice la factura no se repite en la deuda | `now`; antes de su fecha, `soon` |
| `card_due` | El corte de una tarjeta que queda por pagar, una semana antes de su fecha límite | `soon`; `now` desde la fecha límite |
| `forecast_short` | Con lo anotado y lo que viene, el dinero no llega a un día de los próximos 7. No sale donde se anotan ventas casi todos los días (la proyección no las conoce) ni en un libro sin ningún movimiento | `soon` |
| `period_open` | Un mes terminado sigue sin cerrar. Solo a quien lleva un negocio, declara o ya cerró alguna vez | `soon` |
| `account_negative` | Saldo de hoy por debajo de cero, salvo tarjetas | `now` |
| `integrity_failed` | La última verificación (`integrity.last`) encontró problemas | `now` |
| `question_open` | Preguntas sin contestar. En la copia de un cliente solo sale al cerrar: contesta él, no quien la revisa | `now` |
| `filing_due` | Lo que se declara, vence este mes o en 7 días y no se ha marcado como presentado. Solo con perfil fiscal | `soon`; `now` desde el día en que vence |
| `goal_over_balance` | Hay más apartado que saldo | `soon` |
| `statement_open`, `batch_unbalanced` | Una conciliación a medias; un lote que no da su total | `soon` |
| `duplicate` | Posible duplicado de los últimos 30 días. Su `key` es la de la señal: `signals.review(key)` lo quita | `soon` |
| `backup_overdue` | Toca respaldar. Si nunca se ha hecho, con 20 movimientos y una semana de libro | `soon` |
| `book_missing` | En el mes que se cierra no hay ni un movimiento | `closing` |
| `account_unreconciled`, `cash_uncounted` | Una cuenta sin conciliar; una caja sin contar | `closing` |
| `receipt_missing`, `movement_unclassified` | Movimientos sin comprobante; sin categoría | `closing` |
| `signal` | Señales del periodo sin revisar | `closing` |

`app/data/attention.ts` pone en palabras cada línea y dice qué abre (`attentionLines`: con más de cuatro del mismo asunto, una sola que abre su lista filtrada) y cuenta lo que espera en cada destino (`attentionBadges`). Los textos están en `i18n/es/attention.ts`. Un asunto cuyo destino no tiene pantallas en ese espacio no se enseña. La interfaz lee todo con `useAttention`, una sola consulta (`['attention', ws]`).

`closing` devuelve `items` (lo que falta) y `applies` (qué clases le tocan a ese espacio, falte algo o no): con eso `monthClose` tacha los pasos hechos. `closings.preview` trae las dos cosas.

**Qué es cada cosa.** Lo que falta para cerrar se define y se cuenta en un solo sitio, `core/clients/pending.ts`, con el registro para un espacio y con la cartera para todos. Lo que son movimientos se cuenta con el mismo filtro que abre su lista, así que la cifra y la lista no pueden discrepar; `services/pending.property.test.ts` lo comprueba con libros al azar.

| Nombre | Regla |
|---|---|
| Sin categoría | El filtro `incomplete`: entrada o salida sin categoría, si el espacio tiene una que ponerle, que no sea de una deuda ni el ajuste de un arqueo. Se pide a todos, no solo con los libros puestos |
| Sin comprobante | El filtro `receiptMissing`: salida con ITBIS o de una categoría del 606, sin comprobante propio, ni de otra parte de la misma compra, ni del abono que paga, ni número en el campo de referencia. «No tiene» es una respuesta; un comprobante anulado, no. Una retención no pide comprobante |
| Sin conciliar | Cuenta que se movió en el periodo sin conciliación terminada que llegue al mes que se cierra (basta con que caiga en él: una tarjeta corta el 15). Se pide de las que ya se conciliaron alguna vez y, si el libro es de quien declara, de todos los bancos y tarjetas. Una a medias sigue sin conciliar, y sale como `statement_open` |
| Sin contar | Caja propia que se movió en el periodo y no se contó en el mes que se cierra ni después |

Al cerrar varios meses de una vez, conciliar, contar y presentar se miran en el último.

Los fijos salen de la misma agenda que Por venir, así que las dos pantallas dicen siempre lo mismo. En pausa no insisten; los automáticos se registran solos y `list` no los pide, pero `closing` sí los cuenta. Un espacio archivado no pide nada. Un módulo nuevo que tenga algo que avisar añade aquí su `kind`, con su prueba en `attention.test.ts`.

**Dónde se lee.** Las dos vistas salen de las mismas líneas (`useAttentionLines`), por grupos: el libro dañado, lo atrasado, lo de hoy, lo que viene y lo demás.

- La página `/e/:ws/pendientes` (`features/home/routes/Pending.tsx`) las enseña todas, con lo pospuesto y cuánto espera en cada otro espacio (`attention.waiting`). Más de cuatro del mismo tipo se juntan en una línea; lotes descuadrados y posibles duplicados, desde dos. Un grupo con dos o más fijos que se pueden anotar tal cual ofrece «Anotar los N»: una sola acción, con su «Deshacer».
- La tarjeta de Inicio (`cards/Attention.tsx`) enseña las tres primeras, el número de la insignia y el acceso a la página. Sin nada pendiente no está; si se vacía delante de la persona, lo dice. Sale también en un libro sin movimientos.
- La fila (`components/PendingRow.tsx`) abre donde se resuelve. Un fijo de una sola fecha se anota con «Pagado», «Llegó» o «Hecho» sin salir; con monto estimado, pregunta antes cuánto fue. En la página, su menú pospone, y en un fijo omite esa fecha.
- Una verificación fallida se ve además en una banda en todas las pantallas del espacio (`app/shell/IntegrityBanner.tsx`), menos en Inicio si su tarjeta ya la dice.
- Con la tarjeta puesta, «Lo que viene» empieza hoy: lo atrasado es de Pendientes, así que lo pospuesto no vuelve por ahí. Lo de hoy en adelante que la tarjeta ya dice tampoco se repite (`toldIn`).
- Contestar a una fecha (anotar, anotar varias, omitir o dar por hecha con lo ya anotado) vive solo en `app/data/answers.ts`, con su «Deshacer»; Por venir y Pendientes usan lo mismo, y el monto de un fijo sale de `app/data/FixedAmount.tsx`.

**Posponer.** Quita el asunto de la lista, de las insignias y de los avisos hasta su día, como mucho una semana. Vive en los ajustes del espacio (`attention.snoozed`; el del respaldo, en los de la instalación), no en el historial: no cambia el libro. El cierre no lo mira, porque el mes se cierra con lo que hay. Una verificación fallida no se pospone.

**Cualquier día.** `datedItems(facts, día)` es el registro para lo que depende de una fecha: `list` lo pide para hoy y los avisos (3.17) para los 35 próximos. Una regla que cambie cambia en los dos.

**Respaldo.** Restaurar todo trae la cadena tal cual. Importar un espacio le da ids nuevos, así que empieza otra cadena; en la acción `workspace_import` quedan el último hash del original y si cuadraba (`sourceChainHash`, `sourceChainPos`, `sourceChainOk`). Sus cierres llegan sin código (`PeriodClosing.code` es `null`), porque el del papel es del libro original. Al borrar un espacio, el historial de instalación guarda el hash con el que acababa (`chainPos`, `chainHash`).

**Coste.** Medido en Chromium con OPFS, en una máquina ocupada con otras tareas, con 100 000 movimientos y otras tantas acciones: verificar, 4,4 s, sin bloquear la interfaz más de 0,15 s seguidos; estrenar la cadena, 10,3 s, una sola vez; señales, 1,0 s; vista previa de un cierre, 1,1 s. Los lotes recorren las tablas por id; una prueba comprueba que ninguna consulta ordena el libro entero.

### 3.11 Libros (0.2)

Diseño de [PLAN-0.2.md](PLAN-0.2.md) §9.1. Las reglas están en `src/core/books/rules.ts`, el SQL en `src/core/books/facts.ts` y el servicio en `src/core/services/books.ts` (`cuadra.books`). No tiene migración propia: usa `ledger_accounts`, `ledger_links`, `journal_entries` y `journal_lines` de la 004 y la fecha de los enlaces de la 005.

**Nada se guarda dos veces.** La partida doble se calcula cada vez que se pide, a partir de movimientos, deudas, facturas y asientos. Solo se guarda lo que no se puede deducir: el catálogo, a dónde va cada cosa y los asientos de ajuste. Libros no escribe en otros módulos.

**Reglas.** Cada hecho da sus apuntes en `rules.ts`, sin base de datos. Son lineales en los montos: la misma función sirve para un movimiento (diario y mayor) y para la suma de miles iguales (balanza y estados), así que no hay dos versiones que puedan decir cosas distintas.

| Lo que se anotó | Debe | Haber |
|---|---|---|
| Entrada | Cuenta de dinero, y retenciones a favor | Su categoría, por el monto más lo retenido menos el ITBIS; ITBIS por pagar |
| Salida | Su categoría, igual; ITBIS adelantado | Cuenta de dinero, y retenciones por pagar |
| Transferencia | Cuenta de destino | Cuenta de origen |
| Saldo inicial (al revés si es negativo) | Cuenta de dinero | Capital inicial |
| Fiado o compra a crédito, sin mover dinero | Por cobrar; o su categoría | Su categoría; o por pagar |
| Préstamo dado o recibido (cargo con movimiento) | Por cobrar; o la cuenta de dinero | La cuenta de dinero; o por pagar |
| Abono de una deuda | La cuenta de dinero; o por pagar | Por cobrar; o la cuenta de dinero |
| Lo que pasa de la deuda en un abono | Su categoría o, si no tiene, intereses ganados o pagados | |
| Factura emitida | Por cobrar, por el total | La categoría de la factura, neta de descuento; ITBIS por pagar |
| Deuda perdonada, el día en que se cerró | Cuentas incobrables; o por pagar | Por cobrar; u otros ingresos |
| Deuda dada por pagada con saldo | Sin clasificar | Por cobrar; al revés si debía yo |
| Ajuste de un arqueo, aunque lleve categoría | Faltantes y sobrantes, contra la caja | |
| Venta del día, anotada al contar | La cuenta de dinero | Ventas |
| Asiento de ajuste | Lo que diga | Lo que diga |

- La factura entra por el cargo que dejó en la deuda. Ese cargo toma de ella la categoría y los impuestos, y por eso no se cuenta dos veces. Una factura emitida sin cargo no aparece: lo avisa `check`.
- Qué línea de una deuda cuenta, y por cuánto, lo decide `debt-store.ts`. Aquí se usa su mismo SQL.
- Lo que no tiene categoría va a «Entradas sin clasificar» o «Salidas sin clasificar». Nunca se descarta nada para que cuadre.
- Una tarjeta es un pasivo. Las demás cuentas de dinero son activo.
- La cuenta que guarda un san (`heldFor`) va junto a por cobrar y no es efectivo: lo que se pone y la mano salen en el flujo como financiación, nunca como gasto o ingreso.
- Una opción fusionada cuenta por su destino; una desactivada sigue contando.
- Anular, restaurar o reabrir quita o devuelve el hecho, y con él sus apuntes.

**Catálogo.** Hay cuatro de serie: negocio, profesional, organización y personal. Los elige la plantilla del espacio. Las cuentas que usa el motor (`ENGINE_KEYS` en `catalog.ts`) llevan `system_key`, no se archivan y se les puede cambiar nombre y código. El código dice dónde se presenta cada una: `1.1` y `2.1` son lo corriente, `1.2` y `2.2` lo no corriente, `4.2` otros ingresos.

Mientras nadie cambia nada no se guarda ninguna fila: el catálogo se calcula con ids que salen siempre iguales. El primer cambio lo guarda entero, con esos mismos ids.

**Enlaces.** `links()` dice a dónde va cada cuenta de dinero, categoría (por sentido) e impuesto, y si alguien lo eligió (`explicit`), es la propuesta (`proposed`) o no se supo (`none`). La propuesta sale de la clave de la categoría o de las palabras de su nombre. Con meses cerrados, un cambio vale desde el día siguiente al cierre, para no reescribir lo entregado. La excepción es lo que estaba sin clasificar: al elegirle cuenta por primera vez, vale también para atrás.

```ts
export interface BooksService {
  catalog(workspaceId: Id): Promise<Catalog>;                    // `postable`: admite asientos; `locked`: no se archiva
  createAccount(input: { workspaceId: Id; class: LedgerClass; name: string; code?: string }): Promise<Mutation<CatalogAccount>>;
  updateAccount(workspaceId: Id, id: Id, patch: { code?: string; name?: string }): Promise<Mutation<CatalogAccount>>;
  archiveAccount(workspaceId: Id, id: Id): Promise<Mutation<CatalogAccount>>;      // y unarchiveAccount
  suggestCode(workspaceId: Id, near: { class: LedgerClass } | { accountId: Id }): Promise<string>;
  links(workspaceId: Id): Promise<LinkView[]>;
  link(input: { workspaceId: Id; source: LinkSource; sourceId: Id; ledgerAccountId: Id | null }): Promise<Mutation<LinkView>>;

  journal(workspaceId: Id, opts?: BookRange & { limit?; cursor?; sources? }): Promise<JournalBook>;
  ledger(workspaceId: Id, opts: BookRange & { accountIds: Id[]; limit?; cursor? }): Promise<LedgerBook>;   // con saldo corrido
  trialBalance(workspaceId: Id, opts?: BookRange): Promise<TrialBalance>;
  incomeStatement(workspaceId: Id, opts?: BookRange & { compare?: 'previous' | 'last_year' }): Promise<IncomeStatement>;
  balanceSheet(workspaceId: Id, opts?: { from?; asOf?: IsoDate; compareTo?: IsoDate | 'last_year' }): Promise<BalanceSheet>;
  cashFlow(workspaceId: Id, opts?: { from?; to?; compare? }): Promise<CashFlow>;
  fiscalYear(workspaceId: Id, date?: IsoDate): Promise<{ startMonth: number; current: FiscalYear; previous: FiscalYear }>;
  pack(workspaceId: Id, opts?: BookRange & { compare? }): Promise<BooksPack>;       // todo lo anterior, del mismo instante
  check(workspaceId: Id, opts?: { from?; asOf?: IsoDate }): Promise<BooksCheck>;

  adjust(input: AdjustmentInput): Promise<Mutation<Adjustment>>;
  voidAdjustment(id: Id, reason: string): Promise<Mutation<Adjustment>>;
  adjustments(workspaceId: Id, opts?: { from?; to?; includeVoided?; limit? }): Promise<Adjustment[]>;     // y adjustment(id)
  draftFrom(id: Id, as: 'repeat' | 'reverse'): Promise<AdjustmentInput>;                                   // no guarda nada
}
```

**Para pintarlos.** Los tipos están en `src/core/books/types.ts` y los textos, en `src/i18n/es/books.ts`.

- Sin `from`, desde que empieza el año fiscal de `to`; con `null`, desde siempre. Sin `to`, hoy. El año fiscal sale del perfil fiscal (`fiscalYearEnd`). Sin perfil, o si a eso se contestó «no sé», empieza el mes que diga el ajuste del espacio `books.fiscalYearStart` (1 a 12, enero si no se toca).
- Un periodo que incluye hoy se cuenta hasta hoy en el estado de resultados y en el flujo (`cashEnd`); lo fechado después va aparte, «Con lo ya fechado» (`scheduled`). Un periodo entero pasado o por venir se cuenta completo; por eso el balance y la revisión reciben también el `from` del periodo que cierran. Con «Todo», la pantalla pide hasta `9999-12-31` para que lo fechado después salga también, y su paquete pasa `from: null`.
- Cada documento dice su `basis`: `accrual` (cuando nace la obligación) o `cash` (cuando se mueve el dinero). Solo el flujo de efectivo es `cash`.
- Los montos vienen con el signo con el que se leen: un ingreso y un gasto son positivos, y un saldo corrido sigue la naturaleza de su cuenta. Nadie tiene que restar.
- Toda cifra lleva `open`: qué abrir para ver lo que la forma (el mayor con ese filtro, movimientos, deudas, facturas o enlaces). Toda línea del diario y del mayor lleva `source`: el movimiento, la deuda, la factura o el asiento. `LedgerBook.netMinor` es lo que se movió en el rango: en ventas, costos y gastos es la cifra del estado que lo abre, y es la que encabeza el mayor; en las demás cuentas manda `closingMinor`.
- El resultado del ejercicio y el acumulado de años anteriores se calculan al vuelo. No hay asiento de cierre que olvidar.
- Comparar con «el anterior» cuenta los meses como el espacio (`period.monthStart`). `changeShare` es `null` si antes era cero o si la cifra cambió de signo: de ganar a perder no hay porcentaje que diga algo.
- El flujo de efectivo ordena cada sección como se cuenta: ventas, costos y gastos, y después lo que movió cuentas por cobrar, tarjetas e impuestos.

**Asientos de ajuste.** Dos o más líneas cuadradas, con número seguido por espacio. Nunca contra una cuenta de dinero (`ledger_account_locked`) ni en un periodo cerrado (`period_closed`). Se anulan con motivo; no se editan ni se borran. Lo que se repite cada mes, como una depreciación, no tiene tabla: `draftFrom(id, 'repeat')` da el mismo asiento un mes después y `'reverse'`, su contrario el día 1 del mes siguiente. Se revisa y se guarda con `adjust`. El historial guarda una copia entera de cada asiento, y con ella `verify` detecta `journal_changed` (3.10).

**Comprobador.** `check()` devuelve lo que conviene mirar antes de usar los libros, con cuántos, cuánto y qué abrir. `fix`: los estados salen mal mientras siga ahí. `review`: puede ser correcto. `ready` es que no quede ningún `fix`.

| Aviso | Nivel | Qué pasa |
|---|---|---|
| `unclassified_movements`, `unclassified_charges`, `category_unlinked` | fix | Movimientos o fiados sin categoría, o categorías que no van a ninguna cuenta |
| `tax_without_category` | fix | El impuesto está en su sitio, pero la venta o la compra no |
| `debt_settled_with_balance` | fix | Se dio por pagada con dinero pendiente. No cuenta lo que se retuvo al pagar |
| `invoice_without_charge` | fix | Factura emitida que no está en las deudas |
| `class_mismatch` | fix | Una tarjeta en el activo, u otra cuenta de dinero en el pasivo |
| `debt_overpaid`, `card_in_favor`, `contrary_balance` | review | Saldos al revés de lo normal |
| `control_adjusted` | review | Un asiento toca por cobrar o por pagar, y ya no suman lo mismo que las deudas |

**Exportar.** `booksToSheets(await cuadra.books.pack(ws, opts), { t, date })` da las hojas para el XLSX que ya hace `features/reports/exporters.ts`: portada, resultados, balance general, flujo, balanza, diario y mayor, con sus totales. Hay además una función por documento en `src/core/export/books.ts`.

**La pantalla.** `src/features/books`: una página, `libros?libro=<resultados|balance|flujo|balanza|mayor|diario|asientos|cuentas|enlaces|revisar|entregar>&periodo=&comparar=<antes|ano|no>`, y las fichas `mayor/:accountId`, `asientos/:entryId`, `asientos/nuevo?de=&como=<repetir|revertir>` y `libros/cuentas/:accountId`. `open.ts` convierte cada `BookOpen` en un enlace; `model.ts` arma los estados una sola vez para la tabla, la lista del teléfono y el papel. En ancho es una tabla con índice a la izquierda; por debajo de 40 rem, una lista. `Paper.tsx` imprime un documento por hoja con su código.

**El periodo de Análisis.** `app/data/period.ts` (`useAnalysisPeriod`) lo lee de `?periodo=`, con el mes del espacio. Las pestañas de Análisis se lo pasan de una a otra porque el destino declara `carries: ['periodo']`. Impuestos solo tiene que usar el mismo gancho.

**Qué se prueba.** `src/test/books.random.test.ts` hace historias al azar con semilla (movimientos, deudas, facturas, impuestos, divididos, fusiones, arqueos, enlaces, asientos y cierres) y comprueba siempre:

1. El debe es igual al haber en cada asiento y en total, y los asientos uno a uno suman lo mismo que el SQL agregado.
2. El saldo de cada cuenta de dinero es el de `queries.balances`.
3. Por cobrar y por pagar son la suma de `debts`, más los asientos que alguien les puso.
4. Activo = pasivo + patrimonio en cualquier fecha.
5. Lo cerrado sigue diciendo lo que decía, se haga lo que se haga después, salvo los dos casos que se cuentan en los límites.
6. Derivar dos veces da lo mismo, también tras restaurar un respaldo.

**Coste.** Los estados se suman en SQL y a JavaScript solo llegan los grupos, no los movimientos. Los tiempos están en [RENDIMIENTO.md](RENDIMIENTO.md); `queryPlans.test.ts` comprueba que cada pasada empieza por su índice. El paquete para exportar sí trae el diario entero, porque lo escribe.

**Límites.**

- Dos operaciones de otros servicios pueden mover un mes cerrado en los libros, aunque no muevan dinero. `fields.mergeOptions` se niega si hay movimientos cerrados con esa categoría, pero no mira los fiados ni las facturas. `debts.reopen`, y anular el pago que la saldó, se niegan si la deuda se perdonó en un mes cerrado, pero no si se dio por pagada con un resto.
- Mientras el catálogo no se ha guardado, la propuesta depende del nombre de la categoría: renombrarla puede cambiar su cuenta, también en meses cerrados. El primer cambio en los libros lo fija.
- Una vez guardada, la cuenta del catálogo no sigue el nombre de la cuenta de dinero.
- En la balanza y el mayor, las cuentas de resultado arrastran lo de años anteriores si se piden desde siempre. El estado de resultados y el balance sí separan por ejercicio.
- Un san en el que ya se cobró la mano se debe. Sale en el activo con signo negativo, no en el pasivo.
- Al cobrar con retención, lo retenido queda en por cobrar, con su contrapartida en sin clasificar, hasta que se da la deuda por pagada. Es lo que dice `debts`.
- Los libros ordenan lo anotado. No declaran impuestos ni sustituyen a quien los firma.
### 3.12 Conciliación (0.2)

Diseño de [PLAN-0.2.md](PLAN-0.2.md) §9. El esquema está en `004_contabilidad.sql` (`statements`, `statement_lines`, `statement_items`) y la red de lo conciliado, en `005_tejido.sql`. La lectura y el emparejado son puros y están en `src/core/statements/`; el servicio es `cuadra.reconciliation` (`services/reconciliation.ts`). Conciliar no cambia el libro: ni saldos, ni arqueos, ni asientos. Solo dice qué movimientos ya pasó el banco.

**Cuenta archivada.** Archivarla no descarta su conciliación abierta: queda en pausa. Se lee, cualquier escritura responde `account_archived` y sigue donde estaba al recuperar la cuenta. `accounts.archiveCheck(id)` lo dice antes de archivar, junto con los apartados abiertos, que sí lo impiden.

**La cuenta que manda.** Diferencia = saldo final del banco − lo conciliado. Lo conciliado es la suma de los movimientos activos marcados en las conciliaciones terminadas de esa cuenta más los de la abierta. `balance.ts` la reparte en `parts`, que suman siempre la diferencia exacta, y da `hints`: el movimiento que por sí solo la explica (falta marcarlo, sobra su marca o está al revés). La interfaz no calcula nada: pinta `differenceMinor`, `parts`, `hints` y `ready`.

| Parte | Qué es |
|---|---|
| `lines_pending` | Líneas del banco sin resolver |
| `lines_ignored` | Líneas que se dejaron fuera, con su motivo |
| `amounts_differ` | Parejas a las que les cambió el monto después de unirlas |
| `opening_gap` | El banco empieza con un saldo y lo conciliado hasta ahí da otro |
| `file_gap` | El archivo no suma lo que dice: su saldo inicial más sus líneas no da el final |
| `unmarked` | A mano: lo que falta por marcar |

**Leer el archivo.** `readStatement(source, { currency, today, … })` recibe bytes, texto o filas de una hoja y deduce el formato por el contenido, no por el nombre: CSV, Excel, PDF, OFX 1.x y 2.x, QIF, CAMT.053, MT940 o texto pegado. Lo común con el importador de CSV (celdas, fechas, montos y columnas) está en `src/core/tabular/`. Separador, decimales, orden de la fecha, columnas y signo se deducen y salen en `table.layout`; se corrigen pasando otro `layout`. OFX, CAMT, QIF y MT940 no tienen columnas: de ese `layout` solo cuenta `signs`, y se refiere a lo que la vista previa ya enseñó, con la tarjeta al derecho. Un archivo puede traer varias cuentas (`accounts`, `index`).

- El signo sale del monto, de las columnas de débito y crédito, de una columna de tipo, de cómo se mueve el saldo o, si no hay nada más, de las palabras. En ese último caso avisa `signs_guessed`.
- Una línea con el mismo identificador del banco se quita (`repeated_dropped`). Dos iguales sin nada que las distinga se dejan (`repeated_kept`): pueden ser dos compras.
- Una fila que no se entiende no para la lectura: sale en `skipped`, con su texto y su motivo.
- Topes: 12 MB, 20 000 líneas y 40 000 filas. Todo lo que no se puede leer es `statement_file_invalid` con `details.reason` (lista en `limits.ts`), y cada motivo tiene su texto. XML y SGML se leen con un lector propio, sin entidades externas.
- No se leen fotos ni Excel antiguo (`.xls`): el error dice qué hacer.

**PDF.** Para un extracto, pdf.js solo saca los trozos de texto con su sitio en la página (`src/app/data/pdf.ts`, en un worker propio). El núcleo (`statements/pdf.ts`) arma con ellos la tabla: junta los trozos en renglones, corta las columnas por los huecos y por la cabecera, repite el corte en cada página y quita encabezados y pies. Esa tabla entra por el mismo lector que un CSV, así que Traer y Conciliar la reciben sin saber de dónde vino.

- **Cuadre:** se comparan el saldo con que empieza, las líneas y el saldo que imprime cada renglón. La vista previa lo dice en `check`: cuánto falta (`differenceMinor`), dónde se rompe (`page`, `at`), cuántos saltos no dan aunque se compensen entre sí (`broken`) y cuántas líneas quedaron sin un saldo que las compruebe (`unchecked`). El sello solo sale con todo en cero.
- **Saldos y totales con fecha** no entran como movimientos. Un total fechado solo se salta si repite la suma de lo anterior; un «Total» a secas, que puede ser un comercio, pide además dos líneas antes.
- **Monedas:** con la moneda escrita en cada cifra, las de otra van en tabla aparte, como con una columna «Moneda».
- **El año de una fecha corta** sale de la fecha de corte o del periodo; una fecha muy futura de un pie no cuenta. Lo que aun así quede por delante de hoy se señala en la pantalla.
- **Tarjeta:** si el encabezado lo delata (dos señales o más), la tabla sale con `card`, y Traer pide la cuenta de la tarjeta antes de dejar traer.
- **Contraseña:** sale como `password`, o `wrong_password` si no abre. Se pide en la pantalla, se usa para abrir y no se guarda.
- **Escaneado:** un PDF sin texto es `scanned`. No hay lectura de imágenes; se ofrece anotarlo con la foto.
- **Límites:** el texto tiene que venir en el PDF como texto. Las fuentes sin tabla de caracteres, propias de documentos en chino o japonés, no se leen: no se incluyen los mapas de pdf.js.
- Los estados de prueba los fabrica `scripts/gen-estados.ts`, con ocho diseños inventados y dos formas de escribir el texto (por renglones y por columnas).

**Una factura electrónica en PDF.** La que manda el proveedor lleva su QR dibujado dentro, y entra por Nuevo, por Traer o compartida. Con el QR se trata como la foto de una factura: el mismo `parseEcfUrl`, el mismo relleno, la misma pieza y el mismo aviso de repetida. Lo decide `app/record/pdfPaper.ts` en este orden, de lo barato a lo caro:

1. El texto, sin fuentes ni hilo de dibujo. De un papel de más de dos hojas no hace falta ninguno.
2. `mightBeEcf` (`core/fiscal/do/ecf/paper.ts`): una o dos hojas que nombran un e-CF, la dirección de la DGII o su título, o que casi no traen texto (escaneada, o con el texto de lado). Cinco renglones con fecha y monto son un estado de cuenta aunque lleven un QR al pie.
3. Solo entonces se dibujan las hojas y se busca el QR en el dibujo. Un extracto de 60 páginas se queda en el primer paso.

- **Lo que el QR no trae.** `readPaperFacts` saca del texto el nombre del emisor (o del comprador, si la factura es mía), el ITBIS, la propina y la fecha de una factura de consumo. Solo si el texto nombra el comprobante del QR, las partes dan su total y no hay dos cifras ni dos nombres que elegir. Lo dudoso queda vacío y marcado. El nombre no crea ninguna ficha: se empareja con una que ya esté o se ofrece crearla de un toque. El ITBIS entra con los montos del papel mientras el monto y las tasas sean los suyos; si alguien los cambia, se vuelve a calcular.
- **El papel queda adjunto** tal cual, y se ve como una foto: sus dos hojas, o la primera de un papel más largo (`pdfPicture`). La imagen no se guarda; se dibuja al mirarlo.
- **Hilos.** pdf.js abre el archivo en un worker y dibuja en otro (`pdf.renderer.worker.ts`, sobre `OffscreenCanvas`); el QR se lee en el de `zxing-wasm`. Las imágenes de un escáner (CCITT, JBIG2 y JPEG 2000) necesitan `jbig2.wasm` y `openjpeg.wasm`, que salen de la propia app: sin ellos la hoja se dibuja en blanco.
- **En Traer**, una factura no pasa a las columnas: si no hay nada más a medias, abre Nuevo con el archivo; si lo hay, lo dice y ofrece anotarla. La contraseña escrita una vez vale para las dos pantallas y no se guarda.
- **Límites:** dos facturas distintas en un PDF se dicen y no se adivina. Un PDF que ni es factura ni extracto queda adjunto sin aviso. Puesto a un movimiento ya guardado, pone el comprobante como la foto, sin tocar impuestos ni ficha. La firma no se comprueba y no se consulta a la DGII.
- Las facturas de prueba, inventadas, las fabrica `scripts/gen-facturas.ts`: con contraseña, escaneada como un fax, girada, de lado, de dos en un archivo, por partes y con cifras que no cuadran.

Los archivos de `__fixtures__/` son inventados. Siguen la forma de los formatos, no la de un banco concreto: con un archivo real puede hacer falta corregir las columnas.

**Emparejar** (`match.ts`). `matchStatement(líneas, movimientos)` es puro, determinista y no depende del orden de entrada. Cada pareja trae sus `reasons`.

| Señal | Puntos |
|---|---|
| Mismo monto (obligatorio) | 55, o 65 si no es redondo |
| Fecha: el banco tarda | hasta 25 |
| Misma referencia | 25 |
| Texto o persona | hasta 20 |

- `sure`: 75 o más, uno a uno, el banco no tarda más de 10 días y no queda libre otro parecido a menos de 12 puntos. Se marca sola al abrir (`auto`) y se puede quitar.
- `likely`: 58 o más, o una suma (varios movimientos en un depósito, varias líneas de un pago). Se propone y no se marca. Las sumas tienen topes de candidatos y de pasos para no explotar en combinaciones.
- Lo que se parece y no suma igual sale en `near` (al revés, cifras cambiadas, otro monto) para mirarlo antes de anotar otro.

Una compra dividida se compara como un solo monto. Con 2 000 líneas y 5 000 movimientos tarda menos de un segundo (`match.perf.test.ts`, `reconciliation.perf.test.ts`).

**Primero buscar, después crear.** Para una línea sin pareja, `proposal` sigue siempre este orden: un movimiento sin conciliar o la pata de una transferencia; una fecha pendiente de un fijo; el abono de una deuda, solo si aparece su nombre; lo que se hizo la última vez con esa descripción (categoría, contacto o transferencia); y, si no hay nada, un movimiento con el texto del banco. Nada de esto se crea solo. `record` acepta lo propuesto o lo que se le diga, en bloque: crea por la puerta de cada uno (`schedules`, `debts`, movimientos) y lo marca, todo en una acción de historial. Lo que no se puede vuelve en `failed` con su código y lo demás entra. Anotar con fecha de un periodo cerrado da `period_closed`; se puede pasar otra `date`.

```ts
export interface ReconciliationService {
  preview(input: StatementInput): Promise<StatementPreview>;        // no guarda nada
  start(input: StatementInput): Promise<Mutation<StatementView>>;   // archivo, texto, hoja, o a mano: saldo final y fecha
  get(id: Id): Promise<StatementView>;
  current(accountId: Id): Promise<StatementView | null>;            // la abierta de esa cuenta
  match(id: Id, pairs: ReadonlyArray<{ lineIds: Id[]; transactionIds: Id[] }>): Promise<Mutation<StatementSummary>>;
  unmatch(id: Id, lineIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  mark(id: Id, transactionIds: readonly Id[]): Promise<Mutation<StatementSummary>>;    // sin línea del banco
  unmark(id: Id, transactionIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  markBefore(id: Id, throughDate?: IsoDate): Promise<Mutation<StatementSummary>>;      // todo lo viejo, de una vez
  ignore(id: Id, lineIds: readonly Id[], reason: string): Promise<Mutation<StatementSummary>>;
  unignore(id: Id, lineIds: readonly Id[]): Promise<Mutation<StatementSummary>>;
  record(id: Id, items: readonly StatementRecordItem[]): Promise<Mutation<StatementRecordResult>>;
  update(id: Id, patch: { openingMinor?: Minor | null; closingMinor?: Minor; throughDate?: IsoDate }): Promise<Mutation<StatementSummary>>;
  finish(id: Id): Promise<Mutation<{ statement: BankStatement; retiredFieldId: Id | null }>>;
  reopen(id: Id): Promise<Mutation<StatementView>>;
  discard(id: Id): Promise<Mutation<BankStatement>>;
  history(accountId: Id): Promise<StatementHistoryItem[]>;
  status(workspaceId: Id): Promise<AccountReconciliation[]>;        // «conciliada hasta» de cada cuenta
}
```

**Abrir.** Hay una abierta por cuenta como mucho. `start` marca lo seguro y recuerda cómo se leyó el archivo y el número de cuenta (ajuste `reconciliation.accounts`); si el número cambia, `preview` avisa con `otherAccount`. Un archivo que se solapa con lo terminado salta las líneas repetidas y corre el saldo inicial; si están todas, es `already_imported`, salvo que `preview` pida `listReconciled`, que las da en `reconciled` con su puesto: así Traer las deja fuera fila a fila y una cuenta ya conciliada no echa abajo el archivo. Una tarjeta que enseña lo que debes en positivo se lee al derecho (`flipped`). Otra moneda se rechaza, salvo `ignoreCurrency`.

**La primera vez.** El libro ya tiene movimientos de antes del archivo. Se dan por conciliados al abrir si su suma da el saldo inicial del banco: todos, los que tenían la casilla antigua, o los primeros por fecha. Si el libro nació a mitad del estado de cuenta, lo anterior se deja fuera con el motivo «Ya está en el saldo inicial». Si nada cuadra no se marca nada, se explica con `opening_gap` y queda `markBefore`.

**Emparejar a mano.** Una línea con varios movimientos o un movimiento con varias líneas, y los dos lados suman lo mismo; si no, `statement_unbalanced` con `details.reason` (`pair`, `many_to_many`, `repeated`, `line_resolved`, `wrong_side`). La base solo guarda una línea por movimiento, así que en un grupo la pareja va en la primera línea y las demás llevan `ignored_at`; en la vista salen como emparejadas, con `groupLineIds`. Marcar, desmarcar y corregir el saldo del banco no deja historial: la conciliación está a medias y no toca el libro. Abrir, agrupar líneas, ignorar, anotar, terminar, reabrir y descartar sí. Con qué se puede emparejar lo da `candidates(id, lineId, { text, limit })` (`text` con la regla de «Búsqueda de texto», §2.1): todo lo libre de la cuenta, sin mirar la fecha (lo de un día cerrado se anota semanas después), de lo más parecido a lo menos; `missing` se queda en los 2 000 más nuevos porque es la lista de la mesa. Lo que no cabe va resumido en `earlier`, y `markBefore(id, throughDate, beforeSeq)` marca justo eso: si el corte cae a mitad de un día, `beforeSeq` deja fuera lo de ese día que sigue en la lista.

**Pantalla.** `features/reconcile`. `cuentas/:accountId/conciliar` empieza a mano, manda a Traer con la cuenta puesta (`importar?cuenta=`) o sigue la abierta; `conciliaciones/:statementId` es la mesa y, terminada, lo mismo en lectura; `conciliaciones/:statementId/emparejar/:lineId` empareja a mano. Un aviso de cuenta sin conciliar lleva a la primera y uno de conciliación a medias, a la segunda. Mientras se elige, `pairGap(líneas, movimientos)` (`core/statements/pair.ts`) dice cuánto falta y por qué no se puede, con la misma regla que `match`. `takeBack(id, done)` deshace junto lo que devolvió `record`: anula lo creado, reabre fijos y abonos y suelta las parejas. `reopenBlock(historial, id)` dice antes de intentarlo por qué una no se reabre; con ella va `useReopenStatement` (`app/data`), que usan la terminada y la ficha del movimiento. Marcar no espera: la fila cambia al momento y las cifras son las del resumen que trae la respuesta. Se guarda en PDF, Excel o CSV con las mismas filas (`logic/paper.ts`, sobre `app/paper/sheet.ts`).

**Terminar.** Solo con diferencia cero y sin líneas pendientes (`statement_unbalanced`, con `differenceMinor`). Reabrir, solo la última de la cuenta y si no hay otra abierta. Descartar suelta las marcas y deja en el libro lo que se anotó. Se puede conciliar un periodo cerrado, porque conciliar no lo cambia.

**Lo conciliado queda fijo** hasta reabrir. Se rechaza, no se avisa: cambiar el monto dejaría el saldo del banco sin explicar. Lo comprueban la guarda de vínculos (3.8) antes de escribir y un trigger por debajo; el error es `movement_reconciled` con `details.statementId`.

| Qué se hace | En una terminada | En una abierta |
|---|---|---|
| Monto, fecha, entrada o salida, anular, restaurar, pasar a otra cuenta | Rechazado | Se puede. Con otro monto sale `amounts_differ`; anulado, su marca deja de contar y se quita al terminar |
| Descripción, notas, categoría y demás campos | Se puede | Se puede |
| Fusionar opciones de un campo | Se puede | Se puede |
| Transferencia con un lado conciliado | Rechazado para los dos lados | Se puede |
| Anular un lote con algo conciliado | Rechazado entero | Se puede |
| Cambiar un campo en bloque (`bulk`) | Lo salta y lo dice, salvo que se pida incluirlo | Se puede |

Restaurar un respaldo e importar un espacio conservan parejas, grupos y motivos, y lo terminado sigue fijo.

**En el libro.** `Transaction.statement` es `{ id, done, throughDate }` o `null`, y viene en la misma consulta de la lista y del detalle, sin otro viaje. `TxFilter.reconciled` filtra: `false` es «sin conciliar» y solo cuenta lo de una conciliación terminada. `queryPlans.test.ts` vigila los viajes y los planes.

**Verificación.** Terminar guarda en el historial una copia de la fila y un resumen de sus líneas y parejas (`integrity/statement.ts`). `verify` compara las dos cosas y señala `statement_changed` si algo cambió por fuera. Las abiertas no se miran. El resumen no lleva ids, así que vale también en un espacio importado. Quien siembre una terminada en una prueba usa `seedStatement` (`services/statements.testkit.ts`), que deja esa copia.

**La casilla «Conciliado» de antes.** El papel de campo `reconciled` sigue siendo válido, porque hay libros y respaldos que lo usan, pero las plantillas ya no lo crean. En un libro que lo tiene:

1. Convive hasta la primera conciliación terminada, y sus marcas ayudan a encontrar el punto de partida.
2. Al terminar la primera, el campo se desactiva y las vistas que filtraban por él pasan a `TxFilter.reconciled`. Sus valores se quedan y salen en el detalle. Va en la misma acción de historial, y `finish` devuelve `retiredFieldId` para poder contarlo.
3. Si se vuelve a activar, se respeta: no se retira otra vez. Es un campo sí/no corriente y ya no significa nada para la conciliación.

### 3.13 Presupuesto, apartados, fotos y compras divididas (0.2)

Diseño de [PLAN-0.2.md](PLAN-0.2.md) §9. El esquema está en `004_contabilidad.sql`; el código, en los servicios `budgets`, `goals`, `attachments` y `splits`, más `available.ts` y `receipts.ts`, que definen una sola vez lo que usan los demás. Quien pinta no calcula nada: cada respuesta trae ya lo que falta, lo que queda y el estado.

| Pieza | Fachada | Acción del historial | Tablas |
|---|---|---|---|
| Presupuesto | `cuadra.budgets` | `budget` | `budget_lines` |
| Apartados | `cuadra.goals` | `reserve` al meter y sacar; `create`, `edit`, `end`, `resume` | `goals`, `goal_moves` |
| Fotos y PDF | `cuadra.attachments` | `attach`, `detach` | `attachments`, `attachment_blobs` |
| Dividir | `cuadra.transactions.split…` | `create`, `edit`, `void`, `restore`, sobre la compra entera | `transaction_groups` |

```ts
export interface BudgetsService {
  month(workspaceId: Id, month?: string): Promise<BudgetMonth>;                       // el mes entero, ya calculado
  set(workspaceId: Id, input: { optionId: Id; amountMinor: Minor; direction?: Direction; fromMonth?: string }): Promise<Mutation<void>>;
  setMany(workspaceId: Id, input: { fromMonth?: string; once?: boolean; items: BudgetItemInput[] }): Promise<Mutation<void>>;
  propose(workspaceId: Id, opts: { from: 'last_month' | 'last_month_used' | 'median'; month?: string }): Promise<BudgetProposal>;
}
export interface GoalsService {
  list(workspaceId: Id, opts?: { includeClosed?: boolean; accountId?: Id }): Promise<GoalView[]>;
  get(id: Id): Promise<GoalDetail>;                              // con sus líneas
  create(input): Promise<Mutation<GoalView>>;
  update(id: Id, patch): Promise<Mutation<GoalView>>;            // cambiar la cuenta lleva consigo lo apartado
  put(id: Id, input: { amountMinor: Minor; date?: IsoDate; note?: string }): Promise<Mutation<GoalView>>;
  take(id: Id, input): Promise<Mutation<GoalView>>;
  putMany(workspaceId: Id, items: Array<{ goalId: Id; amountMinor: Minor }>): Promise<Mutation<GoalView[]>>;
  propose(workspaceId: Id, input: { accountId: Id; amountMinor: Minor }): Promise<GoalProposal[]>;
  close(id: Id): Promise<Mutation<GoalView>>;
  reopen(id: Id): Promise<Mutation<GoalView>>;
}
export interface AttachmentsService {
  add(transactionId: Id, files: Array<{ name: string; bytes: Uint8Array; width?: number; height?: number }>): Promise<Mutation<Attachment[]>>;
  list(transactionId: Id, opts?: { includeRemoved?: boolean }): Promise<Attachment[]>;  // sin contenido
  read(id: Id): Promise<{ attachment: Attachment; bytes: Uint8Array }>;                 // de uno en uno
  remove(id: Id): Promise<Mutation<Attachment>>;                 // se oculta
  restore(id: Id): Promise<Mutation<Attachment>>;
  counts(transactionIds: Id[]): Promise<Map<Id, number>>;        // para el clip de un listado
  usage(workspaceId?: Id): Promise<AttachmentUsage>;
}
export interface SplitsService {                                 // dentro de cuadra.transactions
  createSplit(draft: TxDraft & { parts: SplitPartInput[] }): Promise<Mutation<SplitReceipt>>;
  split(id: Id, input: { parts: SplitPartInput[]; amountMinor?: Minor }): Promise<Mutation<SplitReceipt>>;
  unsplit(id: Id): Promise<Mutation<Transaction>>;
  splitOf(id: Id): Promise<SplitReceipt | null>;
}
// Puro, para el formulario: shareOut(total, pesos) reparte sin perder un centavo; splitBalance(total, montos) dice lo que falta.
```

**Presupuesto.** Base de efectivo: un fiado cuenta el día que se paga. La cuenta es `queda = tope − usado − comprometido`. Comprometido es lo que ya tiene dueño en lo que resta del mes: los fijos sin registrar (`agendaItems()`, la misma lista de la agenda) y lo anotado con fecha por venir. `due` trae esas partidas, y la cifra sale de sumarlas: la lista «Por salir» no puede decir otra cosa.

- Un tope se guarda con el mes desde el que rige y vale hasta el siguiente cambio. Ponerlo a 0 lo quita desde ese mes, sin tocar los anteriores. Con `once` rige un solo mes: el siguiente vuelve al de antes, salvo que ya tuviera el suyo.
- Una devolución (una entrada en una categoría de gasto) resta de lo usado. Transferencias, saldos iniciales y anulados no cuentan.
- Lo que se movió sin tope sale en `unbudgeted`, de mayor a menor. Sin categoría, las entradas no compensan salidas.
- Una categoría desactivada conserva su tope hasta que se quite. La fusionada suma el suyo al del destino, mes a mes. Se resuelve al leer: fusionar no mueve líneas de `budget_lines`.
- `propose` no guarda nada; su resultado va directo a `setMany`. La mediana mira los últimos 6 meses completos.
- Un tope no entra en la proyección: lo que viene ya está en los fijos.

| `state` | Regla |
|---|---|
| `over` | Lo usado pasa del tope |
| `committed_over` | Con lo comprometido, pasa |
| `at_risk` | A este ritmo, pasa |
| `on_track` | Nada de lo anterior |
| `reached`, `behind` | En una meta de ingreso: se llegó, o a este ritmo no se llega |

El ritmo es una regla de tres: lo gastado suelto hasta hoy, repetido los días que faltan, más lo ya gastado y lo comprometido. Lo que registró un fijo no se repite, porque el alquiler se paga una vez. Antes del día 7 o con menos de 3 compras sueltas no se dice nada (`projectedMinor` es `null`).

**Apartados y disponible.** Un apartado no es un movimiento: no toca el saldo, ni el arqueo, ni la conciliación, ni los informes. `disponible = saldo − apartados abiertos` está definido en `availableOf` (`services/available.ts`) y lo usan las cuentas, el inicio, el panel, la proyección y los avisos al anotar. Para una sentencia mayor está `reservedSql`, y para todas las cuentas a la vez, `reservedByAccount`. En una tarjeta es `null`: su saldo es deuda.

- No se aparta más de lo disponible hoy, ni se saca más de lo que había en esa fecha (`goal_exceeds_balance`). Tampoco con fecha futura.
- Si el saldo baja después de lo apartado, se avisa (`reserved_over_balance`) y no se impide: el gasto ya pasó. La proyección dice qué día se cruzaría (`firstBelowReserved`).
- La cuota al mes parte de cómo empezó el mes. Meter dinero no la mueve: baja lo que falta de este mes (`dueThisMonthMinor`).
- Cerrar devuelve el dinero al disponible y recuerda lo que se juntó; reabrir lo vuelve a apartar.
- Una cuenta con apartados abiertos no se archiva ni pasa a ser tarjeta. El error trae la lista en `goals`.
- En un periodo cerrado no se mete ni se saca.
- **Apartar solo una parte de cada ingreso** no está. Guardar la regla necesita una columna o una tabla. `goals.propose` calcula cuánto tocaría tras una entrada, y `putMany` lo guarda con un toque.

**Dividir.** Una compra que va a varias categorías son varios movimientos de la misma cuenta, fecha, tipo y concepto con el mismo grupo. La suma es siempre la del recibo (prueba de propiedad con secuencias al azar de dividir, repartir, juntar, editar, anular y restaurar).

- El original se conserva con su número y baja de monto. Los demás nacen con los suyos. Todo es una acción.
- Al juntar, la parte que sobra queda anulada con monto 0. Así la suma de **todas** las filas del grupo da el recibo, y una parte juntada se distingue de una compra anulada. Dividir otra vez la reutiliza.
- Fecha, concepto, tipo, anular y restaurar son de la compra entera, se pida desde la parte que se pida. Categoría y notas son de cada una. El monto se cambia con `split`. Para pasarla a otra cuenta hay que juntarla antes (`moveToAccount` responde `split_mismatch`, `part_account`).
- Para deshacer un cambio de reparto se pide `splitOf` antes y se vuelve a pasar a `split`.
- No se divide el abono o cargo de una deuda, el cumplimiento de un fijo ni una transferencia (`split_mismatch` con `reason`), ni lo que está en una conciliación terminada (`movement_reconciled`). Las guardas están en `assertCanSplit`.
- Cada parte guarda sus impuestos: los que siguen la tasa se calculan sobre su monto y los centavos de diferencia van a la última, así que la suma es la del recibo entero. Los escritos a mano se reparten en proporción. Al cambiar el reparto, la parte que no cambia de monto conserva los suyos. El comprobante es uno, de todas las partes (3.14).

Quien lea movimientos para **contar compras** (duplicados, señales, sugerencias de fijos, importar, lotes) usa `receiptHeadSql` y `receiptMinorSql` (`services/receipts.ts`): el recibo entero cuenta una vez, por su total. Quien **suma dinero** no hace nada especial. `TransactionRow.split` trae `{ groupId, part, parts, totalMinor }` en la misma consulta del listado. El CSV añade la columna «Parte» solo si hay alguna.

**Fotos y PDF.** El contenido va aparte de la ficha y se guarda una vez por huella SHA-256, aunque la misma foto esté en varios movimientos. El tipo se saca del contenido, no del nombre.

| Tope | Valor | Error |
|---|---|---|
| Por archivo | 8 MB (también en el esquema) | `attachment_too_large`, `file` |
| Por movimiento o compra dividida | 20 archivos y 32 MB, sin contar lo quitado | `count`, `movement` |
| Dispositivo lleno | Lo que diga SQLite al escribir | `storage` |
| Formato | WebP, JPEG, PNG y PDF | `attachment_type`; con `heic`, `empty` o `damaged` si se sabe por qué |

- Quitar oculta, no borra, y sigue ocupando: `usage` lo da aparte (`removedBytes`). Volver a añadir la misma foto la recupera.
- En una compra dividida la foto es del recibo: queda en la primera parte y se ve desde todas. En una transferencia, desde los dos lados. Al pasar un movimiento a otra cuenta, el nuevo se lleva sus fotos sin guardar el contenido otra vez.
- En un periodo cerrado se puede añadir el recibo que faltaba, porque no cambia ninguna cifra. Quitarlo, no. A un movimiento anulado no se le añade.
- `verify` lee cada archivo, de uno en uno, y lo compara con su huella, y cada ficha con la copia que lleva el historial. Un archivo cambiado, ocultado o metido por fuera sale como `attachment_changed`; uno borrado, como `attachment_missing`.

`prepareAttachment(file)` (`src/app/data/photo.ts`) deja listo en el dispositivo lo que se elige o se fotografía. Una foto se vuelve a dibujar siempre: sale derecha, sin metadatos ni ubicación, con 2000 px de lado mayor, en WebP o, donde no se pueda escribir, en JPEG. Un recibo largo conserva 1000 px de ancho, porque a 2000 de alto no se leería. HEIC entra si el navegador lo lee. Un PDF va tal cual, **con sus metadatos**.

**El QR de una factura.** Puede venir en una foto o en el PDF del proveedor (3.12). Antes de encoger la foto se busca su QR en el original, porque a 2000 px puede no leerse. `readQr` (`src/app/data/qr.ts`) usa `zxing-wasm` en un worker y toma el `.wasm` de la propia app; una prueba vigila que no salga ninguna petición más. `app/record/ecfPhoto.ts` se queda con el código que es de una e-CF y pregunta a `taxes` si ese comprobante ya está en el libro. Dos facturas distintas en una foto se dicen y no se adivina. En Nuevo, `fillInvoice` rellena solo lo que no se había tocado: lo que el QR no trae queda vacío y marcado, y lo que pone la costumbre lo dice. Sin el RNC propio no se sabe de qué lado está el papel: vale el tipo que la persona eligió y, si no eligió, es una compra (`paperFits`). Puesto en el otro sentido no da su número, su contacto ni sus impuestos. Antes de llenar nada se dice si ya está anotada (no entra hasta pedirlo, y su número no se repite; lo anulado no cuenta, `LIVE_LINK`) o si su fecha cae en un mes cerrado (la fecha no se toca). Si se guarda mientras todavía se busca el QR, se le pone al acabar. En una ficha ya guardada, la foto solo pone el comprobante si el monto coincide (en una compra dividida, el total del recibo) y no hay otro número escrito, y se puede deshacer; si no, pregunta. No se consulta a la DGII ni se lee una foto sin QR.

Un BLOB cruza los tres adaptadores como `Uint8Array`. En Tauri viaja en base64 dentro de `{ "$blob": … }`: como lista de números, `serde_json` gastaba 32 bytes por cada byte.

**Respaldo con muchas fotos.** Desde el formato 2 las fotos pasan de una en una (3.7) y la memoria no crece con ellas. Con 500 fotos de 300 KB, exportar pide 310 MB de pico y restaurar 330 MB; antes, exportar pedía 1,9 GB. Las medidas están en [RENDIMIENTO.md](RENDIMIENTO.md).

Donde no hay OPFS, la base entera se vuelca a IndexedDB tras cada cambio: con muchas fotos, anotar se hace lento.

**Coste.** Con 50 000 movimientos y ninguna compra dividida, en Node, listar, resumir, anotar e importar tardan lo mismo que antes de poder dividir, dentro del ruido de la medida. Anotar sigue en 21 viajes y el listado en 3. Verificar un libro con 500 fotos (146 MB) lleva 1,5 s.

### 3.14 Contactos, impuestos, comprobantes y facturas (0.2)

Diseño de [PLAN-0.2.md](PLAN-0.2.md) §9. El esquema está en `004_contabilidad.sql` y `005_tejido.sql`. Las cuentas son funciones puras y las usan igual el servicio y la vista previa del formulario: `tax-math.ts`, `tax-defaults.ts`, `invoice-math.ts` y `contacts.ts`. Quien pinta no calcula nada.

| Pieza | Fachada | Tablas |
|---|---|---|
| Contactos | `cuadra.contacts` | `contacts`, colgada de `field_options` |
| Impuestos | `cuadra.taxes` | `taxes`, `transaction_taxes`, `debt_entry_taxes`, `option_taxes` |
| Comprobantes | `cuadra.vouchers` | `vouchers`, `voucher_links` |
| Facturas, cotizaciones y notas de crédito | `cuadra.invoices` | `invoices`, `invoice_lines`, `invoice_payments` |

**Cada cifra tiene un solo sitio.**

| Cifra | De dónde sale |
|---|---|
| «Te deben» y «Debes» | `debts.totals`. La lista de contactos y la antigüedad dan la misma (prueba de propiedad) |
| Cuándo queda en cero una deuda en cuotas, por cuál va y qué pasa si se pone más | `debts.outlook` (`debt-path.ts`). Sus totales son los de `debts.totals` |
| Lo vencido y lo próximo que vence | `duesOf` (`debt-store.ts`): cada factura con su fecha y lo demás con la de la deuda. La usan `contacts.list`, `debts.list` y `debts.get` |
| Lo cobrado y lo que falta de una factura | `settleLedger` (`invoice-math.ts`): el reparto de los abonos activos de su deuda. No se guarda |
| En qué está una factura | `invoiceState` |
| ITBIS del mes, por fecha | `taxes.position`. El del IT-1 va por mes de informe y sale de `fiscal.month` (3.16), que explica la diferencia |
| Qué impuestos se proponen | `usualTaxes` (`tax-defaults.ts`) |

#### Contactos

Un contacto **es** una opción del campo con papel `contact`: la misma que se elige al anotar. `contacts` le cuelga la ficha, y quien nunca tuvo ficha también sale. Si el espacio no tiene ese campo, nace con el primer contacto, en el mismo paso.

```ts
export interface ContactsService {
  list(ws: Id, filter?: { text?: string; kind?: ContactKind; side?: DebtSide; includeInactive?: boolean }): Promise<ContactList>;
  get(id: Id): Promise<ContactDetail>;                 // deudas, facturas, fijos y últimos movimientos, con el filtro para verlos todos, y a qué libreta irá lo próximo que se fíe (`chargeTo`)
  statement(id: Id, opts?: { side?: DebtSide; from?: IsoDate | null; to?: IsoDate }): Promise<ContactStatement>;
  outlook(ws: Id): Promise<PeopleOutlook>;             // lo pendiente de cada lado por cuándo (vencido, siete días, después, sin fecha) y de quién
  habits(id: Id): Promise<ContactHabits>;              // cada cuánto paga, qué suele llevar y lo comprado, mes a mes
  duplicates(ws: Id): Promise<DuplicatePair[]>;        // para juntarlos: fields.mergeOptions(drop.id, keep.id)
  create(input: ContactPatch & { workspaceId: Id; name: string }, opts?: { acceptTaxId?: boolean }): Promise<Mutation<Contact>>;
  update(id: Id, patch: ContactPatch, opts?: { acceptTaxId?: boolean }): Promise<Mutation<Contact>>;
}
// Puro: statementText(estado, { contact, issuer, footer }, { t, money, date }) da el estado de cuenta para mandarlo por mensaje.
```

- `outlook` y `habits` son `src/core/people.ts`, puro, sobre lo mismo que ya suman `debts` y `duesOf`: los totales de `outlook` son los de `debts.totals`. Una deuda sin contacto sale con su nombre, y la que va a plazos se parte: la próxima cuota va en el tramo de su día y el resto en `quotas` («Cuotas siguientes»). «Sin fecha» es solo lo que no tiene ninguna. Con menos de cuatro pagos no hay ritmo: sería una casualidad. Lo fiado cuenta como compra el día que se fió, no otra vez al pagarse.
- `debts.outlook` es `src/core/debt-path.ts`, puro. La fecha final sale de las fechas del fijo que paga la deuda y de lo que baja cada cuota. El interés de cada una es el de en medio de las tres últimas pagadas, y se deja fijo: como en un préstamo va bajando, la fecha es «a más tardar». Si no hay base, `end` es null y `why` dice por qué: `paused` (el fijo está en pausa), `several` (la pagan varios), `unpaid` (no se ha pagado ninguna y el fijo no dice cuántas son), `short` (las cuotas acordadas no alcanzan), `interest` (la cuota no llega a bajarla) o `far` (más de 600). Si el fijo tiene un número de cuotas y alcanzan, manda lo acordado. `payoffWith(plan, extra, hoy)` contesta «con tanto más, cuándo»; `extraScale` da null donde no se puede contestar sin suponer.
- El RNC y la cédula se reconocen por su largo (9 y 11 dígitos) y se comprueba el último. Si no cuadra, `tax_id_invalid` con `reason: 'digit'`; repetir con `acceptTaxId: true` lo guarda, porque hay documentos reales que no cumplen. El largo no se perdona. La regla de la cédula (Luhn) es la que se usa en la práctica: no se encontró un documento oficial que la publique.
- El estado de cuenta, sin `from`, empieza donde la cuenta estuvo en cero por última vez, que es lo que explica lo que se debe hoy. `from: null` lo da entero.
- Juntar dos fichas y desactivar una son operaciones del campo (`fields.mergeOptions`, `fields.deactivateOption`). Dos documentos distintos no se juntan (`contact_exists`, `reason: 'tax_id'`). Desactivar a alguien con saldo avisa (`contact_has_balance`). Una factura emitida sigue apuntando a quien se le emitió, y al leer se sigue la fusión.
- El límite de crédito avisa (`credit_limit_exceeded`) y no impide.

#### Impuestos

`taxes.enable` crea el juego dominicano. Cada tasa es una fila con su vigencia. `changeRate` crea otra y termina la anterior, y se usa la que valía **en la fecha del movimiento**. La que sustituye a otra ocupa su mismo sitio (`sort_order`): así `taxInForce` encuentra la que toca.

- **Base, bruto y total.** Base es lo que cuesta sin ITBIS. Bruto es base más ITBIS, lo que dice la factura. Total es bruto menos lo retenido, lo que se movió de verdad: el monto del movimiento.
- **Redondeo.** Al centavo, la mitad hacia arriba; el ISR retenido, la mitad hacia abajo (`fiscal/do/rounding.ts` dice por qué). Desde el bruto se redondea la base y el ITBIS es el resto, así que siempre suman el recibo. Con retenciones se busca el bruto que da justo lo que se movió.
- **Lo escrito a mano manda.** Con `TaxInput.amountMinor` el recibo no se discute; con `baseMinor`, solo esa parte lleva el impuesto. Al cambiar el monto, lo que seguía la tasa se recalcula y lo escrito a mano se queda.
- **Dónde van.** En `TxDraft.taxes` para un movimiento. En `DebtPlainInput.taxes` para una compra o venta a crédito, que lo lleva desde ese día. En cada línea para una factura. Las retenciones van en el pago, no en el cargo (`tax_not_applicable`, `reason: 'on_payment'`), y lo retenido también salda la deuda.
- **Un recibo dividido** (3.13): cada parte hace su cuenta y los centavos de diferencia van a la última. La suma es siempre la del recibo entero.

**Lo que se propone** sale de una sola regla (`usualTaxes`) para el formulario, la captura por lotes, los fijos, importar y las facturas:

1. los del último movimiento con esa categoría y ese contacto, si llevaba alguno;
2. los puestos en la categoría (`taxes.setDefaults`);
3. la costumbre: los del último movimiento con esa categoría o, sin categoría, con ese contacto.

La costumbre se aprende de los 20 000 movimientos más recientes. Es una propuesta: nada se guarda si no va en el borrador. Al importar solo se ponen con `taxes: true`; la vista previa los enseña siempre.

**`taxes.position(ws, 'YYYY-MM')`** es la única cifra de ITBIS del mes: cobrado, adelantado, retenido y a pagar, con el documento que forma cada línea. No cuenta nada dos veces:

- lo facturado cuenta en la fecha de la factura, y su cobro no;
- una compra o venta a crédito, en la fecha del cargo, y su pago no (`TaxDocument.alreadyTaxed`), aunque lleve ITBIS para calcular la retención;
- lo demás, en la fecha del movimiento.

`doubts` dice qué compras hay que mirar antes de descontarlas (sin comprobante, repetido, de un tipo que no da crédito, sin RNC). Lo dudoso **sigue sumado** en `advancedMinor`, y `doubtfulMinor` dice cuánto es. La cifra va por la fecha del documento y no arrastra saldos de otros meses. Los envíos piden `documents(ws, { reportMonth })`, por el mes en que se informa cada comprobante.

#### Comprobantes

La persona ve un solo campo, «Comprobante» (papel `reference`). Lo que escribe, si tiene forma de NCF, se normaliza (`b01-7` → `B0100000007`) y queda también en `vouchers` en la misma transacción. La tabla añade lo que el campo no sabe: fecha del papel, mes en que se informa, qué corrige. Un comprobante puede respaldar varias cosas (`vouchers.link`): mitad efectivo y mitad tarjeta, o las partes de un recibo dividido. Lo unido anula su copia propia sin soltar sus enlaces, y `unlink` se la devuelve. «Por arreglar» ofrece unir un comprobante repetido del mismo suplidor, y la ficha del movimiento, separarlo (`vouchers.companions`).

`number: null` significa «no tiene», y es una respuesta: deja de pedirse al cerrar el mes. `core/fiscal/voucher.ts` sabe el tipo de cada número y si da crédito; lo que las guías no afirman queda en `depends`. `source` dice de dónde salió: escrito, de un QR, de un XML o de una factura. **Cuadra no emite comprobantes fiscales ni los consulta.**

#### Facturas

```ts
export interface InvoicesService {
  list(ws: Id, filter?: InvoiceFilter): Promise<InvoicePage>;
  get(id: Id): Promise<InvoiceDetail>;
  document(id: Id): Promise<InvoiceDocument>;          // el papel, sin forma: vista, PDF e impresión
  defaults(ws: Id, input?): Promise<InvoiceDefaults>;  // número, fechas, categoría, ITBIS y lo que ya debe
  suggestLines(ws: Id, input: { text?: string; contactId?: Id | null; limit?: number }): Promise<LineSuggestion[]>;
  aging(ws: Id, opts?: { side?: DebtSide }): Promise<Aging>;
  outlook(ws: Id, opts?: { contactId?: Id }): Promise<InvoiceOutlook>;           // cuánto espera cada una, y cuánto suelen tardar en pagar
  create(input: CreateInvoiceInput): Promise<Mutation<InvoiceDetail>>;
  update(id: Id, patch: InvoiceContent): Promise<Mutation<InvoiceDetail>>;       // solo en borrador; las líneas, completas
  discard(id: Id): Promise<Mutation<void>>;
  restoreDraft(id: Id, content: InvoiceContent): Promise<Mutation<InvoiceDetail>>; // el tirado vuelve, el mismo
  issue(id: Id, opts?: { patch?: InvoiceContent; paid?: InvoicePaymentInput; voucher?: string | null }): Promise<Mutation<InvoiceDetail>>;
  collect(id: Id, input: InvoicePaymentInput): Promise<Mutation<InvoiceDetail>>;
  applyPayment(entryId: Id, invoices: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }>): Promise<Mutation<void>>;
  void(id: Id, input: { reason: string; code?: number | null }): Promise<Mutation<InvoiceDetail>>;
  correct(id: Id, input: { reason: string; code?: number | null }): Promise<Mutation<InvoiceDetail>>;  // anula y abre un borrador igual
  fromQuote(quoteId: Id): Promise<Mutation<InvoiceDetail>>;
  duplicate(id: Id, opts?: { kind?: 'quote' | 'invoice' }): Promise<Mutation<InvoiceDetail>>;
  creditNote(invoiceId: Id, input?): Promise<Mutation<InvoiceDetail>>;           // un borrador que devuelve todo o parte
}
```

**Redondeo.** El importe de una línea es cantidad × precio, al centavo más cercano. El ITBIS se redondea por línea, sobre el importe menos su descuento, y el de la factura es la suma: lo que se ve siempre suma el total. Con precios que ya traen el ITBIS, el total de la línea es exactamente cantidad × precio.

**Emitir** es una acción y hace todo esto:

- le da el número siguiente de su tipo, sin huecos. El primero sale de `invoices.start`, para quien viene de un talonario;
- la fija. No se edita: se anula, o se corrige con `correct`;
- suma un cargo a la deuda abierta de ese contacto. Hay **una por contacto**, con todas sus facturas y fiados dentro. Si ya hay varias, se elige la que lleve facturas, después la que no tenga un fijo y después la más vieja; si no hay ninguna, se abre;
- con `paid`, la cobra en el mismo paso;
- toma su comprobante del rango autorizado, si hay alguno (3.16). `voucher` elige el tipo (`'B14'`) y `null` la emite sin él;
- con comprobante pegado, lo guarda en `vouchers`. Un B01 o E31 a alguien sin RNC avisa (`contact_needs_tax_id`).

**Cobrar** es abonar esa deuda, desde la factura (`collect`) o desde la persona (`debts.addPayment`), y da lo mismo. Un abono va primero a las facturas que se digan, hasta donde alcance. Lo que sobre cubre lo más viejo, sea factura o fiado, y el resto queda a favor. `invoice_payments` guarda ese reparto al cobrar, para que un fiado anotado después con fecha anterior no cambie qué factura quedó cobrada; `applyPayment` lo corrige. Anular el movimiento del cobro devuelve la factura sola a «por cobrar» y avisa (`invoice_unpaid`).

**Nota de crédito.** Es un abono sin dinero. Usa la tasa del día de la factura y no pasa de su total menos las otras notas. Si la factura ya estaba pagada, queda a favor del cliente y su deuda se reabre.

**Anular** pide motivo y deshace el cargo. Con cobros asignados o notas de crédito no se puede: `invoice_has_payments` trae `entryIds`, `transactionIds` y `creditNoteIds` para llevar a la persona hasta ellos. Su número no se vuelve a usar.

| `state` | Cuándo |
|---|---|
| `draft`, `voided` | Borrador, anulada |
| `overdue` | Venció y le falta algo. Gana a `partial`: es lo urgente |
| `partial`, `open`, `paid` | Cobrada en parte, por cobrar, cobrada |
| `uncollectible` | Su deuda se cerró perdonándola con algo pendiente |
| `open`, `accepted`, `expired` | Una cotización: enviada, ya es factura, pasó su fecha |

**La factura que me dan a mí** no es una factura de la app: es un gasto con su comprobante y sus impuestos, o un cargo en lo que debo (`debts.chargeContact` con `side: 'owe'`, `taxes`, `voucher` y `categoryOptionId`).

**Verificación.** `issue` guarda la copia íntegra en el historial (`invoice-copy.ts`), y `verify` compara cada documento emitido con ella (`invoice_changed`, 3.10). Lo cobrado no se guarda aparte: sale de los cobros y de `invoice_payments`, y `verify` compara cada cobro, con su reparto, con lo que el historial dejó de él (`collection_changed`). Al pasar un cobro a otro movimiento, el alta no repite el reparto: es el de la línea que anula.

#### Para las pantallas de Personas y facturas

- **Al abrir una factura nueva**, `defaults` trae el número que tendrá, las fechas, la categoría, el ITBIS y lo que ya debe esa persona. Volver a pedirlo al cambiar de contacto.
- **Totales en vivo**, sin ir a la base: `computeLine(línea, tasa)` e `invoiceTotals(líneas)`. Para un movimiento, `computeTaxes`. Dan lo mismo que al guardar. Lanzan `DomainError` si algo no cuadra.
- **Cobrar con retención:** pasar `withhold` con los impuestos y nada más; la base sale de la factura. `amountMinor` es lo que entró de verdad, sin lo retenido. Si la certificación dice otra cosa, `taxes` con los montos.
- **Cobrar desde la persona:** `debts.addPayment(debtId, …)`, y el reparto lo hace el núcleo. **Fiar:** `debts.chargeContact`, que busca o abre la deuda.
- **Corregir a qué factura fue un cobro:** el `entryId` está en `InvoiceDetail.payments`. `explicit: false` quiere decir que nadie lo eligió y cubrió lo más viejo.
- **La cabecera de Facturas** sale de `outlook` (`core/invoice-outlook.ts`): lo vencido y lo que va a tiempo, cada factura que espera con los días desde que se dio, y las cobradas desde hace doce meses. `typicalDays` es la mediana de lo que tardaron, y calla con menos de dos cobradas. Una factura cuenta como cobrada el día del último abono (`paidDate`).
- **Descartar** es para borradores y no pide motivo; **anular**, para lo emitido. En el historial son acciones distintas (`discard` y `void`): `verify` da por anulado cualquier documento con un `void`. «Deshacer» usa `restoreDraft`, que rellena la misma fila y conserva su cotización o su factura.
- **Una cotización, una factura:** con una en pie (borrador o emitida), `fromQuote` devuelve ese borrador o rechaza (`invoice_issued`, motivo `quote_billed`); tampoco deja recuperar un borrador tirado ni emitir una segunda. Anulada o descartada, se puede facturar otra vez.
- **El papel:** si `InvoiceDocument.fiscal` es `null`, no puede llamarse comprobante fiscal. El emisor sale del perfil fiscal y de `invoices.issuer` (`settings.setWs`); el logotipo, del espacio.
- **Hechos tras guardar** (`ChangeEvent.facts`): `invoice_paid`, una por factura que ese cobro dejó sin pendiente, también al emitir de contado; `debt_cleared`, si una deuda llegó a cero (con `rest` si a esa persona aún le falta otra del mismo lado: se nombra la deuda y no se dice que está al día). Pueden venir los dos. Solo sale al anotar o enlazar un cobro: restaurarlo o corregir su monto no lo repite. Quien guardó los tiene en `Mutation.facts`, y `useCuadraMutation` dice con ellos una sola cosa en lugar del aviso normal, con el mismo «Deshacer».
- **«Este año» de una persona** (`contacts.get`) cuenta hasta hoy: lo fechado después no suma, como en Inicio y Análisis.
- **Juntar dos personas se deshace** con `contacts.unmerge(id)`: devuelve a cada una lo suyo leyendo el historial de la fusión.
- **Pantallas:** `personas`, `personas/:id`, `personas/:id/estado`, `personas/fiar`, `personas/cobrar` (`?persona`, `?deuda`, `?factura`, `?lado=owe`), `deudas`, `deudas/:id`, `deudas/:id/plazos`, `facturas`, `facturas/nueva` (`?tipo=cotizacion`, `?persona`), `facturas/:id` (hoja, al lado en ancho), `facturas/:id/papel`, `facturas/:id/editar`, `facturas/:id/anular` y `ajustes/documentos`. La vista, la impresión y el PDF salen de la misma maquetación (`features/people/paper`, `app/paper`).
- **Errores que llevan a otro sitio:** `invoice_has_payments` (lo que hay que anular antes), `contact_exists` (`contactId`), `fiscal_number_used` (`transactionId` o `invoiceId`), `debt_settled` (`debtId`). `invoice_empty` dice en `reason` qué falta: `contact`, `lines`, `total` o `content`.
- **De qué tablas depende cada lectura**, para `queryDefs.ts`: lo cobrado depende de `transactions`, `debts`, `debt_entries` e `invoice_payments`, no solo de `invoices`. Anular un movimiento cambia el estado de una factura. El nombre de una persona está en `field_options`.

#### Lo que no hace

- Emitir comprobantes fiscales electrónicos, ni hablar con la DGII.
- Facturar en una moneda distinta a la del espacio.
- Borrar un borrador de la base: el esquema no lo permite. `discard` lo vacía y deja de salir en todas partes.
- Poner código de verificación en una factura impresa. Pide ampliar los tipos de `verification_codes`.
- Avisar, al anotar un movimiento, de que su comprobante ya está en una compra a crédito. Eso sale en `position`.

**Coste.** Viajes a la base, contando BEGIN y COMMIT, con tope en `queryPlans.test.ts`: listar facturas o contactos, 4; antigüedad, 3; una factura, 7; emitir, 28; cobrar, 34; la ficha de una persona, 14; su estado de cuenta, 8. No crecen con el número de facturas ni de contactos.

---

### 3.15 El contador y su cliente (0.2)

El libro bueno es siempre el del cliente. El contador trabaja sobre una copia y devuelve propuestas; dos libros nunca se funden.

| Servicio | Qué hace |
|---|---|
| `bulk` | `reclassify` cambia un campo en muchos movimientos, por ids o por filtro, en una sola acción de historial. `dryRun` dice cuántos, cuánto suman y cuáles no se pueden y por qué. `revert` devuelve solo lo que nadie tocó después. `similar` encuentra los parecidos al que se acaba de corregir |
| `reviews` (contador) | `openBook` abre un respaldo de espacio **con sus ids**, su cadena, sus sellos y sus códigos, y lo marca como copia (`review.copy`, un ajuste del espacio que no viaja en los respaldos). Un libro más nuevo sustituye a la copia, con copia automática antes, y vuelve a poner encima lo que no se había devuelto. `draft` enseña lo cambiado y `export` arma el archivo |
| `reviews` (cliente) | `read` compara el archivo con el libro de hoy sin escribir nada; `apply` aplica lo decidido en una acción `review_apply` |
| `questions` | Preguntas sobre movimientos. Contestar eligiendo categoría clasifica y contesta en una acción. `retract` es el «Deshacer» de la última respuesta: repone la anterior y devuelve a los movimientos lo que se clasificó, salvo lo que ya se haya cambiado después. No entran en la huella ni impiden cerrar |
| `monthClose` | Agrupa en pasos lo que dice `attention.closing` (§3.10): cuántos faltan y cuánto suman. Avisa; cerrar es `closings.close` |
| `clients` | La cartera: los libros de clientes por urgencia. Cuenta con `core/clients/pending.ts`, igual que el registro. Las cajas sin contar se dicen, pero no retrasan el paso: para presentar no hacen falta |

**El archivo de revisión** (`core/review/`, formato `cuadra-review`) lleva el espacio, el último eslabón que recibió el contador y una lista de propuestas: clasificar, poner o quitar impuestos, cambiar concepto o notas, anular, añadir un movimiento, asiento de ajuste, y el nombre de una opción con la ficha del contacto. Cada una señala su movimiento por id y dice qué sello tenía; las opciones no tienen sello y dicen qué ponía antes (`was`). Monto, fecha y cuenta no se proponen: para eso están la pregunta, o anular y volver a anotar. Lo que no viaja sale en `left` con su cuenta. Una compra del cliente que el contador divide, reparte de nuevo o junta no viaja en ninguna de sus partes (los montos no se proponen, y una parte sola descuadraría el dinero): sale en `left` como `split`. La que nació dividida en la copia va entera, como altas.

La versión es 1 mientras no lleve impuestos ni fichas y 2 si los lleva: una app anterior los perdería sin decirlo, y así avisa de que el archivo es más nuevo. Las de versión 1 se siguen abriendo. Un impuesto se reconoce por su id o por su clave y tasa; el que el cliente no tiene se bloquea y se dice por su nombre.

| Al leerlo | Estado |
|---|---|
| El último sello del movimiento es el que vio el contador | `ready` |
| El libro ya dice lo mismo | `already` |
| El cliente tocó el movimiento después | `conflict`: se enseñan los dos valores y solo entra si se elige (`take`) |
| Mes cerrado, conciliado, cuenta archivada… | `blocked`, con el código de error |
| El eslabón de partida no está en la cadena | `review_other_book`; no se aplica nada |
| El mismo archivo otra vez | `review_applied`, con la fecha (índice único `audit_review_once`) |

Llega por mensajería, así que `parse.ts` lo trata como entrada hostil: tipos, tamaños, ids, repetidos y caracteres que engañan, y el objeto se arma de nuevo solo con lo conocido. Que un valor sea válido en este libro lo deciden las mismas comprobaciones que al anotar a mano, y anular pasa por la guarda de vínculos. Un asiento de ajuste toma el número que sigue en el libro del cliente; `integrity/verify.ts` lo compara con la línea `journal` de la acción que lo trajo.

---

### 3.16 Impuestos: el mes fiscal (0.2)

`cuadra.fiscal` une las reglas puras de `core/fiscal/do` ([FISCAL.md](FISCAL.md)) con el libro. No calcula ningún impuesto: lee, junta y explica. Cuadra no presenta nada: prepara los archivos y las hojas, y la persona los sube a la Oficina Virtual.

| Archivo de `services/` | Qué hace |
|---|---|
| `fiscal.ts` | El servicio: perfil, mes, archivos, presentado, e-CF y numeración |
| `fiscal-profile.ts` | Única lectura y escritura de `fiscal_profiles` |
| `fiscal-rows.ts` | Del libro a una fila por comprobante, por mes de informe |
| `fiscal-month.ts` | Plazos, ITBIS, saldo arrastrado, retenciones, problemas y huella. `fiscalMonth(tx, …)` sirve dentro de otra transacción |
| `fiscal-ecf.ts` | Del enlace o el XML a un gasto con su comprobante |
| `fiscal-sequences.ts` | Rangos autorizados y el número que toca |

**Dos cifras de ITBIS, y las dos son ciertas.** La de `taxes.position` y los libros va por la fecha de cada cosa. La del IT-1 va por el mes en que se informa su comprobante y solo con lo que admite la DGII. `month().vat` trae las dos y `bridge`, los pasos de una a otra con lo que forma cada uno: `byDateMinor + Σ bridge = bySheetMinor`, siempre. Un mes sin nada raro solo tiene `rounding`, los centavos de calcular sobre el total. Lo que retuvo la tarjeta se anota aparte y sale como `card_withheld`. `other` no debería salir nunca: es la alarma.

**Perfil.** Tiene vigencia: cambiar de régimen en julio no reescribe junio, y lo cerrado lo protege la base. Cada mes usa el que valía al terminar: `versionOf(history, mes)`, y `Filer.profileAt(mes)` en plazos, avisos, cierre y cartera, que no tienen ningún «perfil de ahora» que usar por error. Al perfil se le suma lo que dice el libro de ese mes y no se le pregunta a nadie: `abroadMonths` (se pagó fuera) y `withheldMonths` (se retuvo ISR: el IR-17 toca sea quien sea, ver FISCAL.md). Quien arme un `profileAt` nuevo pone los dos. `since` y `openingCreditMinor` son del principio y no de una versión: se escriben en todas, y si ese mes está cerrado, `period_closed` con `details.reason: 'fiscal_start'` y el `month` que hay que reabrir. En `saveProfile`, `null` borra cualquier respuesta. «No sé» (`'unknown'`) se guarda: se supone lo que más obligaciones enseña y todo lo que dependa de ello sale con `confirmed: false`. Al guardarlo por primera vez desde Impuestos se crean las tasas que falten (`taxes.enable`): sin ellas no hay ITBIS que marcar al anotar.

**Saldo a favor.** Sale del último IT-1 marcado como presentado, del que se puso en el perfil o, si no hay ninguno, del primer mes que tiene algo que declarar, y desde ahí mes a mes con la misma hoja y el perfil de cada mes. Uno sin IT-1 lo deja en cero, sin confirmar. `carried.confirmed` es falso si hubo que calcularlo. A más de 24 meses del último dato no se adivina: `from: 'unknown'`, con cero, y hay que preguntarlo.

**Presentar** (`file`) guarda las cifras y la huella de lo que se presentó. Si el libro cambia después, la obligación pasa a `changed`. Volver a presentar es otra fila, y manda la última. Lo que se marcó sale siempre en su mes, aunque hoy ya no toque (un 609 cuyo pago se anuló). La huella del IT-1 no incluye el saldo anterior: corregir enero obliga a rehacer enero, no todo el año. Si el saldo con el que se llegó a un mes presentado ya no es el que era (se guarda con sus cifras), sigue «Presentado» y `changes` lo cuenta. No lleva ids, así que un libro importado sigue presentado.

**Problemas.** Cada uno trae `fix`, la acción que lo arregla, y `ref`, lo que hay que abrir. «Falta comprobante» usa el mismo filtro que el cierre y que la lista de Movimientos. Los descuadres de la hoja del IT-1 salen también aquí (`it1_check`, con `review_sheet`). `closedThrough` dice hasta dónde está cerrado, para no ofrecer lo que la base va a rechazar.

**Lo que no está en el libro.** La casilla de un ITBIS retenido entero, los datos de un pago al exterior (`extra.foreign`) y el ITBIS tal como viene impreso se guardan con el comprobante. Lo que retuvo la tarjeta se guarda por mes (`setCardWithheld`). En las pantallas, `impuestos/comprobante/:id` edita los datos de un comprobante y `impuestos/tarjeta`, la retención de la tarjeta.

**Antes de poner tipos.** `newReceipts` cuenta los movimientos que pasarían a pedir comprobante, con el mismo filtro que después los marca.

**e-CF.** `readEcf` no guarda nada. La firma no se comprueba nunca (`signature: 'not_checked'`). Del enlace solo salen el total y un ITBIS calculado, que queda en `extra.estimated` hasta que se confirme o llegue el XML: entonces `saveEcf` completa el mismo comprobante. Anotar y poner el papel son dos acciones del historial. `extra.issuerTaxId` guarda quién lo emitió: así se reconoce la repetida aunque la ficha elegida lleve otro RNC.

**Numeración.** Un rango por tipo (`addSequence`). La factura toma B01 si el cliente tiene RNC y B02 si no; la nota de crédito, B04, solo si la factura llevaba comprobante de papel. Escribir un número a mano también mueve el rango. Sin rangos se factura como siempre. Si los hay y ninguno sirve, `fiscal_sequence_unavailable`. Los números perdidos se anulan con `voidUnused` y van al 608; los que ya están en una factura se saltan y se devuelven, con la factura de cada uno.

**Un comprobante, varios movimientos.** `loadTaxDocuments` reparte el ITBIS al costo entre todo lo que respalda (`TaxDocument.toCost`), también lo que cae fuera de lo pedido, con el mismo orden que los libros. Unir suma los importes propios del que se anula y separar los resta, sin bajar de cero; queda en el historial. La copia anulada conserva sus enlaces y sus importes: con eso se sabe qué puso cada cosa.

**Lo anulado de un papel unido.** El papel enseña solo lo de lo que sigue vivo, la misma cuenta que separar. Al anular algo de él (movimiento, cargo o factura), lo suyo se aparta en `details.aside` dentro de la misma acción de historial, y al restaurarlo o deshacerlo vuelve igual. Los movimientos pasan todos por la guarda de vínculos (`movement-guard.ts`); los cargos y las facturas, por `releaseVouchers`. Con el mes del papel cerrado, lo que lo respalda no cambia de monto, de impuestos ni de sentido, y no se anula ni se restaura, aunque sea de un mes abierto y el papel no esté unido (`period_closed` con `details.reason: 'paper'` y `month`): lo declarado cambiaría. La ficha del movimiento lo dice (`Lock.paperMonth`) y la hoja del comprobante sale bloqueada (`paperLock`). La categoría y la fecha, dentro de lo abierto, se siguen cambiando. Separar, unir y cambiarle el número a una mitad parten del papel entero (`wholeVouchers`) y lo vuelven a repartir (`settleVouchers`). Volver a ponerle el número de antes a la mitad a mano no la une sola: quedan dos con el mismo número y «Por arreglar» ofrece juntarlas. Deshacer un grupo sí la une: la separación queda en la entrada que cambió el número, con sus enlaces y sus importes (§3.18).

**Anular un comprobante** con su motivo (solo se llega por un «Deshacer») se niega con `period_closed` si su mes (`paperDate`) está cerrado: dejaría de estar en el 606 y en el IT-1 ya declarados. La base lo admitiría (`closed_voucher_update`); quien lo impide es `vouchers.void`. El papel que llega tarde a un cargo de un mes cerrado se informa en el mes en que se anota, así que ese se sigue deshaciendo. Las facturas propias tienen su camino (`invoices.void`) y lo sin usar, el 608 (`voidUnused`).

**Lo que tiene que cuadrar siempre.** `fiscal-invariants.test.ts` arma libros al azar y comprueba, mes a mes, que lo retenido, el ISR, el costo, el saldo a favor y lo pendiente son la misma cifra en todas partes, y que lo cerrado no se mueve. Cada libro empieza con los casos que ya han fallado, para no depender de que el azar los traiga. Quien añada una cifra que ya sale en otro sitio la suma ahí, y un caso que falle, al principio. En la batería van unos pocos libros; para muchos:

```sh
SEMILLAS=20 DESDE=1000 pnpm exec vitest run --project unit fiscal-invariants
```

**Límites.**

- Las categorías nacen sin tipo de gasto. Hasta que se elijan con `setCategory`, el 606 no sale y dice por qué.
- Con todo el ITBIS retenido a alguien con RNC no se sabe la casilla (vigilancia, RST u ONG): se pregunta en `extra.withholdingBox` y vale para los siguientes comprobantes de ese contacto.
- Los datos del comprobante solo se editan desde un movimiento, no desde una factura ni desde un apunte de deuda.
- La nota de crédito de un proveedor anotada como abono sin dinero no lleva ITBIS. Hay que anotarla como movimiento.
- El ITBIS de una factura de consumo sigue adelantado hasta que se lleva al costo: es el problema `no_credit`.

**Coste.** El mes cuesta los mismos viajes tenga las compras que tenga (tope 16 en `queryPlans.test.ts`). En un libro de 100 000 movimientos, el tope es de 300 ms de procesador en calma (`fiscal.perf.test.ts`). Cada mes sin presentar que haya que arrastrar se lee entero.

---

### 3.17 Avisos (0.2)

`services/notices.ts` responde de qué avisar en los próximos 35 días, en todos los espacios que avisan. No hay otra lista: recorre los días y pregunta al registro (3.10) qué pediría cada uno; `core/notices/rings.ts` solo dice en cuáles suena. Es de lectura.

| Asunto | Suena |
|---|---|
| Un fijo por confirmar | Su día, y tres después si sigue ahí |
| Lo que se debe | Tres días antes y su día |
| El corte de una tarjeta | Tres días antes de la fecha límite y ese día |
| Lo que deben | Su día y una semana después |
| Factura vencida | Al día siguiente y a los 15 |
| El dinero no alcanza | Tres días antes |
| Lo que se declara | Cinco días antes y el día laborable anterior, contando desde la fecha de la regla |
| Un mes sin cerrar | El día 5 |
| Respaldo | El día que toca |

Lo pospuesto suena el día que vuelve. Lo demás se ve en Pendientes y no suena. Un `Ring` lleva nombres, números y periodos, nunca un monto: la lista de lo que puede llevar está en `FACTS`.

### 3.18 Ensayar, firmar y deshacer un grupo (0.2)

Lo que usa un asistente para proponer algo, enseñarlo y guardarlo solo si la persona acepta. Aquí no hay herramientas ni pantallas de asistente: solo el núcleo.

```ts
cuadra.compose(actor, async (c) => { … }, { workspaceId, mode: 'rehearse' })            // { status: 'rehearsed', print, entries, balances, warnings }
cuadra.compose(actor, async (c) => { … }, { workspaceId, mode: 'commit', expect: print }) // 'committed' | 'changed' | 'already'
cuadra.undo.group(actor, workspaceId, group)                                              // 'undone' | 'already'
```

- **Ensayar es hacerlo.** `fn` corre con los servicios de siempre dentro de una sola transacción, y al final `ROLLBACK TO`. Las transacciones de los servicios pasan a ser `SAVEPOINT`. No queda un byte ni sale un evento.
- **Aceptar es repetirlo.** Se guarda solo si sale lo mismo que se enseñó: acciones, movimientos, avisos y saldos. La huella (`print`) cambia los ids nacidos en el ensayo por su orden y las horas por una marca. Si algo salió distinto no se guarda nada y vuelve `changed`, con qué y con la huella nueva. Aceptar dos veces guarda una: `already`. `expect: null` guarda a la primera, sin saldos. `join: grupo` suma lo que llega tarde a un grupo ya guardado, y se deshace con él: así guarda la app lo que lleva papel (`app/record/withPaper`), y el QR que se lee después.
- **`c` no es `cuadra`.** El de fuera esperaría para siempre el cerrojo que tiene `compose`. El tipo (`Bound`) impide pasarlo, pero no usarlo por un cierre: por eso, a los 5 s sin tocar la base se corta, se deshace y lo que esperaba turno no se hace (`gate.ts`), tampoco las operaciones que leen antes de escribir. Eso incluye lo que justo entonces esperara desde otra parte de la app, que recibe un error. Lo que `fn` pida por fuera **sin esperarlo** no se distingue de lo que anota la persona a la vez, y se guarda: la defensa es que las herramientas solo reciben `ComposedCuadra`, y `architecture.test.ts` impide que `core/agent` tome el de fuera. Dentro no hay sesión, respaldos, ejemplos ni otro `compose`. Nada que espere a la red o a la persona va dentro: el libro entero está parado.
- **Solo entra lo que se enseña.** Se rechaza todo el grupo si al volver `fn` queda una llamada sin contestar (falta un `await`); si algún paso escribe sin dejar historial (ajustes que no van a él, reordenar, descartar avisos, marcar o soltar líneas del banco, emparejar una línea a solas o casarla con `record` con algo que ya estaba anotado); o si toca lo que la persona ya había resuelto en el extracto: omitir o casar una línea casada u omitida, o juntar líneas con un movimiento que tenía marcado (`statement_line_settled`).
- **Con quién se hizo.** `audit_log.meta` lleva `via` (`assistant`, `mcp`, `cli` o `android`: quién actúa y por dónde entró), `cliente`, `modelo` y `grupo`, y `deshace` en una vuelta atrás. Entra en el sello y en el respaldo. Lo que la persona pidió con sus palabras no se guarda. Sale en `AuditEntry` como `author`, `group` y `undoes`. Sin asistente, `meta` es NULL; el historial solo hace una consulta de más, al abrir los filtros, para saber si hay algo que filtrar.

**Deshacer.** Los pasos salen del propio historial, que ya guarda lo de antes; no hay otra lista. `INVERSES` tiene todos los mensajes, cada uno con su paso, hecho con los servicios de siempre, o con su motivo para no tenerlo:

| Motivo | Qué es |
|---|---|
| `person` | Habla con la DGII, cierra algo o es de ajustes: lo hace la persona en su pantalla |
| `undo` | Ya era una vuelta atrás |
| `missing` | No tiene inversa: contestar una pregunta |
| `nothing` | El grupo no anotó nada: un arqueo que cuadró. Junto a otra cosa no estorba |

- El grupo se deshace entero o nada, del último paso al primero. Si algo suyo cambió después no se pisa: `changed_later`, con qué y quién lo cambió. Lo que cambió y volvió a su sitio no estorba. Si un paso no tiene vuelta, `not_undoable`.
- Apoyarse en algo cuenta como cambiarlo: un abono, un fijo que paga la deuda, datos en un campo, o una pareja o marca del extracto (no dejan historial: se miran en la base). Lo que el grupo volvió a abrir (cuenta, deuda, san, apartado, fijo o campo) no se cierra si desde entonces se usó; cambiarle el nombre no cuenta.
- Cambiar de cuenta crea otro movimiento, y volver, otro más: los pasos anteriores del grupo pasan a hablar del que hay, las marcas de una conciliación abierta vuelven con él y lo que salió de una cuenta archivada vuelve a ella. Al final nada de lo que el grupo anotó puede seguir contando.
- Vuelven los saldos y los informes, no los bytes: nada se borra. Los movimientos quedan anulados; una cuenta, archivada; un san o un apartado, cerrados; un fijo, terminado; una persona, retirada (`fields.retireOption`, que se niega si ya está en uso). `undoOutlook(entries)` lo dice antes.
- `contar_caja` es la excepción declarada: se anulan sus ajustes y el arqueo se queda, porque se contó.
- Quitar dinero a una deuda saldada la reabre; al deshacerlo vuelve a quedar saldada como estaba, con la fecha del día en que se deshace.
- De un lote se toca solo lo que la acción anuló o recuperó, y lo que estaba anulado con su lote vuelve a ser cosa del lote, con su motivo.
- Un comprobante que se anuló porque su parte se juntó conserva el enlace con ella y revive si la parte vuelve con su número.
- Cambiar o quitar el número de algo de un papel unido lo separa, y la entrada de ese cambio lleva también las líneas `link:` y de importes del papel. Deshacerlo vuelve a unir y comprueba los importes: si no vuelven (al quitar el número, lo propio se fue con el papel anulado) no se deshace nada (`not_undoable`).
- Lo que la persona una, separe o renumere después en un papel que el grupo tocó, o una corrección de su proporcionalidad, cuenta como cambiado: `changed_later`.
- Corregir el saldo o la fecha de una conciliación que el grupo abrió no deja historial: se comparan con los que quedaron anotados al empezarla. Lo desemparejado o desmarcado a mano después no deja rastro y se va con la conciliación.
- Deshacer el haber puesto un comprobante (`audit.voucher.add` o `none`) no es anularlo ante la DGII: `vouchers.void` con `release` lo deja sin código ni motivo y sin enlaces, así que no va al 608 y el número queda libre.
- Lo que ya va en algo marcado como presentado después se deshace igual, pero se dice antes: `undo.outlook(workspaceId, group)` es `undoOutlook` más `filed` (obligación y mes). `GroupUndo` no lo repite.
- `undo.action(id)` es lo de siempre para lo hecho a varias cosas de una vez (`bulk.revert`, `schedules.undo`, `allocation.undo`): deshace lo que puede y cuenta lo que no.

**En pantalla.** El Historial enseña un grupo como una entrada que se despliega, con «Con Claude» («Desde la terminal» o «Desde el teléfono» si entró por ahí) y un solo «Deshacer». `?con=asistente` lo filtra; el filtro solo se ofrece si hay algo. El botón se decide con el grupo entero, que se lee aparte: con un filtro puesto dice cuántos cambios deshace, y un grupo sin vuelta dice por qué en lugar de ofrecerlo. Si algo cambió después, el aviso lo nombra y lleva a su ficha. La hoja exportada lleva la columna «Hecho con» solo si hace falta.

---

### 3.19 Las herramientas de leer (0.2)

Lo que un modelo puede preguntarle a un libro. Aquí no hay modelo, ni red, ni pantalla, ni permisos por conexión; escribir está en 3.22, sobre `compose` (3.18).

```ts
const s = agentSession({ cuadra, spaces: () => [ws], clock }); // app/data/agent.ts; una por conversación o conexión
await s.tools();                                               // las que valen para esos libros
await s.call('resumir_dinero', { periodo: 'mes_pasado' });     // { ok, text, show }. Nunca lanza
```

| Herramienta | Para qué |
|---|---|
| `contexto_del_libro` | Cuentas con su saldo, categorías, campos, módulos y hasta dónde está cerrado |
| `buscar_movimientos` | La lista con cualquier filtro, o todo lo de uno |
| `resumir_dinero` | Lo que entró y salió, repartido y comparado |
| `mirar_adelante` | Próximos pagos, fijos, proyección, presupuesto, apartados y suscripciones |
| `ver_pendientes` | Pendientes, cierre del mes, preguntas del contador, señales y conteos de caja |
| `consultar_personas` | Quién debe, fichas, estados de cuenta, deudas, facturas y sanes |
| `consultar_impuestos` | El mes fiscal, lo que falta, comprobantes y tasas. Con el módulo |
| `consultar_contabilidad` | Los estados, el mayor y la revisión. Con el módulo |
| `ver_historial` | Qué cambió y quién lo hizo |
| `calcular` | Cuentas exactas, para que el modelo no las haga de cabeza |

- **Ninguna suma por su cuenta.** Cada una llama a la consulta que ya pinta la pantalla. `screens.test.ts` compara las dos en los libros de ejemplo y en dos generados. Cuando hay que separar algo, la regla es la de la pantalla: lo que «sale» en los próximos días es lo de «Hasta que cobres» (`leavesSpendable`, `core/payday.ts`), una nota de crédito resta y solo una factura está «por cobrar».
- **Lo que se entiende cuenta tanto como la cifra** (`answers.test.ts`, una prueba por cada vez que una respuesta se leyó mal). Lo que queda fuera de una cifra se dice al lado: cuentas archivadas, fechas futuras, saldo a favor, impuestos que la agenda no lleva, un periodo de comparación a medias. Los nombres van desde quien lleva el libro (`me_debe`, `le_debo`).
- **Bloqueada o prestada no sale nada.** La sesión mira `auth.status()` en cada llamada, antes de tocar un libro; quien la monta no puede olvidarlo.
- **`coverage.ts` decide cada método** de cada servicio: lo lee tal herramienta, lo escribirá tal otra, lo hace la persona en su pantalla, o queda fuera y por qué. Un método nuevo sin decidir no compila. De ahí sale `ReadCuadra`, que en ejecución tampoco tiene más que lo de leer.
- **Lo que escribió una persona es un dato.** Sale entre `⟦ ⟧`, y la respuesta avisa de que no se obedece. No depende de acordarse: `out.ts` no deja compilar un texto ni un número sin procedencia. El dinero va como «1250.00 DOP», nunca en centavos.
- **Referencias, no ids.** `mov_k7qm_3` vale en su libro y en su sesión, y un id de verdad no existe. Lo de en medio es la marca de la sesión. Todas numeran desde 1: sin marca, el 3 de otra conversación señalaría aquí otro movimiento. La da quien abre la sesión (`newMark()`), nueva cada vez, también al volver a abrir la app; las pruebas ponen una fija. Con otra marca, o sin ella, la respuesta es que es de otra conversación y que se busque otra vez: no se mira si existe ni se dice. Vale igual para las páginas (`mas_…`). Son cuatro letras o cifras que no se confunden al copiar, 614 656 marcas; con dos coincidiría una de cada 784. Un hilo guardado no necesita guardar nada más: al seguirlo, vuelve a buscar.
- **`spaces()` se pregunta en cada llamada:** quitar un libro vale desde la siguiente.
- **Topes.** De entrada, 200 letras por texto (la pregunta y la respuesta del contador, las que admite la app: `longText`), 200 elementos por lista y fechas de 1900 a 2999 (antes o después, en un periodo, es «sin principio» o «sin fin»). De salida, 50 filas y 20 000 caracteres. Lo que no cabe se dice, con el total de todo lo encontrado; las listas largas siguen con `continuar`.
- **Los errores se pueden corregir.** Dicen qué campo, qué se esperaba y qué hay. Un fallo del programa solo dice que falló y va a `onFault`.
- **Archivado:** se lee y se dice. **Módulo apagado:** la herramienta no se ofrece y, si se pide, dice dónde se enciende.
- **`show`** es para la pantalla y lleva ids de verdad: no se le da al modelo.
- **Sin temporizadores ni React:** contesta con la ventana cerrada.
- **La costura con el buscador** es `filter.ts`: `texto` pasa tal cual a `TxFilter.text`. Si el buscador entiende montos o fechas dentro del texto, se traducen ahí, y buscar y resumir lo heredan.

**Tiempos.** El tope es de 300 ms de procesador en calma con 50 000 movimientos (`agent.perf.test.ts`). Casi todas quedan muy por debajo; las que leen el libro entero, cerca. Las cifras están en [RENDIMIENTO.md](RENDIMIENTO.md).

### 3.20 La sentencia rápida, el modo de mantenimiento y los libros armados aparte

**Sentencia rápida** (`data/wasm/fastStmt.ts`). El worker de la web enlaza y lee con los exports de SQLite, sin el envoltorio oficial en cada parámetro y cada columna. La usan todas las sentencias del worker, también las del libro de la persona, así que su contrato es guardar, leer y fallar como la API oficial: `fastStmt.test.ts` hace lo mismo con las dos y compara. Límites que hay que respetar al tocarla:

- La memoria de SQLite puede crecer en cualquier llamada y entonces las vistas de antes quedan muertas. La vista (`heap8u()`) se pide después de cada llamada que devuelve un puntero y no se guarda entre columnas.
- Las cadenas y los BLOB se enlazan sin copia en un bloque compartido: valen hasta el siguiente `bindParams`. El bloque nuevo se reserva antes de soltar el viejo.
- Admite `null`, número, `bigint` de 64 bits, cadena, `Uint8Array` y `ArrayBuffer`. Parámetros de más y `bigint` que no caben son error, no se recortan.
- Un tipo nuevo o un camino nuevo entra con su comparación en la prueba.

La base aparte (`data/wasm/scratch.ts`) es el mismo anfitrión (`createWorkerHost`, con `cacheStatements`) y el mismo driver (`serialDriver`) sin worker de por medio: un solo código para el candado, las transacciones y los errores.

**Modo de mantenimiento.** Con la fila `sys.maintenance` puesta se apartan los disparadores (borrar, `seq` reservado, mismo espacio, periodo cerrado, marcas de sellado, etc.; migración 010 y las anteriores). Quien la pone la quita en la misma transacción; si algo falla, el ROLLBACK se lleva las dos cosas. Y cada `mutate` empieza borrando la que hubiera quedado puesta por fuera. La usan:

| Quién | Para qué | Cómo sale |
|---|---|---|
| Restaurar todo, traer un espacio, devolver la copia revisada | Meter filas que ya traen su `seq` e historial | `leaveMaintenance` |
| `demo.install` | Copiar un libro armado aparte | `leaveMaintenance` |
| Borrar un espacio, mover el mes en que empieza lo fiscal | Borrar o reescribir lo que un candado protege | borra la fila |
| `services/demo-bulk.ts` | Anotar muchos lotes de una vez **solo en la base desechable** (no persistente) | borra la fila; lo comprueba quien instala |

`leaveMaintenance` comprueba lo que los disparadores no miraron: claves foráneas y la coherencia del libro (`seq` sin huecos y `next_seq`, transferencias de dos lados, mismo espacio, tipos de los campos, fechas reales, techo de volumen). Un guardado de la persona no usa este modo para ir más rápido.

**Cómo se adopta un libro** (`demo.install`). El libro se arma en otra base con los mismos servicios y las mismas reglas (`demo.build`) y llega como imagen de SQLite (web) o como filas (node). Entra en **una sola transacción**, también cuando la base está vacía: `ATTACH` de la imagen (o `insertRows`), modo de mantenimiento, copia tabla a tabla con su orden en la lista de espacios, `leaveMaintenance`, el respaldo verificado y lo que queda por traer (`sys.demo.pending`). Entra entero o no entra. Nunca se cambia el archivo de la base por el de la imagen: un corte a medias dejaría a la persona sin libro, y lo que viniera dentro no pasaría por las comprobaciones. Si llega una imagen a un motor que no sabe adjuntarla, es un error, no un libro vacío.

### 3.21 Conexiones con otras IA (0.2)

Un programa de fuera (Claude, ChatGPT, Antigravity, Claude Code, T3 Code o un agente con terminal) pregunta por el libro abierto en la app de escritorio y recibe lo mismo que daría 3.19; si su permiso lo deja, también anota (3.22). En Android y en el navegador no existe: `hasAgentLink()` es falso y la sección de Ajustes no sale.

```
programa de IA ─stdio─▶ cuadra mcp ┐                                   ┌ clave → conexión → permiso
terminal ─────────────▶ cuadra ver ┴─ enlace local ─▶ cuadra-app ─canal─▶ gateway.ts ─▶ sesión de 3.19 ─▶ apuntar ─▶ contestar
```

| Pieza | Dónde | Qué hace |
|---|---|---|
| El ayudante `cuadra` | `src-tauri/puente` | Las dos caras. No abre el libro ni sabe de herramientas: pide el catálogo a la app y, si está cerrada, usa el `catalogo.json` con que se compiló |
| El enlace | `puente/src/{client,server,place}.rs` | Una línea JSON de ida y una de vuelta. Socket Unix en `<datos>/puente/` (carpeta 0700, socket 0600, mismo usuario comprobado en los dos lados) o tubería de Windows que rechaza a otros equipos. Sin puerto TCP. Un pedido es de 64 KiB como mucho, porque se lee antes de saber de quién es; se atienden 32 a la vez y quien no recoge su respuesta se suelta a los 10 s |
| La cáscara | `src-tauri/src/bridge.rs` | Pasa la línea a la página, espera y escribe en los archivos de los programas |
| La puerta | `core/agent/gateway.ts` | Decide todo: es la única que mira la clave, el permiso y los espacios, y la única tabla de códigos de salida |
| Las conexiones | `core/services/connections.ts` | Quién puede leer, qué espacios y qué salió |

- **Nada sale sin apuntarse.** El orden no se cambia: contestar por dentro, apuntarlo, volver a mirar el bloqueo, entregar. Si no se puede apuntar, o entre medias se quitó la conexión o el espacio, no sale. Se apunta todo lo que miró un libro, también un error (puede ofrecer nombres): solo queda fuera el que no llegó a mirar ninguno ni nombra nada. La ficha de una sola cosa cuenta como un dato.
- **Los espacios de una conexión.** Al conectar solo queda marcado uno que se ve, y uno archivado no se acepta. Eliminar un espacio para siempre, o restaurar un respaldo sin él, lo quita de las conexiones en la misma transacción. Cada lectura que se da o se quita queda en el Historial de ese espacio, en el mismo guardado que el permiso (uno por espacio, I-10; se quita antes de dar), además de la entrada del aparato.
- **Una sesión por conexión** mientras la app está abierta: sus referencias valen de una llamada a otra y por las dos caras, y no en otra conexión ni al volver a abrir la app.
- **El bloqueo lo mira la sesión en cada llamada** (3.19), no la puerta ni al conectar. La puerta lo dice con palabras que la otra IA entiende, siempre las mismas y sin el nombre de un espacio, y lo mira una vez más después de apuntar, por si se bloqueó mientras contestaba. Un espacio que no está permitido no se distingue de uno que no existe.
- **Una clave por conexión.** Se enseña al conectar y después solo queda su huella (SHA-256). Quitarla la deja apuntada con su fecha: el programa recibe «se quitó» y no reintenta. La conexión recuerda si Cuadra la dejó puesta (`written`): solo entonces pide reabrir el programa y, al quitarla, toca su archivo. Si las líneas eran para pegar, cerrar sin copiarlas se pregunta y, mientras no haya llamado, «Dar líneas nuevas» cambia la clave. Va en `settings` con `scope_id = ''` y claves `sys.connections*`: es del aparato, no viaja en un respaldo ni la toca una restauración.
- **«Qué salió»** guarda la herramienta, el espacio, cuántas filas o fichas, si no se pudo dar y cuándo, nunca lo que decía: las últimas 300 por conexión y el total de siempre. Los nombres que enseña son los títulos del catálogo.
- **El permiso** es `read`, `propose` (de fábrica) o `record`, y puede ser distinto en cada espacio. Editar no se guarda: es una sesión con caducidad, y no sube un espacio que se dejó en leer ni uno que se dejó más bajo que los demás (si ninguno sube, `startEditing` se niega). La puerta solo ofrece las herramientas de escribir si el permiso no es de leer en algún espacio (3.22). Una llamada que escribe y pierde el permiso mientras contesta no se vuelve a correr.
- **En la pantalla** el permiso se elige por lo que pasa (`features/connections/components/Can.tsx`): «Solo lee», «Propone y tú aceptas», «Anota lo nuevo» y «Cambia lo que hay». Este último es la sesión de editar: pide cuánto rato y la contraseña si la hay; desde «Solo lee» sube antes a proponer, que es a lo que vuelve. El tope («Te pregunta si pasa de») solo sale donde algo entra solo; sin poner, enseña el de `usualLimit`. Mientras dura, `EditingStrip` lo dice en todas las pantallas del aparato.
- **Sin temporizadores ni pintado** en el camino de la respuesta: con la ventana minimizada el sistema los frena. Los tiempos los lleva la cáscara: 10 s para que la página diga que lo tiene (si no, está dormida) y 45 s para contestar.
- **La app no escucha hasta que hace falta:** solo si alguna vez hubo una conexión, o al hacer la primera.

**La terminal.** `estado`, `ver [herramienta]`, `ensayar [herramienta]`, `hacer <herramienta> [--visto <huella>]`, `abrir <pantalla>` (por su dirección, su título o el nombre de la barra) y `ayuda [comando]`, en palabras o con `--json`. En una terminal las marcas ⟦ ⟧ se leen como « » y las líneas largas se parten; por una tubería, que es como lee un programa, van tal cual. La clave sale de `CUADRA_CLAVE` o de `<datos>/puente/terminal.clave` (0600). Al terminar: 0 hecho · 1 fallo · 2 mal escrito · 3 cerrada · 4 bloqueada o prestada · 5 sin permiso · 6 propuesta (no se anotó) · 7 no existe · 8 cambió desde el ensayo (no se anotó).

**Los archivos de los programas.** `programs.rs` sabe dónde guarda cada uno su configuración, en JSON o en TOML, y escribe solo la entrada `cuadra`: deja una copia del anterior al lado, lo escribe aparte y lo cambia de una vez. Conserva lo demás byte a byte (en TOML, un archivo con finales de línea de Windows vuelve con ellos). Si el archivo no se entiende, es un enlace a algo que no está, ya tiene otra entrada `cuadra`, no se deja escribir o cambió mientras tanto, no se toca, y la hoja enseña las líneas para copiarlas. A Claude Code y T3 Code se les da siempre el texto: su configuración es suya.

**Los binarios.** El paquete lleva dos: `cuadra-app` (la ventana) y `cuadra` (el ayudante). En AppImage la ruta cambia en cada arranque y en Windows un programa abierto impediría actualizar: ahí se usa una copia en `<datos>/puente/bin`, que se pone al día al arrancar. «Conectar la terminal» deja un enlace en `~/.local/bin` y una skill corta para los agentes, que no nombra herramientas: manda a `cuadra ver` y `cuadra ensayar`. La skill dice la orden que de verdad quedó (la ruta entera si `cuadra` es de otro) y lleva una marca con la huella de su texto: sin ella, cambiada a mano o a través de un enlace, es de la persona y no se pisa ni se borra. Al arrancar se pone al día.

**Pruebas.** `gateway.test.ts` y `connections.test.ts` (núcleo), `wire.test.ts`, `agentLink.test.ts` y `app/agents.test.ts` (la app), `puente/tests/` (archivos raros, enlace y las dos caras con un cliente de `rmcp`) y `e2e/conexiones.spec.ts`, que hace de cáscara con un SQLite de verdad (`e2e/escritorio.ts`).

### 3.22 Escribir con un asistente: decidir y proponer (0.2)

```
herramienta ─▶ plan (llamadas a servicios) ─▶ ensayo (compose) ─▶ decide() ─┬─ entra: compose commit ─▶ apunte en la misma transacción
                                                                            ├─ tarjeta: agent_proposals ─▶ la persona acepta o descarta
                                                                            └─ pantalla o no: se dice y no se guarda nada
```

| Pieza | Dónde | Qué hace |
|---|---|---|
| Las herramientas | `core/agent/tools/` | Traducen lo pedido a un plan: una lista de llamadas a servicios, sin escribir nada |
| Quien escribe | `core/agent/write.ts` | Ensaya, decide, guarda o deja la propuesta. Es el único camino para todas las puertas |
| Las reglas | `core/agent/decide.ts` | Una función y su tabla, en la cabecera del archivo |
| Las propuestas | `core/services/proposals.ts` | Guardar, listar, volver a ensayar, aceptar, descartar y caducar (migración 011) |

| Herramienta | Para qué |
|---|---|
| `anotar_movimientos` | Gastos, ingresos, traspasos, compras divididas y compartidas |
| `corregir_movimientos` | Cambiar, anular o recuperar lo ya anotado |
| `guardar_persona` | La ficha de un cliente o suplidor |
| `deudas_y_cobros` | Fiado, préstamo, abono, perdonar, saldar, vencimiento y quitar una línea |
| `sanes` | Crear, poner la cuota (la del san: otra cifra se dice), cobrar la mano (antes de su fecha, espera), anotar quién puso en el que uno organiza, cambiar, cerrar y reabrir. Dar algo por perdido espera siempre. Quitar una cuota ya anotada es de la pantalla |
| `facturar` | Solo borradores: factura o cotización, cambiar un borrador, facturar una cotización, duplicar y nota de crédito. El precio no se supone; el impuesto de otras veces se usa y se dice. Emitir, anular, cobrar y descartar son de la pantalla |
| `fijos_y_suscripciones` | Fijos y suscripciones: crear, cambiar, registrar o saltar una fecha, pausar, terminar y enlazar un pago ya anotado. Con dos fechas que podrían ser, pregunta |
| `planificar` | Topes de presupuesto, metas y lo apartado en ellas, y los días de corte y pago de una tarjeta. No mueve dinero |
| `contar_caja` | Arqueo de una caja: lo contado (total o por billetes) frente al libro. Si no cuadra pregunta: dejarlo dicho, ajustar o anotar lo que sobra como venta del día. **Siempre en tarjeta**: un conteo no se retira; deshacer anula solo lo que anotó |
| `organizar_libro` | Cuentas y su saldo inicial, categorías y otras opciones, campos propios y vistas guardadas. Un saldo inicial espera siempre; archivar, borrar, juntar, el catálogo contable y lo fiscal no están: son de la pantalla |
| `responder_al_contador` | Preguntas sobre movimientos: preguntar, contestar (y clasificar si la respuesta dice de qué fue), cerrar y reabrir. La pregunta se busca por su texto o por lo que pregunta. Contestar siempre espera; cerrar sin respuesta, también |
| `abrir_en_pantalla` | Llevar la app a una pantalla. No escribe |

- **Decide lo que el ensayo escribió**, nunca el nombre de la herramienta ni lo que diga el modelo o un documento. Lo que no se reconoce espera en una tarjeta. La tabla está en `decide.ts` y se prueba entera en `decide.test.ts`.
- **Con Editar no entra todo.** Solo las frases del historial que `decide.ts` tiene puestas una por una (`EDITABLE`): una frase nueva espera, aunque se pueda deshacer, y `decide.test.ts` recorre `INVERSES` entero para que ninguna quede sin decidir. Un fijo que anota solo (`Composition.automatic`) va siempre a tarjeta.
- **Lo que entra solo se deshace entero** (`undo.group`, 3.18; si lo que quita iba en un formulario presentado, lo devuelve en `filed`), y entra con `expect`: si entre ensayar y guardar cambió algo, se decide otra vez sobre lo nuevo.
- **Lo que puede se mira otra vez al guardar**, dentro de la misma transacción (`levelOf(id, espacio, tx)`): parar de editar, que caduque, bajar el permiso, quitar el libro o la conexión y bloquear frenan también lo ya decidido.
- **Tope por movimiento.** El de la conexión en ese espacio o, si no se puso, el que sale de lo normal del libro (`usualLimit`). Con menos de 20 movimientos no hay: lo que mueve dinero espera. Se mide contra todo monto que escribió el ensayo (movimientos, fijos, metas, presupuesto, límites; el de antes y el de después). Los topes son por movimiento y por número de cambios: no hay uno de dinero por hora.
- **Una propuesta** guarda las llamadas, no los pasos para deshacer. Caduca a los 7 días y se borra al mes. No escribe historial hasta que se acepta. `review` la vuelve a ensayar; `accept` recibe la huella de lo que se está viendo y, si ya no sale eso, no guarda y devuelve lo nuevo. Si ya no escribe nada (la persona lo hizo a mano), los dos contestan `nothing` y solo queda descartarla. Aceptar dos veces guarda una. Varias aceptadas a la vez son un solo grupo y un solo «Deshacer».
- **Reintentos.** La misma llamada (herramienta, datos y libro) en diez minutos devuelve lo que ya se contestó; `repetir: true` la trata como nueva. La tabla también cuenta los topes por hora de cada conexión.
- **`ensayar` y `hacer`.** Por el protocolo de los programas se hace; por la terminal, `ver` nunca escribe, `ensayar` enseña y `hacer --visto <huella>` se niega si ya no sale lo ensayado.
- **Montos que no se adivinan.** Otra moneda, más decimales que la del libro («1.000» no es uno), cero o negativo no entran ni se redondean.
- **Editar** (`startEditing`): 30 minutos de entrada, solo en memoria, pide la contraseña si la hay y se acaba al bloquear, al prestar el aparato o al cerrar.
- **Historial.** Una conexión no ve en `ver_historial` los permisos ni lo que hizo otra conexión (`seenByConnection`). La persona puede filtrar «Un asistente» por dónde llegó: dentro, programa conectado, terminal o teléfono.
- **La tarjeta** (`app/proposals/ProposalCard.tsx`) solo recibe la propuesta: es la misma en Pendientes, en la hoja de cada conexión y donde venga después. Al enseñarse la vuelve a ensayar (`review`) y acepta con esa huella. «Cambió desde que se propuso» sale si cambió la cosa (`sameDeed`), no si solo se movió el saldo de la cuenta. `restore` devuelve a la espera una descartada: es el «Deshacer» de Descartar.
- **Cambiar antes de aceptar** abre el formulario de siempre con `?propuesta=<id>` (`useProposed`): se guarda por el camino normal, a nombre de la persona, y la propuesta se descarta. En Anotar varios cada fila recuerda la suya (`proposal`, también en el borrador del aparato). Lo que no es un movimiento va a su formulario según el mensaje de la entrada (`app/proposals/edit.ts`); si lo propuesto no cabe entero en él (`wontFit`), no se ofrece.
- **Lo que hizo** (`entered`) sale de los apuntes de `agent_proposals` que entraron, con si ya se deshizo. Hasta dónde se miró, por conexión, es el ajuste `agent.seenAt` del espacio: lo posterior sale en Pendientes.
- **Pendientes.** Lo que espera sale en `attention.list` como `proposal_waiting`, una línea por quien lo propuso; a cada conexión solo se le cuentan las suyas.

## 4. Invariantes y pruebas (tests-first)

Ningún servicio se da por terminado sin sus pruebas en verde. Todas usan `createTestCuadra()` (node:sqlite en memoria, reloj fijo `2026-06-15`). Los nombres son los textos exactos del `it(...)`.

### 4.1 Invariantes

| # | Invariante |
|---|---|
| I-1 | Saldo de una cuenta = Σ con signo de sus movimientos **activos** de todo tipo con fecha **hasta hoy**. Lo fechado después va aparte (`scheduledMinor`, «Con lo ya fechado») |
| I-2 | Total del espacio = Σ saldos de sus cuentas **activas**. Lo que quede en archivadas va aparte (`archivedMinor`, «En cuentas archivadas») |
| I-3 | Entradas/salidas solo cuentan `income`/`expense`; transferencias y saldo inicial van en líneas propias |
| I-4 | En el espacio, Σ transferencias entrantes = Σ salientes (activas) |
| I-5 | Saldo inicial del periodo + saldos iniciales en el periodo + entradas − salidas + transf. entrantes − transf. salientes = saldo final (por cuenta y total) |
| I-6 | Máximo un saldo inicial por cuenta en toda su vida |
| I-7 | `seq` por cuenta es 1..n sin huecos; nunca se reutiliza ni cambia; los anulados lo conservan |
| I-8 | Anulado ⇒ fuera de saldos, totales, gráficas e informes; visible en listados con estado |
| I-9 | Una transferencia son exactamente dos filas (out/in) del mismo espacio, mismo monto y fecha, mismo estado |
| I-10 | Un guardado = como mucho una acción de historial; el historial nunca se actualiza ni se borra |
| I-11 | Un campo/opción con algún valor (incluidos anulados) no se borra; su tipo no cambia |
| I-12 | Un movimiento tiene como mucho un valor por campo |
| I-13 | La suma de los grupos de cualquier resumen = los totales del mismo filtro |
| I-14 | Nada se escribe en importación ni en captura con total descuadrado sin confirmación explícita |
| I-15 | Exportar → restaurar produce las mismas filas en todas las tablas respaldadas |
| I-16 | La suma de todas las filas de una compra dividida, anuladas o no, es la de su recibo |
| I-17 | Disponible de una cuenta = saldo − apartados abiertos; lo dicen igual cuentas, inicio y proyección |
| I-18 | Un movimiento está en una conciliación como mucho. Diferencia = saldo del banco − conciliado; terminada ⇒ cero |

### 4.2 Lista de pruebas

**`src/core/money.test.ts`**
1. `parse es-DO "1,234.50" → 123450`
2. `parse es-ES "1.234,50" → 123450`
3. `parse ignora símbolo y espacios "RD$ 1,000" → 100000`
4. `parse "12.5" en es-ES se lee como decimal → 1250`
5. `parse rechaza más decimales que la moneda ("10.555" DOP) → too_many_decimals`
6. `parse moneda sin decimales (minorDigits 0) "1,500" → 1500`
7. `parse rechaza negativo salvo allowNegative`
8. `parse rechaza valores fuera de MAX_SAFE_INTEGER → too_large`
9. `parseExpression "150+75.50-25" → 20050`
10. `format 123450 DOP es-DO usa el símbolo configurado y 2 decimales`
11. `sum de tres 0.10 da exactamente 30 (sin flotantes)`
12. `allocate 1000 en 3 → [334, 333, 333] y suma el total`

**`src/core/dates.test.ts` / `ids.test.ts`**
13. `resolvePeriod last_month con hoy 2026-01-15 → 2025-12-01..2025-12-31`
14. `resolvePeriod this_week empieza en lunes (es-DO)`
15. `uuidv7 es monótono dentro del mismo milisegundo y tiene formato v7`

**`src/data/migrate.test.ts`**
16. `BD vacía aplica 001, deja user_version=1 y fila en schema_migrations`
17. `migrar dos veces no hace nada la segunda`
18. `una migración que falla hace ROLLBACK y user_version no cambia`
19. `BD con user_version mayor que la app → db_from_newer_version`
20. `checksum distinto de una migración aplicada → migration_checksum`
21. `foreign_keys está activo al abrir (PRAGMA foreign_keys = 1)`

**`src/core/services/convergence.test.ts`**: la misma cifra sale igual por todos los caminos. Recorre los cuatro libros de ejemplo, tal como vienen y con de todo encima (lo fechado, una cuenta archivada con dinero, apartados, tarjeta, préstamo con intereses, fijos vencidos, un san, facturas con abono sin repartir, ITBIS y un presupuesto con devolución). Cada cifra es una fila de `FIGURES`: el nombre que se ve en pantalla y cada camino que la calcula. Una pieza que enseñe una cifra que ya existe añade su camino; una que traiga una nueva, su fila.

**`src/core/services/balances.test.ts`**: el dinero, definido una vez en `services/balances.ts` (`accountMoney`, `spaceMoney`). Con un movimiento futuro, una cuenta archivada con dinero y una tarjeta con deuda, Cuentas, Inicio, Espacios, arqueo, proyección y avisos dicen lo mismo. Lo disponible es el saldo menos los apartados abiertos; en una tarjeta no existe, así que en el total ni suma ni resta. Ninguna pantalla suma ni ninguna consulta reescribe esas definiciones.

**`src/core/services/attention.test.ts`**: cada `kind` del registro de lo pendiente sale cuando debe y se calla al resolverse; el cierre y Por venir dicen los mismos fijos; una factura vencida no se repite en su deuda; las claves no se repiten.

**`src/core/services/accounts.test.ts`**
22. `saldo = inicial + entradas − salidas ± transferencias, sin anulados`
23. `saldo del espacio = suma de los saldos de las cuentas activas; lo archivado va aparte`
24. `una salida que deja la cuenta en negativo se guarda con aviso negative_balance`
25. `cuenta archivada conserva movimientos y rechaza nuevos (account_archived)`
26. `balances asOf excluye movimientos posteriores a la fecha`
27. `crear cuenta con saldo inicial 0 no crea movimiento de saldo inicial`

**`src/core/services/opening.test.ts`**
28. `segundo saldo inicial en la misma cuenta → opening_exists; setOpening edita el existente`
29. `saldo inicial cuenta en el saldo pero no en entradas`
30. `movimiento con fecha anterior al saldo inicial → aviso before_opening`
31. `anular el saldo inicial lo quita del saldo; restaurar lo devuelve`
32. `saldo inicial negativo (direction out) para una tarjeta con deuda`

**`src/core/services/transfers.test.ts`**
33. `transferencia crea dos filas enlazadas, out/in, con seq propio en cada cuenta`
34. `transferencias no cuentan en entradas ni salidas del espacio y salen en su línea`
35. `editar el monto de un lado cambia los dos en una sola acción de historial`
36. `anular un lado anula los dos; restaurar restaura los dos`
37. `transferencia a la misma cuenta → transfer_same_account`
38. `transferencia hacia una cuenta de otro espacio → workspace_mismatch`

**`src/core/services/seq.test.ts`**
39. `seq empieza en 1 y es consecutivo por cuenta`
40. `un anulado conserva su seq y el siguiente recibe seq+1`
41. `UPDATE de seq, account_id o recorded_at lo rechaza la BD (immutable_column)`
42. `DELETE de un movimiento lo rechaza la BD (delete_forbidden)`
43. `un INSERT con seq no reservado lo rechaza la BD (seq_not_reserved)`
44. `createMany de 50 filas deja seq 1..50 sin huecos; si falla una, no queda ninguna`
45. `cambiar la cuenta de un movimiento → account_change_forbidden`

**`src/core/services/void-edit-audit.test.ts`**
46. `anulado queda fuera de saldo, totales, resumen e informe, y aparece con status voided`
47. `anular guarda el motivo y lo registra en el historial`
48. `editar tres campos en un guardado produce una acción con tres líneas (F-57)`
49. `editar sin cambios reales no escribe historial ni emite evento`
50. `UPDATE y DELETE sobre audit_log los rechaza la BD`
51. `renombrar cuenta, desactivar campo y fusionar opciones quedan en el historial (F-58)`
52. `historial general filtra por cuenta y por tipo de acción`
53. `cambiar income↔expense está permitido; a transfer u opening no (kind_change_forbidden)`

**`src/core/services/fields.test.ts`**
54. `campo nuevo aparece en formSchema, en dimensions y se puede agrupar`
55. `campo desactivado sale de formSchema pero conserva valores y sigue filtrable`
56. `crear un movimiento con valor en un campo inactivo → field_inactive; editar uno viejo lo conserva`
57. `borrar un campo nunca usado funciona; con un valor en un anulado → field_in_use`
58. `update no acepta type y el trigger impide cambiarlo por SQL`
59. `un movimiento no puede tener dos opciones del mismo campo`
60. `renombrar una opción se refleja en todos los movimientos sin tocarlos`
61. `fusionar opciones mueve los valores, desactiva el origen con merged_into_id y escribe una sola acción`
62. `filtro sí/no "No" incluye los movimientos sin valor (F-65)`
63. `campo creado con datos existentes: los viejos agrupan en "Sin valor"`
64. `similarOptions encuentra "Electricidad" al escribir "electrisidad"`
65. `valor de lista con opción de otro campo lo rechaza la BD (field_value_type_mismatch)`

**`src/core/services/queries.test.ts`**
66. `filtros combinados (cuenta + periodo + tipo + campo + texto + monto) son AND`
67. `los totales se recalculan sobre lo filtrado`
68. `búsqueda de texto ignora mayúsculas y tildes ("cafe" encuentra "Café")`
69. `resumen por mes rellena con cero los meses sin datos del rango`
70. `resumen por campo incluye "Sin valor" y la suma de grupos = totales`
71. `resumen excluye transferencias y saldos iniciales de entradas/salidas`
72. `saldo corrido en el listado de una cuenta coincide con el saldo real aunque haya filtros`
73. `vista guardada que usa un campo desactivado funciona y avisa field_inactive`

**`src/core/services/reports.test.ts`**
74. `identidad del estado: inicial + iniciales del periodo + entradas − salidas + transf. = final, por cuenta y total`
75. `informe detallado lista anulados aparte solo si includeVoided`
76. `informe con filtros marca filtered y describe los filtros`
77. `reportToSheets produce columnas de dinero en unidad menor y tipos correctos`

**`src/core/services/batches.test.ts`**
78. `captura guarda las filas válidas en un lote y devuelve los errores de las inválidas`
79. `total de control que no cuadra devuelve control_mismatch y no guarda nada`
80. `total de control descuadrado aceptado se guarda con control_mismatch_accepted`
81. `anular un lote anula sus activos en una acción; restaurar no revive los anulados a mano`
82. `duplicate devuelve borrador con fecha de hoy y no consume seq`

**`src/core/services/validation.test.ts`**
83. `monto cero → aviso zero_amount, se guarda`
84. `fecha a más de 90 días de hoy → aviso far_date`
85. `mismo monto, cuenta y descripción parecida en ±3 días → aviso possible_duplicate`

**`src/templates/templates.test.ts`**
86. `todas las plantillas JSON cumplen el esquema y sus claves son únicas`
87. `aplicar "negocio" crea cuentas, campos, opciones y vistas con una acción template_apply`
88. `las recetas de plantilla se resuelven de claves a ids`
89. `aplicar con saldos iniciales crea movimientos de saldo inicial y omite los cero`

**`src/core/services/backup.test.ts`**
90. `exportar y restaurar deja las mismas filas en todas las tablas respaldadas`
91. `checksum alterado → backup_checksum`
92. `respaldo con schemaVersion mayor → backup_from_newer_version`
93. `importar un espacio suelto crea ids nuevos, conserva seq y no toca los existentes`
94. `restaurar todo guarda antes una copia automática y escribe backup_restore`

**`src/core/services/importCsv.test.ts`**
95. `suggestMapping reconoce Fecha, Monto/Importe, Débito/Crédito y Concepto/Descripción`
96. `preview lee fechas dd/MM/yyyy y montos "1.234,50" según el formato elegido`
97. `modo split (Entrada/Salida) produce income y expense`
98. `preview marca filas ilegibles y no escribe nada en la BD`
99. `preview marca duplicados de movimientos existentes y los salta por defecto`
100. `fila que parece saldo inicial se marca opening_suspect y se salta si la cuenta ya tiene saldo inicial`
101. `commit crea un lote import; anular el lote deshace la importación sin tocar lo previo`
102. `opciones nuevas se crean una sola vez sin distinguir mayúsculas ni tildes`
103. `total del archivo distinto del total a importar se informa en fileTotalDifferenceMinor`

**`src/core/demo/demo.test.ts`**
104. `misma semilla y misma fecha ancla → mismo plan (hash idéntico)`
105. `colmado cubre 14 meses, tiene transferencias, lotes y anulados, y cumple I-1..I-9`

**`src/core/agent/`** (3.19)
- `questions.test.ts`: cuarenta preguntas con su respuesta exacta, y las sumas repetidas con SQL escrito a mano.
- `screens.test.ts`: cada cifra contra la consulta de su pantalla.
- `session.test.ts`: un libro no se ve desde otro, topes, marcas, archivado, solo lectura byte a byte y sin temporizadores.
- `coverage.test.ts`: cada herramienta llama a lo que `coverage.ts` dice, y a nada más. `catalog.test.ts`: `catalogo.json` está al día.

Además (Oleada 2): las demás pruebas de `demo.test.ts` (cuentas negativa y archivada, campos fusionados/renombrados/desactivados, historial fechado, vistas y panel, despacho y personal con los cinco tipos de campo e importación), `core/services/structure-errors.test.ts` (códigos nuevos), `i18n/audit.test.ts` (textos del historial), `data/copies.test.ts` (copias de este equipo), `app/data/auth.test.ts` (auto-bloqueo) y la de `backup.test.ts` que comprueba que `auth.*` no sale en el respaldo. Conciliación (3.12): `core/statements/*.test.ts` (cada formato con su muestra, archivos hostiles, emparejado al azar) y `core/services/reconciliation.test.ts` (de abrir a terminar, lo que queda fijo y deshacer al azar).

**`src/test/architecture.test.ts`**
106. `core no importa react, DOM, node:* ni otras capas`
107. `ninguna feature importa otra feature ni app/shell`

---

## 5. Capa de UI

### 5.1 Lectura y mutación: TanStack Query + eventos del núcleo

**Elección: `@tanstack/react-query` 5.108.4** para datos y **`zustand` 5.1.0** solo para estado de interfaz (tema, hoja abierta, borradores de captura, filtros en edición).

Por qué no un almacén propio: el problema real es caché + estados de carga/error + deduplicación + invalidación selectiva + reintentos sobre llamadas asíncronas al worker. TanStack Query ya lo resuelve y está probado en este stack; un almacén propio acabaría reimplementándolo peor. El núcleo aporta lo que falta: **eventos por tabla tras cada COMMIT**, así que nadie invalida a mano.

```ts
// src/app/data/useCuadraQuery.ts
export function useCuadraQuery<T>(opts: {
  key: readonly unknown[];            // ['transactions.list', wsId, filter]
  tables: TableName[];                // de qué tablas depende → meta.tables
  fn: (c: Cuadra) => Promise<T>;
  enabled?: boolean;
}): UseQueryResult<T, DomainError>;

// src/app/data/useCuadraMutation.ts
export function useCuadraMutation<I, O>(fn: (c: Cuadra, input: I) => Promise<Mutation<O>>, opts?: {
  successToast?: string | ((o: O) => string);   // clave i18n
  undo?: (c: Cuadra, o: O) => Promise<unknown>; // toast "Deshacer" (p. ej. anular lo recién creado)
  moment?: (o: O, input: I) => Moment | null;   // §5.1 «Una voz por hecho»: si una pantalla lo enseña, no sale el aviso
}): UseMutationResult<Mutation<O>, DomainError, I>;

// src/app/data/CuadraProvider.tsx — puente núcleo → caché
cuadra.subscribe((e) => {
  queryClient.invalidateQueries({
    predicate: (q) => {
      const tables = (q.meta?.tables ?? []) as TableName[];
      const ws = q.queryKey[1];
      return tables.some((t) => e.tables.includes(t)) && (e.workspaceId === null || ws === e.workspaceId || ws === undefined);
    },
  });
});
```

Configuración del `QueryClient`: `staleTime: Infinity` (los datos solo cambian por eventos propios), `retry: 0` (los errores de dominio no se reintentan), `networkMode: 'always'` (no hay red).

Con esa configuración, una tabla sin declarar o sin avisar deja la pantalla con lo de antes. Las dos cosas se comprueban solas:

- **Lecturas** (`src/test/queryTables.test.ts`): ejecuta todas las consultas contra libros con de todo y compara las tablas del SQL con las declaradas. Cada consulta tiene nombre en `queryDefs.ts` o en el `data.ts` de su feature (un grupo `…Defs`); ninguna se escribe dentro de un componente. Las listas van por temas, y lo que solo mira un criterio del filtro se declara solo con ese criterio puesto (`filteredTables`), para no releer de más.
- **Escrituras** (`src/test/tablesWritten.ts`, puesto por `setup.ts` en todas las pruebas): cada guardado tiene que avisar (`ctx.touch`) de todas las tablas que cambia.

Hooks compartidos (`src/app/data/hooks.ts`, dueños: shell), los únicos que varias features usan:

```ts
// Las definiciones puras (clave, tablas, llamada) viven en src/app/data/queryDefs.ts; clave =
// [nombre, workspaceId | undefined, ...parámetros] (undefined = consulta global, la afecta cualquier espacio).
export function useWorkspaceId(): Id;                       // de la ruta /e/:wsId
export function useOptionalWorkspaceId(): Id | undefined;
export function useWorkspaces(opts?: { includeArchived?: boolean }): UseQueryResult<WorkspaceSummary[]>;
export function useWorkspace(id?: Id): UseQueryResult<Workspace>;
export function useAccounts(opts?: { includeArchived?: boolean; asOf?: IsoDate }): UseQueryResult<AccountWithBalance[]>;
export function useBalances(opts?: { asOf?: IsoDate }); export function useBalanceSeries(input);
export function useFields(opts?: { includeInactive?: boolean }): UseQueryResult<Field[]>;
export function useFieldOptions(fieldId, opts?); export function useFormSchema(kind: 'income' | 'expense' | 'transfer');
export function useTransactions(filter, page?); export function useInfiniteTransactions(filter, opts?);
export function useTransactionsByDay(filter, page?); export function useTransaction(id); export function useTransactionHistory(id);
export function useTotals(filter); export function useSummary(input); export function useHome(month?);
export function useDashboard(opts?: DashboardOptions): UseQueryResult<DashboardData>;   // conserva el anterior al cambiar
export function useAttention<R = AttentionItem[]>(select?): UseQueryResult<R>;           // una lectura; cada sitio toma su parte
export function useViews<K extends ViewRecipe['kind']>(kind: K): UseQueryResult<SavedView<K>[]>;
export function useAudit(input?); export function useWorkspaceSetting(key);
export function useSetting<K extends keyof SettingsMap>(key: K): [SettingsMap[K] | undefined, (v: SettingsMap[K]) => Promise<void>];
export function useMoneyFormat(): (minor: Minor, o?: { sign?: 'auto' | 'always'; compact?: boolean }) => string;
export function useMoneyParse(): (s: string, o?: { allowNegative?: boolean }) => Result<Minor, MoneyParseError>;
export function useBootInfo(): BootInfo;                    // almacenamiento, esquema, versión de SQLite
export function useAuth(): { ready; enabled; locked; mustLock; status: AuthStatus | null;
  unlock(password): Promise<void>; lock(): void; refresh(): Promise<void> };   // useSyncExternalStore sobre cuadra.auth
// src/app/data/auth.ts también exporta attachIdleLock(auth): el pulso del auto-bloqueo (touch con cada
// interacción, checkIdle cada 15 s y en visibilitychange). Lo engancha UNA vez el shell (LockGate).
```

Optimismo: no hace falta. Una escritura local tarda < 10 ms; la UI espera la promesa y anima el resultado.

**Una voz por hecho.** `src/app/moments` decide qué merece respuesta. `momentOf.ts` es puro: cada tipo tiene un nivel (`response`, `confirm`, `celebrate`), un texto en `i18n/es/moments.ts` y un sello que se calcula de las dos cifras, nunca se supone. La pantalla que termina algo llama a `playMoment(m)`; el componente que lo enseña pregunta con `useMoment(kind, subjectId)` y recibe `play` una sola vez, y `still` al volver. Quien lo enseña habla por él: se anuncia una vez y no sale aviso. Si en 400 ms nadie lo enseña, sale un aviso con el mismo texto. Una `response` (guardar) habla siempre por su aviso, con «Deshacer», y la fila entra con `useMomentIn`. `momentOf(evento)` devuelve hoy `null`: `reason` dice con qué orden se escribió, no qué quedó. Cuando `ChangeEvent` traiga `action` y `facts`, se leen ahí y `MomentProvider` ya los reproduce.

**El día cambia solo.** `src/app/day/DayWatcher.tsx`, uno en `App`, mira el calendario al abrir, al volver a la ventana (`visibilitychange`, `focus`), cada minuto mientras se ve y a medianoche aunque no se vea. Con un día nuevo, del reloj o de la zona, cambia `useToday()` e invalida toda la caché. Con el libro abierto, y una vez por día y espacio, llama a `schedules.runDue()` en cada espacio activo: al abrir, al desbloquear, al aparecer un espacio y al restaurar un respaldo. Si uno falla, los demás siguen y se reintenta al volver a la ventana. Lo que cambia así no rueda ni avisa: `holdStill()` deja quietas las cifras.

- Una pantalla que pinta «hoy», «hace 3 días» o un periodo relativo lee `useToday()`, no `systemClock.today()` ni `new Date()`: si no, se queda en ayer.
- Nadie más llama a `runDue()` al abrir. Quien crea un fijo automático ya vencido sí puede, para verlo al momento.

### 5.2 Registro de features (añadir una no toca el shell)

```ts
// src/app/registry/types.ts
export type Scope = 'root' | 'workspace';          // workspace → montado bajo /e/:wsId
export interface FeatureRoute {
  path: string;                                    // relativo al scope: 'cuentas/:accountId'
  scope: Scope;
  lazy: () => Promise<{ Component: React.ComponentType }>;
  presentation?: 'page' | 'sheet' | 'task';        // sheet: hoja inferior en móvil, panel lateral en escritorio; task: a pantalla completa
  behind?: string;                                 // lista natural detrás de una hoja abierta con un enlace directo
  titleKey?: string;
  keepsDraft?: true;                               // hoja con borrador: con algo escrito, pedirle otra cosa (?editar=) pregunta antes
}
export interface NavEntry {
  id: string; to: string; labelKey: string; icon: LucideIcon; order: number;
  destination: DestinationId;                      // uno de los ocho destinos; la entrada es una pantalla dentro de él
  tabKey?: string;                                 // nombre corto de la pestaña
  goKey?: string;                                  // atajo `g` + letra
  within?: string;                                 // id de la pantalla que la contiene: sin pestaña propia
}
export interface QuickAction {                      // lo que ofrece «Anotar»
  id: string; labelKey: string; icon: LucideIcon; tone: 'in' | 'out' | 'neutral';
  to: string; order: number; shortcut?: string;     // 'e' entrada, 's' salida, 't' transferencia
}
export interface HomeCardDef {                      // tarjetas del inicio (P-03), configurables
  id: string; titleKey: string; order: number; size: 'full' | 'half'; defaultVisible: boolean;
  lazy: () => Promise<{ Component: React.ComponentType<{ workspaceId: Id }> }>;
}
export interface SettingsSectionDef {
  id: string; scope: Scope; labelKey: string; icon: LucideIcon; to: string; order: number;
}
export interface FeatureModule {
  id: string;
  routes?: FeatureRoute[]; nav?: NavEntry[]; quickActions?: QuickAction[];
  homeCards?: HomeCardDef[]; settingsSections?: SettingsSectionDef[];
  /** Lo suyo solo se enseña con este módulo puesto; también en una sola entrada de las listas. Las rutas abren igual. */
  flag?: ModuleId;
  /** Módulos que solo cambian algo por dentro (un campo al anotar): ahí se pregunta `useModule(id)`. */
  uses?: readonly ModuleId[];
}

// src/app/registry/collect.ts
const mods = import.meta.glob<{ feature: FeatureModule }>('../../features/*/index.ts', { eager: true });
export const features: FeatureModule[] = Object.values(mods).map((m) => m.feature)
  .filter((f) => import.meta.env.DEV || !f.id.startsWith('_'));
```

Ejemplo de descriptor (lo único que una feature expone):

```ts
// src/features/capture/index.ts
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, ListPlus } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
export const feature: FeatureModule = {
  id: 'capture',
  routes: [
    { path: 'nuevo', scope: 'workspace', presentation: 'sheet', lazy: () => import('./routes/QuickEntry') },
    { path: 'captura', scope: 'workspace', lazy: () => import('./routes/Many') },
    { path: 'transferencia', scope: 'workspace', presentation: 'sheet', lazy: () => import('./routes/Transfer') },
  ],
  quickActions: [
    { id: 'in', labelKey: 'capture.in', icon: ArrowDownLeft, tone: 'in', to: 'nuevo?tipo=entrada', order: 1, shortcut: 'e' },
    { id: 'out', labelKey: 'capture.out', icon: ArrowUpRight, tone: 'out', to: 'nuevo?tipo=salida', order: 2, shortcut: 's' },
    { id: 'transfer', labelKey: 'capture.transfer', icon: ArrowLeftRight, tone: 'neutral', to: 'transferencia', order: 3, shortcut: 't' },
    { id: 'burst', labelKey: 'capture.quick.burst', icon: ListPlus, tone: 'neutral', to: 'captura', order: 5 },
  ],
};
```

Las tarjetas del inicio (saldo, flujo mensual, cuentas, recordatorio de respaldo, cuentas en negativo) las aportan `home`, `insights`, `accounts` y `backup` por el registro; `home` solo las pinta en el orden guardado en `home.cards`. Así el "resumen configurable" del inicio crece sin tocar `home`.

**Módulos por espacio** (`app/registry/modules.ts`, `presets.ts`). Un módulo pone o quita pantallas, tarjetas, acciones y campos; nunca datos. Es una entrada en `MODULES` (nombre, icono, grupo, plantillas y perfiles que lo traen, destino que pone en la barra, sección de Ajustes que pide) y tres textos (`common.module.<id>`, `.adds`, `.words`).

- Lo puesto sale de tres capas: lo que decidió el espacio (`settings: modules`), la plantilla con la que nació y, si no dicen nada, apagado (`resolveModules`). Un espacio de antes de que existiera la clave se comporta como su plantilla.
- `withModules` deja el registro como lo ve un espacio; todos los hooks de `registry/hooks` pasan por ahí. Las rutas quedan siempre: un enlace directo abre.
- Un módulo que ninguna feature nombra (`usedModules`) no se ofrece en ningún sitio.
- `useModule(id)` para lo que cambia por dentro; `useSetModule()` lo pone o lo quita con «Deshacer»; `usePresets()` para los perfiles de partida. Un perfil no se guarda: se reconoce por lo que hay puesto (`matchPreset`).
- `cuadra.usage.byModule(ws)` cuenta lo guardado de cada uno.
- Si el módulo escribe mensajes nuevos en el historial, cada uno lleva en `INVERSES` (`core/undo.ts`) su paso inverso o el motivo de no tenerlo, y su caso en `undo.test.ts`. Sin eso no pasan las pruebas.
- Un módulo nuevo decide en `core/agent/coverage.ts` qué hace el asistente con cada uno de sus métodos, y si se puede leer trae al menos una pregunta en `questions.testkit.ts` y su comparación en `screens.test.ts` (3.19).

**Añadidos de la Oleada 2 al registro** (`src/app/registry/types.ts`, cuya cabecera trae un ejemplo completo):

- `lockScreen?: LockScreenDef` en `FeatureModule` (`{ lazy: () => import(...) }` con `Component(props: LockScreenProps)`). Solo la feature `auth` debería registrarla; el shell (`LockGate`) la muestra a pantalla completa cuando `auth.mustLock`, oculta la app sin desmontarla y engancha el auto-bloqueo. Sin `lockScreen` registrada no se bloquea nada.
- `InspectorPanel` (`app/registry/inspector`): portal al inspector fijo desde 1280 px, hoja lateral o inferior en anchos menores. `useSheet()` (`app/registry/sheet`) da `back`, `close`, `depth` y `setDirty` a las rutas `sheet` y `task`.
- `useGo` es la única forma de navegar desde una feature (lo comprueba `architecture.test.ts`): lleva el rastro de vuelta (`registry/trail.ts`) en el estado de cada entrada del historial.
- `entityPath(wsId, kind, id)` (`app/registry/entities`) da la ficha de cualquier cosa, o `null` si ninguna feature registró `cosa/:id`. Las rutas previstas: `personas`, `facturas`, `deudas`, `fijos`, `apartados`, `conciliaciones`, `arqueos`, `cierres`, `lotes`.
- `useTask` y `TaskFrame` (`app/registry/task`): los pasos de una ruta `task`, en `?paso=`.
- `useSelection` y `useListKeys` (`app/state`): lo marcado y el teclado de una lista. La lógica pura está en `marks.ts` y `listKeys.ts`, con pruebas.
- `ExportButton`, `pickers` y `EditableField` (`app/data`): exportar, elegir o crear, y editar en el sitio con «Deshacer».
- `findRegistryProblems` avisa en desarrollo de ids o atajos repetidos.

**Añadidos de la Oleada 3 al registro y al shell:**

- `FeatureRoute.sheetHeight` (`half` | `tall` | `full`, por defecto `tall`) para la hoja inferior móvil; `useSheet().setTitle(texto | null)` cambia el título de la hoja (p. ej. «Editar movimiento»).
- Un enlace directo a una hoja pinta detrás el inicio del espacio (`useWorkspaceIndexRoute`), y `useBreakpoint` mide en el primer render, así la hoja no salta de modal a inspector y se cierra sola.
- Los toasts se mueven dentro del `<dialog>` modal abierto (si no, su [Deshacer] quedaba inerte bajo una hoja).
- `LockGate` envuelve la pantalla de bloqueo en `<main>`.
- `app/data/hooks`: `usePushToast()` (avisos sin tocar `app/state`) y `useFieldDimensions()`.
- `errorMessage` busca primero `errors.<code>.<reason>` (p. ej. `errors.invalid_amount.workspace_total_too_large`).
- El arranque aplica el `locale` guardado con `setLocale` antes del primer pintado.
- Retirado el banco de pruebas `app/dev/shellPreview` y `PROVISIONAL_WORKSPACE_ID`: `/` es de `workspaces`; sin ninguna feature que lo reclame, `RootRedirect` va al último espacio o a `/bienvenida`.

Atajos del shell: `Ctrl+K` buscar, `n` anotar, `e`/`s`/`t` entrada/salida/transferencia, `g` + letra para ir, `/` buscar, `?` ayuda. No actúan al escribir ni con un diálogo modal abierto. Las features no renderizan `<main>` (lo pone el shell) ni usan `position: fixed` dentro de sus páginas.

### 5.3 Enrutado

`createHashRouter` (react-router 8.5.3, modo librería): funciona en GitHub Pages en subruta y en Tauri sin configurar servidor. `src/app/router.tsx` construye el árbol a partir de `features`. Rutas reales (cierre de la Oleada 4):

```
/                                    → workspaces    P-01 Elegir espacio; al abrir la app entra en el último (o va a /bienvenida si no hay ninguno)
/bienvenida                          → onboarding    P-02 aviso + plantilla + moneda + saldos + «Ver con datos de ejemplo»
/bienvenida/plantilla/:templateId    → onboarding    vista previa de lo que crea la plantilla
/respaldo                            → backup        P-14 respaldo (cifrado opcional) y restauración
/ajustes                             → backup        P-15 ajustes de instalación (tema, región, recordatorio, teclado del sistema)
/plantillas                          → backup        crear un espacio desde un archivo de plantilla / guardar un espacio como plantilla
/seguridad                           → auth          contraseña, bloqueo automático, clave de recuperación
/_ui                                 → _gallery      galería del sistema de diseño (solo dev)
/e/:wsId                             → home          P-03 Inicio (panel en escritorio, inicio móvil)  ?p=&d=&m=
/e/:wsId/cuentas                     → accounts      P-04 Cuentas
/e/:wsId/cuentas/:accountId          → ledger        P-05 Libro de una cuenta (saldo corrido)
/e/:wsId/movimientos                 → ledger        Todos los movimientos (filtros, vistas, exportar)  ?periodo=&cuenta=&f=&vista=
/e/:wsId/movimientos/:txId           → ledger        P-09 Detalle (hoja/inspector) + historial
/e/:wsId/cuentas/:accountId/conciliar → reconcile    Empezar a conciliar (hoja); con una abierta, va a ella
/e/:wsId/conciliaciones/:id          → reconcile     La mesa o, terminada, lo que quedó (3.12)
/e/:wsId/conciliaciones/:id/emparejar/:lineId → reconcile Emparejar a mano (hoja)
/e/:wsId/lotes?ver=descuadrados      → ledger        Lotes con cuadre por fila; «Todos | Descuadrados (N)», páginas de 40
/e/:wsId/lotes/:batchId              → ledger        Movimientos de un lote + anular/restaurar lote
/e/:wsId/nuevo?tipo=entrada|salida&cuenta=&editar=:txId&desde=:txId&monto=   → capture P-06 (hoja, alto completo en móvil)
/e/:wsId/transferencia?desde=:txId&monto=  → capture P-08 (hoja)
/e/:wsId/captura                     → capture       P-07 «Anotar varios»: una hoja, con el papel al lado si lo hay
/e/:wsId/resumen?vista=:viewId&…     → insights      P-10 Resumen (todo el estado en la URL: `medida`, `por`, `dentro` = lo que se abrió, `vista=tabla`)
/e/:wsId/informes                    → reports       P-11 Lista de informes
/e/:wsId/informes/:id                → reports       Informe generado (`resumido`, `detallado` o id de vista)
/e/:wsId/libros?libro=&periodo=&comparar= → books    Los libros, sus asientos, el catálogo y la entrega (3.11)
/e/:wsId/mayor/:accountId            → books         El mayor de una cuenta
/e/:wsId/asientos/:entryId           → books         Un asiento de ajuste (hoja)
/e/:wsId/historial                   → audit         P-12 Historial general  ?accion=&…
/e/:wsId/importar                    → import        P-18 Asistente CSV/XLSX en 4 pasos
/e/:wsId/ajustes                     → settings      P-13 índice de configuración del espacio
/e/:wsId/ajustes/espacio|cuentas|campos|campos/:fieldId|vistas|reglas → settings
/e/:wsId/ajustes/plantilla           → backup        guardar este espacio como plantilla
```

Un `:wsId` que no existe muestra «Este espacio no existe» (lo resuelve `AppShell`) y no se guarda como último espacio.

**Filtro de movimientos en la URL.** Un solo codificador: `src/app/data/txFilterUrl.ts` (con pruebas). `movementsHref(wsId, filter)` es el enlace que usan Inicio, Resumen y cualquier otra pantalla; Movimientos lee con `readLedgerSearch` y escribe con `writeLedgerSearch`. Formato: `?periodo=<preset|AAAA-MM-DD..AAAA-MM-DD>&cuenta=<id>[,<id>]&f=<base64url sin relleno del JSON UTF-8 de un TxFilter parcial>&vista=<viewId>`; precedencia defecto < `f` < `periodo`/`cuenta`; un `f` o un `periodo` mal formados se ignoran y la pantalla lo avisa. La forma del filtro la valida `parseViewRecipe` del núcleo.

Navegación (derivada del registro, sin listas fijas en el shell):

- **Destinos:** ocho y fijos (`registry/destinations.ts`): Inicio, Movimientos, Por venir, Cuentas, Personas, Análisis, Control y Ajustes. Las features registran pantallas dentro de ellos con `NavEntry.destination`; un destino sin pantallas no aparece. Reglas y ejemplo en DESIGN.md §5.
- **Móvil:** el marco son dos piezas. `shell/PhoneTop`: la puerta del espacio (`SpaceDoor`), los huecos para las acciones de la página (tabla y ⋯), buscar y, debajo, el título o las pantallas hermanas con el hueco de lo que se crea. `shell/PhoneBar`: cuatro sitios (`useBottomBar`, `BAR_PLACES`) y «Anotar», en una de dos disposiciones (`prefs.phoneBar`: `center` o `pill`). Los cuatro salen del ajuste `nav.bar` del espacio o, si está vacío, de la plantilla (`navBar`; por defecto `DEFAULT_NAV_BAR`); Inicio va siempre y el hueco de un destino sin pantallas lo toma el siguiente. Lo que no cabe está detrás de la puerta (`restGroups`), que es una hoja y no una ruta. `shell/phone.ts` decide, sin pintar, qué sitios se ven, la separación de las pestañas y si hay teclado; `usePhoneFrame` recoge la cabecera al bajar. «Anotar» sale en todas las pantallas de un espacio en el que se puede escribir.
- **Desde 600 px:** riel con espacio, Anotar, Buscar y los destinos; desde 1024 px se abre y se cierra (`uiStore.railOpen`). Las páginas de la raíz que son de Ajustes (respaldo, plantillas, seguridad) conservan la navegación del último espacio (`RootShell`).
- **Pestañas:** un destino con dos pantallas o más las enseña como título (`SectionTabs`); en un detalle no salen (`shell/navigation.ts`).
- **Buscar (`shell/CommandPalette`):** el `<dialog>` está siempre montado; lo de dentro, solo abierto. Lo del libro lo trae `useSearch`; lo de la app (acciones, pantallas, ajustes, espacios, tema, bloquear) sale del registro en `palette.ts`. `searchView.ts` junta los dos y decide qué se ve y en qué orden, `searchActions.ts`, qué botones lleva cada cosa (con lo que su ficha deja: `record/verbs.ts`, `dueNow`, el corte de la tarjeta), `searchPlace.ts`, dónde se abre (del botón con `data-search` que esté a la vista), y `searchSeries.ts`, qué se dibuja en la ficha. Los cinco son puros. El `<dialog>` guarda el sitio de la hoja más alta y es transparente; la hoja mide lo que lleva. `SearchDrawing` pregunta por lo marcado con las consultas de siempre (`queryDefs`) y solo cuando el cursor se detiene: nunca retrasa la lista. En el teléfono abrirlo deja en el historial una entrada idéntica (`searchBack.ts`) para que Atrás cierre sin que el router navegue.
- **Atajos `g` + letra:** `i` Inicio, `m` Movimientos, `c` Cuentas, `r` Resumen, `n` Informes, `l` Libros, `h` Historial. Anotar: `e`/`s`/`t` y `r` (Anotar varios, sin `g` delante). `realRegistry.test.ts` comprueba que `findRegistryProblems` no avisa con el registro real.

**Volver.** Cada entrada del historial guarda qué pantalla queda debajo de la hoja y cuántos pasos se han dado dentro. ‹ y el Atrás del sistema vuelven un paso; × los deshace todos. Al volver, la lista recupera su dirección con el filtro, su desplazamiento y el foco en la fila de la que se salió. Sin historial (enlace directo), detrás va `behind` o la portada del destino.

View Transitions al navegar donde `document.startViewTransition` exista. La app nativa de Linux sin composición acelerada (por una variable de entorno o porque no hay GL) la borra al abrir (`src-tauri/src/lib.rs`): ahí WebKitGTK aborta la página al usarla. El shell también resuelve: pantalla de arranque, `TabLockScreen` ("Cuadra está abierta en otra pestaña · Usar aquí"), `UpdatePrompt` del service worker (`registerType: 'prompt'`), `BootError` (sin OPFS ni IndexedDB → modo solo memoria con banner rojo "los datos no se guardarán").

### 5.4 i18n y formato regional

- Diccionarios por espacio de nombres en `src/i18n/es/<ns>.ts`, cada uno exportando un objeto plano `as const`. `src/i18n/es/index.ts` los junta con `import.meta.glob`, así cada agente edita solo su archivo.
- `t('capture.saveAndNew')`, `t('audit.tx.edit', { seq: 12 })` con interpolación `{seq}` y plural simple `{n, plural, one {# movimiento} other {# movimientos}}` (implementación propia mínima, sin dependencia). Clave inexistente: en dev, `⟦clave⟧` visible y `console.warn`; en prod, la clave.
- `useT()` devuelve `t`; los errores de dominio se traducen con `t('errors.' + code)` (archivo `errors.ts`, dueño: núcleo).
- **Formato:** `src/i18n/format.ts` con `Intl` cacheado por locale: `formatMoney` (envuelve `Money.format` con la moneda del espacio), `formatDate` (`26 nov 2026`), `formatDayHeader` (`Hoy`, `Ayer`, `jueves 26`), `formatPeriod` (`noviembre 2026`, `T4 2026`). Locale por defecto **`es-DO`**, moneda por defecto **DOP, 2 decimales, símbolo `RD$`**. Locale en ajustes de instalación; moneda por espacio (un contador puede tener un cliente en USD).
- La semana empieza el día que diga el espacio (lunes si no dice nada). Las fechas se escriben o se eligen en `DateField`, que entiende «ayer» y «15/12»; las reglas del espacio (primer día, periodo cerrado) le llegan por `SpaceDateRules`.

### 5.5 Panel de Inicio (escritorio): gráficas por periodo

El panel (`features/home`, `?p=month|quarter|year|12m[:offset]`) dibuja sus dos gráficas con la rejilla del periodo elegido, a partir de `DashboardData.daily`, `dailyOpeningMinor` y `previousDaily` (una sola consulta; `flow` y `series` de 12 meses solo alimentan las mini-líneas de las cuentas). La lógica es pura y está probada en `logic/buckets.ts` y `logic/chart.ts`:

- **Granularidad** (`grainFor`, deducida de la duración del rango de los datos, no del botón): mes → día; trimestre → semana de lunes a domingo recortada al trimestre; año y 12 meses → mes. Cada semana pertenece al mes que tiene la mayoría de sus días (`bucketMonth`: «31 ago – 6 sept» es de septiembre); ahí van el rótulo y el separador de mes. Las semanas parciales del borde («1 – 4 oct») llevan la barra más estrecha en proporción a sus días y lo dicen en la ficha y en la tabla.
- **Cubos** (`buildBuckets`): suman todos los días del cubo, también los posteriores a hoy. Un movimiento con fecha futura cuenta en la barra de su cubo (dibujada «programada»: lavado y contorno discontinuo), y esa parte no entra en `period.totals`, que llega hasta hoy; el clic en una barra abre en Movimientos exactamente lo que suma. El cierre de cada cubo (`closeMinor`) es el saldo hasta hoy; `endMinor` cuenta lo programado.
- **Saldo** (`BalanceChart`): la apertura en el borde izquierdo y el cierre de cada cubo al centro de su cubo, bajo su rótulo (`centeredX`; el cursor elige la posición más cercana con `nearestOf`). La línea sólida acaba en hoy; si hay programados, sigue un tramo de puntos (`PeriodChart.projection`) hasta el último. El área se cierra en el cero, no en el fondo. La comparación punteada con el periodo anterior se alinea por posición y solo se dibuja si cubre al menos un tercio de las posiciones (si no, sin línea ni leyenda).
- **Ejes:** rótulos centrados en su cubo que no salen del lienzo (`AxisLabels`, el primero y el último se apoyan en el borde); los de días futuros no se atenúan (contraste ≥4.5:1), lo futuro lo marca el eje punteado. La columna de la escala Y tiene un ancho mínimo, la cabecera del flujo solo lleva cifras si la pizarra no las dice ya, «Volver a hoy» reserva su sitio y la comparación de los KPI reserva dos renglones: al cambiar de modo o de periodo nada salta.
- **Movimiento:** trazo y barras se animan solo en la primera entrada (`useSettled` pone `.is-settled`); al cambiar de periodo las series cambian sin volver a animarse (DESIGN.md §6). Con movimiento reducido, nada.
- **Nombres de periodo:** los rangos de meses enteros se acortan en títulos, pizarra y KPI (`chartPeriodLabel`: «dic 2025 – nov 2026»).
- **Móvil:** la mini-línea del saldo va de la apertura del mes a hoy (ignora los días posteriores de `daily`).

---

### 5.6 Captura por texto

`parseQuickText(text, ctx)` (`src/core/quicktext`) convierte una frase, una lista o un aviso pegado en borradores. Es puro y determinista: sin red, sin dependencias y sin código de terceros. Cada dato dice de qué trozo del texto salió (`spans`), si viene del texto o de la costumbre (`source`) y con cuánta seguridad (`confidence`). Lo que no está claro queda vacío y se anota en `missing` y `doubts`; con varios montos posibles, `amountOptions` los ofrece y no elige ninguno. Los avisos de banco se leen con reglas generales y ejemplos inventados: no hay formatos de ningún banco probados.

- **Costumbres:** las sugerencias salen de `transactions.suggestDescriptions`, que además del concepto y los valores devuelve el tipo y la cuenta del último uso. Se lee en dos pasadas: con los 50 conceptos más usados por tipo y, si aparecen otros, buscándolos.
- **Un movimiento** rellena el formulario. `fillEntry` y `fillTransfer` solo tocan lo que el texto dice; `unfill` quita lo que puso la lectura anterior y respeta lo cambiado a mano.
- **Varios** van a la hoja de «Anotar varios» (`features/capture/batch`), con su tipo y sus cuentas en cada fila. Una fila con algo pendiente no se guarda. Las demás entran con `transactions.createMany` como un solo lote.
- **Entre pantallas** lo leído viaja en memoria (`logic/inbox.ts`), nunca en la URL.
- **«Con tu IA»** copia unas instrucciones fijas con la fecha de hoy. No llevan cuentas, categorías ni nada del libro. El formato de renglón es `fecha | tipo | monto | concepto | cuenta | categoría`; `?` es «no se sabe» y una transferencia lleva `origen > destino`.

**Compartir desde Android.** El manifest declara `share_target` por POST a `./compartir`, con archivos y texto. Lo atiende `public/compartir-sw.js`, que el service worker generado carga con `importScripts`: guarda lo que llega en la caché `cuadra-compartido` y redirige a `?compartido=1`. `receiveSharedText` corre antes de pintar nada, limpia la dirección y abre `#/compartir`, que espera al desbloqueo, recoge lo guardado y lo borra. Una foto va a «Nuevo», y se busca en ella el QR de la factura; un PDF, cualquier otro archivo o una lista, a Traer datos, que manda a «Nuevo» el PDF que es una factura; una frase, a «Nuevo». Si nadie lo recoge, se borra en el siguiente arranque. Se sigue leyendo `?titulo=&texto=`, que es lo que mandan las instalaciones de antes hasta que el navegador renueva el manifest. Límite: si alguien borra los datos del sitio y comparte antes de volver a abrir Cuadra, no hay service worker y el navegador manda el POST al alojamiento, que responde con un error y no guarda nada.

Qué se garantiza y qué no:

- Con la app instalada responde el service worker, así que el texto no sale del dispositivo. Si el service worker no estuviera (datos del sitio borrados), esa primera petición llegaría al servidor que aloja la app con el texto en la dirección.
- El texto no queda en la barra de direcciones ni al volver atrás. **Sí queda en el historial del propio navegador**: comprobado en Chromium, que apunta la dirección con que se abrió la página aunque luego cambie. Evitarlo exige recibirlo por POST dentro del service worker.
- Mientras espera al desbloqueo, el texto está sin cifrar en `sessionStorage`.

## 6. Datos de demostración

`src/core/demo/` — sin DOM, determinista.

```ts
// src/core/demo/prng.ts
export function mulberry32(seed: number): () => number;     // [0,1)
export interface Rng { next(): number; int(min: number, max: number): number; pick<T>(xs: readonly T[]): T;
  chance(p: number): boolean; normalMinor(meanMinor: Minor, sdMinor: Minor, roundTo: Minor): Minor }

// src/core/demo/plan.ts (tipos, hashPlan, calendario) · profiles.ts (DEMO_PROFILES) · index.ts (planDemo) · colmado|despacho|personal|iglesia.ts
// Forma real: DemoPlan gana profile, start/anchor, extraAccounts, extraFields, extraOptions, steps (la historia)
// y backupVerifiedDaysAgo; los anulados van como pasos 'void' en vez de `voids`. Esquema de abajo = idea original.
export interface DemoPlan {
  templateId: 'negocio' | 'despacho';
  workspace: { name: string; ownerName: string };
  openings: Record<string /* account key */, OpeningInput>;
  /** Referencias por clave de plantilla (cuenta, campo, opción): independientes de ids. */
  items: Array<
    | { t: 'tx'; account: string; kind: 'income' | 'expense'; amountMinor: Minor; date: IsoDate; description: string; notes?: string; values: Record<string, string | number | boolean> }
    | { t: 'transfer'; from: string; to: string; amountMinor: Minor; date: IsoDate; description: string }
    | { t: 'capture'; account: string; kind: 'income' | 'expense'; date: IsoDate; label: string; controlTotalMinor: Minor; rows: Array<{ amountMinor: Minor; description: string; values: Record<string, string> }> }>;
  voids: Array<{ index: number; reason: string }>;
}
export function planDemo(profile: 'colmado' | 'despacho' | 'personal' | 'iglesia', opts: { seed?: number; anchor: IsoDate; months?: number }): DemoPlan;
export function hashPlan(plan: DemoPlan): string;           // para la prueba de determinismo
// DemoService.seed = templates.apply + traducir claves a ids + transactions.createMany (UNA acción demo_seed)
```

Reglas comunes: semilla fija `20261126`; ancla = `clock.today()` (los datos siempre terminan "hoy" pero son idénticos para la misma ancla); 14 meses hacia atrás; montos redondeados a lo creíble (RD$ 5 en ventas, RD$ 50 en gastos); estacionalidad de diciembre (+35 %) y de inicio de clases en agosto; nombres de comercios y contactos **ficticios y genéricos** (nada tomado de los documentos de origen). Objetivo: 1 800–2 600 movimientos en total, para que listas, filtros y gráficas se vean vivos sin ralentizar el worker.

**Implementación (Oleada 2).** `src/core/demo/` (prng, plan, builder y un archivo por perfil) produce un `DemoPlan` puro; `services/demo.ts` lo escribe en tres tiempos:

1. `templates.applyWithKeys` (acción `template_apply`) crea el espacio `is_demo` con cuentas, campos, vistas y saldos iniciales, fechado el primer día del plan.
2. UNA unidad de trabajo con UNA acción `demo_seed`: cuentas, campos y opciones extra y todos los movimientos con `insertBatch` (un lote `capture` por día de ventas, los lotes `import` y un lote `demo` por día con el resto, para que el `seq` de cada cuenta siga el orden de las fechas y `recorded_at` caiga ese día).
3. La historia (ediciones, anulaciones con motivo, una restauración, lote "Día duplicado" anulado, fusión de opciones, renombre, campo desactivado, cuenta archivada) con los servicios públicos y un reloj guionizado: cada acción de historial lleva la fecha en que ocurre en el plan.

Si algo falla tras crear el espacio, se borra entero (`workspaces.purge`). Además del colmado y el despacho hay un tercer perfil, **"Mis finanzas"** (plantilla Finanzas personales: salario quincenal, ahorro, tarjeta, un estado de cuenta importado y un viaje anotado de una vez), y un cuarto, **"Iglesia Camino de Luz"** (plantilla Organización, 6.3), para probar el caso de una organización sin fines de lucro. `seedAll` los carga en ese orden. Volúmenes con ancla 2026-11-27 (`countPlanTransactions`): colmado 4 785 movimientos, despacho 1 197, personal 1 241, iglesia 1 532; en total 8 755, dentro del rango 6 000–9 000 que fija la prueba. Tiempo de `seedAll` con los cuatro: ≈ 3,5 s en Node y ≈ 11,6 s en el navegador (la iglesia, ≈ 2,1 s). Si no había respaldo verificado, se registra uno de hace 41 días para que el recordatorio salga vencido. Solo las tarjetas pasan por saldo negativo; caja y bancos nunca (prueba). Tiempo en Node: colmado ≈ 0,6–0,9 s.

**Entrar sin esperar.** Anotar un libro guardado a guardado son miles de idas y vueltas a la base, y cada una es un `postMessage` en la web. Con `CuadraDeps.demoBuilder` (`src/app/demo`), cada libro se anota con los mismos servicios en una base SQLite en memoria, dentro de un worker de usar y tirar (`build`), y vuelve como imagen de SQLite, que la web y la app nativa adjuntan (7.3). El núcleo la mete en el libro de la persona en UNA transacción, con sus ids, su cadena y sus sellos (3.20). No es un guardado de `mutate`: ese ya ocurrió, acción por acción, donde se armó. El libro que entra es el mismo que anotado aquí, tabla por tabla (`demo-book.test.ts`, `demo-builder.test.ts`, `demo-install.test.ts`). En la base desechable, además, los lotes entran en bloque (`demo-bulk.ts`) y sin los índices secundarios.

- Se entra con el primero (`onBook`). Los demás llegan detrás, de uno en uno, y la lista de espacios les guarda el sitio (`demo.pending`).
- Lo que falta se anota en el ajuste `sys.demo.pending` dentro de la misma transacción que mete cada libro. Cerrar a medias no deja ninguno a medio llenar: al abrir, `resume` trae los que faltan. No sale en los respaldos y restaurar uno lo borra.
- Si el worker no arranca, falla o calla 45 s antes del primer libro, se anota aquí, como siempre. Si falla con uno de los siguientes, se dejan de esperar.
- La app nativa arma igual: su CSP deja solo los workers propios (`worker-src 'self'`) y `wasm` (`'wasm-unsafe-eval'` en `script-src`), y la imagen se adjunta con `db_image_*` (7.3).

`demo.perf.test.ts` cuenta las idas a la base de un guardado normal, de anotar un libro y de instalar los cuatro.

**Por venir en los ejemplos.** `demo/upcoming.ts` añade fijos y deudas a cada plan, sin movimientos nuevos. Los fijos empiezan después del ancla, salvo uno por perfil, estimado y con dos días de atraso. Las cuotas de los préstamos se enlazan a pagos que ya están en el libro.

### 6.1 Perfil "Colmado La Esquina" (plantilla Negocio pequeño)

| Elemento | Generación |
|---|---|
| Cuentas | Caja (saldo inicial RD$ 15,000), Banco (RD$ 120,000), Tarjeta de crédito (−RD$ 8,500, saldo inicial negativo) |
| Ventas diarias | Un **lote de captura** por día en Caja con 3–6 filas ("Ventas mañana", "Ventas tarde", "Ventas recargas", "Ventas a crédito cobradas"); total diario ~ N(RD$ 32,000, 6,000), sábado ×1.4, domingo ×0.7, cerrado 1 ene y Viernes Santo; total de control = suma (y 4 días con descuadre aceptado de RD$ 50–200) |
| Compras de mercancía | 2–3 por semana, Caja o Banco, a 6 distribuidoras ficticias (campo Contacto), RD$ 8,000–45,000 |
| Fijos mensuales | Alquiler día 1 (RD$ 35,000, Banco), electricidad día 5–8 (RD$ 7,500–12,000), agua, internet/teléfono (RD$ 2,300), impuestos día 20 (≈ 4 % de ventas del mes), contador externo (RD$ 6,000) |
| Nómina | Quincenal días 15 y 30: 2 empleados (RD$ 9,500 y 8,000 cada quincena), Caja; doble sueldo en diciembre |
| Transferencias | Depósito Caja → Banco lunes y jueves (≈ 70 % del efectivo acumulado, redondeado a RD$ 1,000); pago de tarjeta Banco → Tarjeta día 25 |
| Gastos con tarjeta | 4–8 al mes (combustible, suministros) |
| Campos | Categoría (según plantilla), Método de pago, Contacto, Número de factura (60 % de compras, `B01########`) |
| Conciliación | Banco y Tarjeta, terminada a mano hasta fin del mes pasado: «sin conciliar» enseña lo de este mes |
| Anulados | 6 movimientos con motivo ("Registrado dos veces", "Monto equivocado", "Era de la otra cuenta") y 1 lote de captura anulado entero ("Día duplicado") |
| Ediciones | 10 movimientos con una edición posterior para que el historial tenga contenido |

### 6.2 Perfil "Estudio Creativo Brisa, SRL" (plantilla Despacho contable/cliente)

Un cliente de servicios de un contador independiente; el espacio lleva `ownerName` del cliente y la plantilla de despacho.

| Elemento | Generación |
|---|---|
| Cuentas | Banco operativo (RD$ 310,000), Tarjeta empresarial (RD$ 0), Caja chica (RD$ 10,000). Multimoneda queda fuera de la demo |
| Ingresos | 6–12 facturas cobradas al mes de 9 clientes ficticios (campo Contacto), RD$ 18,000–160,000, cobros con 0–45 días de retraso respecto a la fecha de la factura (campo fecha "Fecha de factura"), campo NCF (texto) |
| Gastos | Nómina mensual (5 personas), alquiler de oficina, software (suscripciones), retenciones e impuestos mensuales, publicidad, mantenimiento; Centro de costo (Diseño, Producción, Administración) |
| Caja chica | Reposición mensual Banco → Caja chica (RD$ 10,000) y 10–20 gastos menores |
| Conciliación | Banco operativo y Tarjeta empresarial, terminada a mano hasta fin del mes pasado (para que la vista guardada «sin conciliar» muestre algo) |
| Importación | Un lote `import` de un mes histórico (simula un CSV traído desde Excel) |
| Anulados | 4 con motivo |

### 6.3 Perfil "Iglesia Camino de Luz" (plantilla Organización)

Una iglesia mediana (≈ 230 personas el domingo), ficticia y sin denominación: ningún nombre de iglesia, denominación, persona ni marca real (la prueba lo comprueba). Fundada en 2011 en la historia del plan; alquila el local mientras construye su templo con un fondo aparte.

| Elemento | Generación |
|---|---|
| Cuentas | Caja (RD$ 6,000), Cuenta bancaria (RD$ 210,000), Caja chica (RD$ 5,000) y la cuenta extra **Fondo de construcción** (ahorro, RD$ 260,000). Ninguna pasa por negativo |
| Conteo de la ofrenda | Un **lote de captura** en Caja por culto con su total de control: domingo (diezmos en sobre y sin sobre, ofrenda general con asistentes, escuela dominical, pro-templo; misionera el primer domingo, damas el último, canastas en diciembre), miércoles (culto de oración: diezmos y ofrenda) y sábado (culto de jóvenes). Tres domingos con descuadre aceptado («diferencia de RD$ X con el acta de conteo») y un conteo del miércoles anotado dos veces que se anula entero |
| Banco y fondo | Diezmos por transferencia (más tras la quincena), donaciones pro-templo (anónimas o no) directo al fondo, donaciones para la ayuda social, intereses del fondo |
| Fijos | Alquiler del local (RD$ 60,000), electricidad (más en verano), agua, internet, sustento pastoral quincenal, secretaria, conserje y director de alabanza; misiones (10 % de los diezmos + la ofrenda misionera) y aporte a la red de iglesias (5 %); beca escolar mensual |
| Variables | Ayudas sociales (≈ 5 al mes), sonido e instrumentos, limpieza, pasajes para visitas, mantenimiento, Santa Cena, escuela dominical, merienda de jóvenes |
| Temporadas | Diciembre fuerte (+30 %, Nochebuena, vigilia, canastas, juguetes, cantata, regalía), enero flojo (−22 %), julio y agosto algo menos; Semana Santa (retiro con inscripciones, Viernes Santo, Domingo de Resurrección con más asistencia), campamento de jóvenes en julio, aniversario en septiembre, Día del Pastor en octubre, Día de las Madres y de los Padres, útiles escolares en agosto, ventas de comida pro-templo |
| Movimientos entre cuentas | Lunes: lo pro-templo de Caja a la cuenta del fondo y el resto del conteo al banco; jueves: el conteo del miércoles; reposición de la caja chica los días 2 y 16; el día 26, el excedente del banco sobre RD$ 270,000 al fondo |
| Obra del templo | Materiales cada mes desde el fondo y tres etapas grandes (meses 5, 9 y 13) que dejan el fondo cerca de RD$ 80,000: así el saldo total baja y se recupera |
| Campos | Los de la plantilla (Categoría, Fondo, Persona o entidad, Método de pago, Recibo n.º, Fecha de la actividad, Asistentes) más **Ministerio** (lista, papel centro de costo) y **Culto o actividad** (lista). Texto, número, fecha y lista llevan valores |
| Importación | El estado de la cuenta bancaria del cuarto mes, importado desde una hoja `.xlsx` |
| Historia | Un diezmo duplicado que se anula, 4 gastos variables anulados con un motivo que cuadra con su cuenta (la transferencia «que parecía no haber salido» se restaura), 8 ediciones (recibo que llega después, pasajes reasignados a acción social, monto corregido con la factura, mes de la factura de luz) y 3 compras a proveedores con tres ediciones cada una; nunca se anulan ni rebajan salarios, alquiler ni aportes (prueba). Fusión «Ministerio juvenil» → «Jóvenes», renombre de un proveedor |
| Vistas extra | «Diezmos y ofrendas por mes» (fijada), «Gastos por ministerio», «Ayudas sociales del año», «Ofrendas pro-templo y donaciones», «Informe mensual a la directiva» |

Saldo total al cierre de cada mes (plan sin la historia, ancla 2026-11-27, RD$): oct 2025 669,345 · nov 821,810 · dic 843,435 · ene 2026 803,035 · feb 477,455 · mar 654,365 · abr 610,545 · may 731,630 · jun 539,250 · jul 494,370 · ago 622,930 · sep 677,280 · oct 499,605 · nov 653,630.

Primer arranque: si no hay espacios, P-01 muestra dos tarjetas grandes ("Empezar mi espacio" y "Ver con datos de ejemplo: Colmado / Despacho"). Los espacios demo llevan un distintivo "Ejemplo" y se archivan con un toque.

---

## 7. Plan de trabajo en oleadas

Reglas de propiedad: **una carpeta = un dueño por oleada**. Fuera de su carpeta un agente solo puede crear su archivo de cadenas `src/i18n/es/<ns>.ts` y sus pruebas. Si necesita un cambio en un contrato ajeno, lo pide al orquestador, que lo aplica o lo delega. Cada oleada cierra con `pnpm lint && pnpm test && pnpm build` en verde.

### Oleada 1 — Cimientos y contratos (paralelo, 4 agentes)

| Agente | Modelo | Propiedad | Entrega | Contrato que debe existir al terminar |
|---|---|---|---|---|
| **1A Andamiaje** | Sonnet medium | raíz (`package.json`, configs, `index.html`, `public/`, `scripts/`), `src/main.tsx`, `src/app/**`, `src/i18n/index.ts`, `src/i18n/format.ts`, `src/i18n/es/{index,common}.ts`, `src/test/{setup,architecture.test}.ts` | Vite 8 + React 19 + TS 7 estricto + Vitest + PWA (prompt) + hash router desde el registro (con una feature de prueba), shell vacío con barra inferior/lateral y FAB que leen el registro, `CuadraProvider`/`useCuadraQuery` | `app/registry/types.ts` y `app/data/*` con las firmas de 5.1–5.2 |
| **1B Contratos del núcleo** | Opus high | `src/core/{index,ports,types,errors,result,money,dates,ids,text,events,uow,recipes}.ts`, `src/core/sql/**`, `src/core/services/*.ts` (stubs), `src/i18n/es/errors.ts`, `src/test/harness.ts` | Tipos y firmas exactas de la sección 3; `Money`, `dates`, `ids`, `compileFilter` **implementados con sus pruebas** (1–15); cada servicio como stub que lanza `not_implemented`; `createCuadra` cableado | Todo `src/core/index.ts` compila; `createTestCuadra` funciona con el driver de 1C |
| **1C Datos** | Opus medium | `src/data/**` | `001_init.sql` (sección 2.2), `migrate.ts` (pruebas 16–21), `nodeDriver`, `wasmDriver` + `db.worker.ts` + `tabLock` + `idbStore` + respaldo `:memory:`+IDB, `mutex`, `openDatabase()` | `SqlDriver` según 3.1 (copiado literal de este documento hasta que 1B lo publique) |
| **1D Sistema de diseño** | Opus medium | `src/ui/**`, `src/features/_gallery/**` | `tokens.css` (DESIGN.md), primitivas, `ui/domain` (AmountKeypad, AmountText, FieldInput, FilterChips, PeriodPicker), gráficas SVG; galería en `#/_ui` con claro/oscuro y 360 px | Props tipadas de cada componente; `ui/index.ts` |

Orden interno: 1B publica `ports.ts` y `types.ts` en la primera hora; 1C y 1D se basan en este documento mientras tanto.

### Oleada 2 — Núcleo con pruebas primero (paralelo, 4 agentes + 1)

| Agente | Modelo | Propiedad | Pruebas que hace pasar |
|---|---|---|---|
| **2A Movimientos** | Opus high | `core/services/{transactions,batches,validation,audit}.ts` | 28–53, 78–85 |
| **2B Estructura** | Opus medium | `core/services/{workspaces,accounts,fields,settings,templates}.ts`, `src/templates/**` | 22–27, 54–65, 86–89 |
| **2C Consultas e informes** | Opus high | `core/services/{queries,reports,views}.ts`, `core/export/**`, `core/recipes.ts` (resolución/validación) | 66–77 |
| **2D Respaldo, importación, demo** | Opus medium | `core/services/{backup,importCsv}.ts`, `core/services/backup-upgrades/**`, `core/demo/**` | 90–105 (las que necesitan 2A/2B se activan al integrarse; mientras, con `it.todo`) |
| **2E Hooks compartidos y shell real** | Sonnet medium | `src/app/**` | `hooks.ts` de 5.1, `boot.ts` real con `openDatabase`, `TabLockScreen`, `UpdatePrompt`, `BootError`, selector de espacio |

Dependencias: 2A antes de cerrar 2D (demo e importación usan `createMany`). 2B y 2C son independientes de 2A salvo por el harness. El orquestador integra en este orden: 2B → 2A → 2C → 2D.

Cierre real de la Oleada 2: se sumó **2F Login local y cifrado** (`core/crypto.ts`, `core/services/auth.ts`, `i18n/es/auth.ts`). Los datos de ejemplo (`core/demo/**`, `services/demo.ts`) los terminó el integrador. Ningún servicio queda en `not_implemented` (el código se retiró de `ErrorCode`).

### Oleada 3 — Pantallas por área (paralelo, 7 agentes)

Contratos previos: `Cuadra` completo, `app/data/hooks.ts`, `app/registry`, `ui`. Cada agente crea `src/features/<x>/**` y `src/i18n/es/<x>.ts`, nada más.

| Agente | Modelo | Features | Pantallas |
|---|---|---|---|
| **3A Captura** (pieza estrella) | Opus high | `capture` | P-06 con teclado numérico propio en móvil (monto primero, expresión `+`/`−`, chips de cuenta y categoría, avisos suaves en vivo, "Guardar y otro"), P-08, P-07 tabla con teclado (Tab/Enter), virtualizada, pegado desde Excel, total de control y diferencia en vivo |
| **3B Inicio y resumen** | Opus medium | `home`, `insights` | P-03 con tarjetas del registro (saldo grande con sparkline, entradas/salidas del mes como filtros, flujo mensual, cuentas en negativo); P-10 periodo + agrupación + medida + gráfica intercambiable, guardar como vista |
| **3C Libro** | Opus medium | `ledger`, `accounts` | P-04 (tarjetas de cuenta, orden por arrastre, archivadas), P-05/listado por día con subtotales, saldo corrido, acciones al deslizar (duplicar, anular), barra de filtros + vistas guardadas, P-09 hoja con historial, anular/restaurar lote |
| **3D Informes e historial** | Sonnet medium | `reports`, `audit` | P-11 resumido/detallado/personalizado, vista imprimible con CSS `@media print` (PDF vía imprimir), CSV (papaparse) y XLSX (write-excel-file); P-12 con filtros y exportación |
| **3E Espacios y bienvenida** | Sonnet medium | `workspaces`, `onboarding` | P-01, P-02 (aviso de responsabilidad, plantilla con vista previa, moneda, saldos iniciales, "Cargar datos de ejemplo") |
| **3F Configuración, respaldo e importación** | Sonnet medium | `settings`, `backup`, `import` | P-13 (campos: crear/ordenar/desactivar/borrar, opciones: renombrar/fusionar con vista previa del número afectado, cuentas, vistas), P-14/P-15 (respaldo con descarga o `showSaveFilePicker`, restaurar con confirmación, recordatorio, almacenamiento persistente sí/no), P-18 asistente CSV en 5 pasos |
| **3G Cáscara Tauri** | Sonnet medium | `src-tauri/**`, `src/data/tauri/**` | sección 7.3 |

**Cierre de la Oleada 3 (27 nov 2026).** Entregadas 13 features (`workspaces`, `onboarding`, `home`, `ledger`, `accounts`, `capture`, `insights`, `reports`, `audit`, `settings`, `backup`, `import`, `auth`); 3G (Tauri) no se hizo en esta oleada. Integración: un codificador de filtros compartido (`app/data/txFilterUrl.ts`), shell sin banco de pruebas, peticiones de las features atendidas en `app` y `core` (arreglo de `isBase64` con respaldos cifrados de varios MB, `optimizeDeps` de `read-excel-file`/`write-excel-file`, `AmountKeypad.hideKeys`, `Combobox` sincronizado con `value`, ajuste «Usar el teclado del sistema para montos»). Recorridos de punta a punta probados con Playwright a 390×844 y 1440×900 sin errores de consola. Desviaciones de cada feature respecto a DESIGN: ver los informes de la oleada; las más visibles son la composición del panel de Inicio (pizarra a todo el ancho + columnas 8/4), el Resumen de un gráfico + tabla (sin editor de bloques) y la captura en tabla con tipo y cuenta por lote.

### Oleada 4 — Integración y calidad

- **4A Integración** (Opus medium): datos de ejemplo en primer arranque, recorridos de punta a punta, arreglos de contratos.
- **4B E2E** (Sonnet medium): Playwright en 390×844 y 1440×900, claro y oscuro: crear espacio desde plantilla, registrar con teclado propio, captura en tabla con descuadre, transferencia, anular y restaurar, filtro guardado, resumen por categoría, informe a CSV, respaldo y restauración, importación CSV, segunda pestaña bloqueada.
- **4C Revisión adversarial** (Opus high): invariantes de la sección 4.1 buscando cómo romperlos desde la UI; accesibilidad (foco, contraste, objetivos de 44 px); rendimiento con el perfil colmado.

**Cierre de la Oleada 4 (27 nov 2026).** Integración, corrección y E2E en tres pasos.
- **Integración:** datos de ejemplo desde la bienvenida (los tres perfiles), arreglos de contratos entre áreas y cáscara Tauri real (ver 7.3).
- **Revisión adversarial y corrección:** doce áreas revisadas (núcleo, ui, shell, captura, inicio, movimientos, resumen, informes, espacios, ajustes, respaldo e importación, acceso), con un corrector por área para sus hallazgos. Los cambios de API y de rendimiento están en 3.9. Los más visibles:
  - el respaldo sale cifrado con la contraseña de la sesión cuando el acceso está protegido;
  - el parser de montos de la captura es el mismo `Money.parse` del núcleo («1,5» = 1.50 en es-DO);
  - un movimiento o lote de otro espacio no se abre bajo `/e/@otro`;
  - Lotes muestra el cuadre por fila y filtra los descuadrados;
  - el bloqueo se pinta encima de cualquier diálogo;
  - los atajos de una tecla se pueden apagar;
  - el bloque de entrada baja de 940 a 207 kB.
- **E2E:** Playwright en `e2e/` (`pnpm e2e`), contra la compilación de producción (`pnpm build && pnpm preview --port 4173`). Hay dos proyectos, móvil 390×844 (Pixel 7) y escritorio 1440×900, y cada prueba abre un perfil persistente nuevo con el Chromium de la caché (`e2e/fixtures.ts`). Los datos de ejemplo se cargan con el botón de la bienvenida, porque `window.__cuadra` no existe en producción; el perfil ya cargado se guarda en `node_modules/.cache/e2e-ejemplo` y vale para todas las tandas del mismo día con la misma compilación (`e2e/example.ts`).
  - `pnpm prueba` (`scripts/prueba.mjs`) elige los recorridos de un cambio: del archivo a las pantallas que lo usan, por los imports, y de ahí a los recorridos que abren esas direcciones. A lo que se llega tocando, el archivo lo dice con `// Pasa por: ruta, ruta`. `src/test/prueba.test.ts` falla si una pantalla se queda sin ninguno.
  - Los 17 casos: bienvenida → ejemplo → inicio con cifras; espacio desde plantilla con saldo inicial; salida con aritmética en el teclado propio; transferencia; captura en lote con descuadre aceptado; editar, anular y restaurar con historial; filtro y vista guardada; panel → barra → movimientos con el mismo total (solo escritorio); resumen por categoría; informe a CSV y XLSX con contenido verificado; respaldo cifrado y restauración; importar CSV; importar XLSX; guardar como plantilla y crear desde ella; contraseña → bloqueo → error → desbloqueo → recuperación con la clave; segunda pestaña bloqueada; arranque sin red.
  - Resultado: 33 pruebas y 1 omitida (el panel en móvil), en verde dos veces seguidas en unos 3,3 min con 4 trabajadores. La de plantilla tarda unos 6 s. Casi todas las demás tardan unos 20 s, y la mayor parte se va en cargar los datos de ejemplo con 4 pruebas a la vez. La de respaldo y restauración tarda unos 33 s en escritorio y alrededor de 1 min en móvil.
- **Puertas al cierre:** `pnpm lint` (tsc -b) sin errores; `pnpm test` con 980 pruebas en 88 archivos (las de rendimiento corren aparte y al final); `pnpm build` con un bloque de entrada de 208 kB (62 kB gzip) y 111 entradas de precache; `pnpm e2e` con 33 pruebas en verde.
- **Barrido final** (`node scripts/sweep.mjs`, contra el servidor de desarrollo): 49 rutas de los tres espacios de ejemplo y de un espacio vacío, a 390, 768 y 1440, en claro y oscuro. Son 294 visitas, sin errores de consola, sin claves i18n sin texto y sin desbordes horizontales.

### Oleada 5 — Publicación

Documentación (README, LICENSES con atribuciones), GitHub Pages (`base: './'`), binarios Tauri Linux si da tiempo. Android nativo llegó en la 0.2 (7.3).

### 7.3 Qué va en Tauri (escritorio y Android)

Solo lo que el navegador del sistema no da: SQLite nativo, el diálogo «Guardar como», el puente con otras IA y lo propio de cada plataforma. El binario de la ventana es `cuadra-app`; `cuadra` es el ayudante (3.21). Qué está probado y cómo se compila: [PLATAFORMAS.md](PLATAFORMAS.md).

```
src-tauri/
├── Cargo.toml               # rangos con "~": que cargo no suba a 3.0.0-alpha. rust-version = la mayor de las dependencias
├── tauri.conf.json          # app.cuadra.desktop, versión leída de package.json, CSP en cabecera
├── tauri.android.conf.json  # app.cuadra.android, Android 8 (API 26) o posterior
├── build.rs                 # declara los comandos: cada uno necesita permiso
├── capabilities/            # default (db_*, save_*), desktop (tema de la ventana), android (Atrás y salir)
├── icons/android-src/       # capas del icono adaptable; `pnpm tauri icon` genera los mipmap
├── puente/                  # crate cuadra-puente: el ayudante, el enlace y los archivos de los programas (3.21)
├── gen/android/             # proyecto de Gradle, versionado (manifest, MainActivity.kt, firma)
└── src/
    ├── main.rs              # llama a cuadra_lib::run()
    ├── lib.rs               # plugins, comandos, guardado y cierre del libro al salir
    ├── bridge.rs            # el lado de la app del puente con otras IA (3.21); solo escritorio
    ├── bin/cuadra.rs        # el ayudante: llama a cuadra_puente
    ├── db.rs                # conexión rusqlite única detrás de un Mutex, en app_data_dir()/cuadra-2.sqlite3
    ├── image.rs             # la imagen de un libro armado aparte: temporal, comprobación y ATTACH
    └── save.rs              # el archivo que se está guardando
```

Comandos (reciben el MISMO SQL que el núcleo envía al worker):

| Comando | Firma | Nota |
|---|---|---|
| `db_open` | `() -> DbInfo { sqlite_version, path, binary_ipc }` | abre o reutiliza la conexión; si el webview se recargó a mitad de una transacción, la deshace y suelta la imagen adjunta. Al abrir de nuevas borra las que dejara una app muerta a medias |
| `db_all` | `(sql, params?) -> Vec<JsonRow>` | parámetros JSON (posicionales o con nombre) → `rusqlite::types::Value`; BLOB en ida y vuelta |
| `db_run` | `(sql, params?) -> { changes }` | |
| `db_run_many` | `(sql, rows) -> { changes }` | sentencia preparada reutilizada, atómica |
| `db_run_series` | `(steps) -> { changes[] }` | sentencias distintas en orden, atómicas, en una sola ida (`runSeries` del puerto) |
| `db_exec` | `(sql)` | migraciones, `BEGIN IMMEDIATE`, `COMMIT`, `ROLLBACK` |
| `db_export` | `() -> bytes` | `VACUUM INTO` a un temporal y lectura (respuesta binaria cruda) |
| `db_close` | `()` | checkpoint del WAL y cierre |
| `db_image_begin` | `()` | temporal nuevo en la caché privada (nombre aleatorio, 0600); suelta el anterior |
| `db_image_chunk` | cuerpo: bytes, o `{ data: base64 }` | un trozo más de la imagen, en orden |
| `db_image_attach` | `(alias, len)` | comprueba largo, cabecera, versión del esquema y `quick_check`, y la adjunta de solo lectura |
| `db_image_detach` | `()` | desadjunta y borra |
| `save_begin` | `(name) -> destino \| null` | «Guardar como» nativo; null si se cancela |
| `save_chunk` | cuerpo: bytes | un trozo más, en orden |
| `save_end` / `save_cancel` | `()` | deja el archivo en su sitio, o abandona el temporal |

**La conexión.** WAL con `synchronous=FULL`, `foreign_keys=ON`, modo defensivo, `trusted_schema=OFF` y cero bases adjuntas: el SQL del webview no puede abrir ni escribir otros archivos (`db_export` abre ese límite solo mientras dura su `VACUUM INTO`, y `db_image_attach` solo para su `ATTACH`, con una ruta que elige Rust). Un entero que JavaScript redondearía es un error, no una cifra cambiada. En Unix la carpeta es 0700 y el libro 0600. Al salir se pasa el WAL y queda un solo archivo; si el proceso muere antes, el WAL se aplica al reabrir.

**La imagen de un libro** (`withAttachedImage` del puerto, como en la web). El núcleo copia las tablas con `INSERT … SELECT` en una transacción, así que instalar un ejemplo son unas pocas idas y no una por cada montón de filas. La imagen se adjunta `immutable=1`: solo se escribe en el libro, porque con WAL una transacción sobre dos archivos no es atómica entre ellos. En Unix el temporal se borra en cuanto SQLite lo tiene abierto. El escritorio manda sus bytes crudos; en Android el puente no lleva cuerpos binarios (Tauri los convierte en una lista JSON de casi cuatro letras por byte), así que van en base64 y a trozos de 512 KB.

**Guardar y abrir.** En escritorio se escribe en un temporal y se renombra, así un disco lleno no estropea el respaldo anterior. En Android el selector del sistema entrega un `content://` y Rust escribe a través de `tauri-plugin-fs` (sin permisos de archivos para el webview). Abrir usa el `<input type="file">` de siempre: los dos webviews muestran el selector nativo.

**Seguridad del webview.** La CSP va en `tauri.conf.json` (cabecera) además del `<meta>` de la compilación web; no permite red, marcos ni código en línea. Admite hilos propios (`worker-src 'self'`) y compilar WebAssembly (`'wasm-unsafe-eval'`), que es lo que piden los lectores de PDF y de QR y el que arma el ejemplo; nada de `unsafe-eval` ni de `blob:`. Las capacidades no incluyen `core:default`. El APK de publicación no pide permiso de INTERNET. En la app nativa no se registra el service worker: los archivos ya van en el ejecutable y una caché vieja taparía los nuevos.

Los errores de SQLite llegan con su código (`SqlError`) y los `RAISE` de los triggers con el código de dominio como mensaje (`DomainError`).

**Lado TypeScript.** `src/data/tauri/tauriDriver.ts` exporta `openTauriDriver()` y `saveFileDialog()`. Usa `createSerialDriver`, el mismo mutex y las mismas transacciones explícitas que el worker. `openDatabase()` lo elige con `'__TAURI_INTERNALS__' in window`; con Tauri detectado nunca cae a WASM. Las descargas pasan todas por `app/data/download.ts`: en el navegador es un enlace `download`, y en Tauri el arranque registra con `setNativeSaver` el guardado por trozos (`save_*`), que nunca lleva el archivo entero en memoria. `src/data/tauri/nativeShell.ts` cubre lo demás (Atrás, barras del sistema, texto compartido, impresión) y `src/app/native.ts` decide qué hacer con ello: Atrás cierra lo que esté encima, luego retrocede y al final sale; lo compartido abre `#/compartir`, la misma entrada que el `share_target` de la web. Un archivo se copia a la caché de la app y pasa por el puente en trozos de 512 KB.

**Compilar.** Siempre con `pnpm tauri build` o `pnpm tauri android build`. Un `cargo build --release` a secas no lleva la función `custom-protocol` y carga `devUrl` en lugar de la app incrustada.

---

## 8. Decisiones de arquitectura (ADR)

### ADR-1 · La lógica vive en TypeScript, no en Rust

**Contexto.** La especificación v2 decía "backend en Rust". El objetivo real es una demo web/PWA instalable en Android y un escritorio Windows/Linux, con una base que va a cambiar mucho.
**Decisión.** Núcleo de dominio en TS puro, probado con Vitest sobre `node:sqlite` (misma versión de SQLite que el WASM). Rust es una cáscara de 6 comandos SQL y diálogos.
**Por qué.** (1) La web/PWA no puede ejecutar Rust sin compilar el núcleo a WASM, lo que duplica la cadena de build y complica la depuración. (2) Un solo lenguaje para dominio y UI permite que la UI use `Money`, `recipes` y tipos sin puentes ni serialización. (3) Las pruebas del núcleo corren en milisegundos sin `cargo`. (4) El rendimiento lo da SQLite, no el lenguaje del servicio.
**Consecuencias.** Si mañana hace falta un núcleo nativo (Android sin WebView, servidor de sincronización), el contrato es el SQL + el formato de respaldo, ambos independientes de TS. La especificación v2 se cumple en espíritu: Rust + TS + SQLite.

### ADR-2 · Cuenta como estructura, fondo como dimensión

**Contexto.** La especificación dejaba abierto si un "libro" es un fondo o una cuenta (F-12, sección 12), con la variante de tener ambas cosas cuadrando entre sí.
**Decisión.** La **Cuenta** es la única estructura con saldo propio, `seq` y saldo inicial: dónde está el dinero (Caja, Banco, Tarjeta). **Fondo, centro de costo, categoría, contacto, método de pago** son campos de lista (dimensiones) con `role` opcional que da pistas a la UI.
**Por qué.** Una cuenta se cuadra contra algo físico (la gaveta, el estado del banco); un fondo no. Con dimensiones, el saldo por fondo es un `GROUP BY` (y siempre cuadra con el de cuentas porque es el mismo conjunto de filas), sin duplicar movimientos ni inventar "transferencias entre fondos". Un despacho contable usa centro de costo; una organización usa fondo; un negocio usa categoría y contacto. Ninguno necesita código propio.
**Consecuencias.** "Préstamo entre fondos" no es una transferencia sino dos movimientos o un campo; el informe por fondo agrupa por la dimensión `fund`. Saldo por contacto (quién me debe) sale de agrupar por `contact`; las cuentas por cobrar formales quedan fuera.

### ADR-3 · SQL en el núcleo detrás de un puerto asíncrono único

**Decisión.** Un `SqlDriver` asíncrono (`all/get/run/runMany/exec/transaction/exportBytes`) definido en `core/ports.ts`; el SQL de los servicios vive en el núcleo y es dialecto SQLite ≥ 3.45. Adaptadores: worker WASM (OPFS sahpool), `:memory:`+IndexedDB, `node:sqlite`, Tauri/rusqlite.
**Por qué.** Hay un solo motor en todas las plataformas, así que una capa de repositorios por adaptador solo añadiría código. Asíncrono porque el worker y `invoke` lo son; síncrono no aporta nada en Node.
**Consecuencias.** Los servicios son probables con el driver de Node sin mocks. Las consultas complejas (resumen, saldo corrido) usan SQL real con índices, no bucles en JS.

### ADR-4 · EAV tipado para los campos personalizables

**Decisión.** `transaction_field_values (transaction_id, field_id, value_text|number|date|option_id|bool)`.
**Por qué.** Ver 2.1: FK a opciones (renombrar y fusionar baratos, "nunca usado" lo responde el motor), selección única por clave primaria, índices por campo para agrupar, tipos verificados. Una columna JSON obligaría a `json_extract` sin índice y a validar en JS.
**Consecuencias.** Leer un movimiento con valores son dos consultas (o una con `json_group_object`); se resuelve en `core/sql/rows.ts`.

### ADR-5 · Nada se borra: anular, desactivar, historial solo-añadir y `seq` sin huecos

**Decisión.** Movimientos se anulan; campos y opciones se desactivan; vistas se ocultan; el historial solo crece (triggers). `seq` se reserva en la misma transacción que el `INSERT` y **la cuenta de un movimiento no se cambia** (la UI ofrece "Mover a otra cuenta" = anular + crear, enlazados en el historial).
**Por qué.** Es lo que pide la especificación (F-16, F-29, F-53, F-59) y lo que da confianza a un contador. Permitir cambiar de cuenta dejaría huecos en `seq` o exigiría renumerar.
**Consecuencias.** El único escape es el modo mantenimiento (3.20). El historial es honesto contra errores; contra quien altere el archivo por fuera, desde la 0.2 hay una cadena de hashes y códigos impresos (3.10), que delatan el cambio pero no lo impiden.

### ADR-6 · TanStack Query + eventos por tabla; zustand solo para la interfaz

**Decisión.** Las lecturas son consultas de TanStack Query con `meta.tables`; el núcleo emite `ChangeEvent` tras cada COMMIT y el proveedor invalida lo que dependa de esas tablas.
**Por qué.** Nadie invalida a mano y añadir una pantalla no exige conocer quién escribe qué. Ver 5.1.
**Consecuencias.** Invalidación algo gruesa (por tabla y espacio); con decenas de miles de filas locales es imperceptible.

### ADR-7 · Features que se registran solas

**Decisión.** Cada `src/features/<x>/index.ts` exporta un descriptor (`routes`, `nav`, `quickActions`, `homeCards`, `settingsSections`); el shell los descubre con `import.meta.glob`. Las features no se importan entre sí.
**Por qué.** Siete agentes en paralelo sin tocar un archivo común; añadir o quitar un módulo es crear o borrar una carpeta. Los módulos por espacio (`flag`) se apoyan en lo mismo.
**Consecuencias.** Lo compartido sube a `ui/domain` o `app/data`; la prueba de arquitectura lo vigila.

### ADR-8 · Respaldo como tablas en JSON versionado, dentro de un ZIP

**Decisión.** El respaldo es un ZIP con las fotos aparte y un JSON (`format`, `formatVersion`, `schemaVersion`, `checksum`, tablas como columnas + filas), no el archivo `.sqlite`.
**Por qué.** Es el mismo en web, escritorio y Android; se puede inspeccionar antes de restaurar (P-14 muestra qué contiene); permite importar un solo espacio con ids nuevos; se verifica al crearlo (F-84). El `.sqlite` crudo depende del adaptador (OPFS no expone un archivo descargable sin exportar).
**Consecuencias.** Las migraciones que cambien la forma de una tabla deben traer su *upgrader* de respaldo. `exportBytes()` se reserva para la copia de antes de migrar.

### ADR-9 · OPFS sahpool en worker con candado entre pestañas; nunca un segundo libro

**Decisión.** `opfs-sahpool` funciona sin COOP/COEP (GitHub Pages) pero admite una sola conexión. `navigator.locks.request('cuadra-2-db')` protege la apertura; la pestaña sin candado muestra "Cuadra está abierta en otra pestaña · Usar aquí" (BroadcastChannel → la otra pestaña hace `pauseVfs()` y suelta el candado). Sin OPFS: `:memory:` hidratado desde IndexedDB y volcado con espera de 500 ms tras cada transacción y en `visibilitychange`. Nunca `kvvfs`. Si el libro ya se guardó en OPFS (marca `cuadra-2.opfs` en localStorage) y no se deja abrir, se reintenta con un worker nuevo y, si sigue sin abrir, sale la pantalla de error: nunca un libro vacío. Si OPFS está vacío y hay un libro en IndexedDB, se copia a OPFS y el de IndexedDB queda como copia. Si hay libro en los dos y no son el mismo, se abre el que contiene al otro; si ninguno lo contiene, el de más historial. El otro queda entre las copias como «otro libro» y la app lo dice. Si no cabe la copia, no se toca ninguno. Una pestaña con cambios que no pudo guardar no cede el candado. `localStorage` recuerda que hubo un libro: si al volver no está, se avisa en vez de enseñar una libreta nueva como si nada.
**Por qué.** Probado en la verificación técnica: una segunda pestaña rompe el access handle y caer a otro almacenamiento crea datos divergentes.
**Consecuencias.** `navigator.storage.persist()` al arrancar y estado visible en Ajustes.

### ADR-10 · El sitio en la raíz, la app en `/app/`, y un service worker de relevo

**Contexto.** Hasta la 0.1 la app se publicaba en la raíz de Pages, con un service worker que atendía toda la raíz. Había enlaces `…/cuadra/#/…` repartidos, instalaciones y libros guardados.
**Decisión.** `pnpm build:pages` pone el sitio (`site/`, Astro) en la raíz de `dist-pages/` y la app en `app/`. El origen no cambia y el navegador guarda por origen, no por carpeta. **La 0.2 es otro programa que la 0.1** (24 de diciembre): sus datos llevan nombres propios (`.cuadra-2`, `cuadra-2-db`, `cuadra-2`, `cuadra-2.ui`; en el escritorio, `cuadra-2.sqlite3`), así que ninguna de las dos ve ni toca el libro de la otra, y no se pasa nada de una a otra. `pnpm build`, `pnpm dev` y Tauri siguen igual, con `base: './'`.

| Quién llega | Qué pasa |
|---|---|
| Enlace viejo `#/…` a la raíz | El único script de la portada (`site/src/lib/handoff.ts`) lo manda a `/app/#/…` |
| Instalación que abre la raíz | El mismo script, por `display-mode`. El `id` del manifest no cambia, así que el navegador puede actualizar `start_url` y `scope` |
| Navegador con el service worker viejo | Recibe en su misma dirección `sw.js` el de relevo (`scripts/pages/root-sw.js`) |

El relevo guarda la app nueva entera **antes** de activarse. Si la app vieja está abierta espera a que se pulse «Actualizar» o se cierre, para no cortar una anotación. Si solo hay abiertas otras páginas (`docs/`, `app/`), que el viejo contesta mal, se activa enseguida y las reabre. Cuando la app nueva tiene su propio service worker lo avisa (`src/app/pwa.ts`) y el relevo suelta su copia.
**Consecuencias.** El relevo se queda instalado, casi vacío, en quien venía de la 0.1: sin él, una instalación que aún apunte a la raíz no abriría sin conexión. No se puede borrar `sw.js` de la raíz ni cambiar el `id` del manifest. Con la app vieja abierta en una pestaña, otra pestaña en `/app/` sale en blanco hasta que la primera se actualice o se cierre. `e2e/publicado.spec.ts` comprueba la portada, los enlaces viejos y la instalación que abre la raíz; el paso desde el service worker de la 0.1 ya no tiene prueba.
