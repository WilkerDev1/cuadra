# DESIGN.md

Cómo se ve, se mueve y habla Cuadra. Con este documento y la galería (`#/_ui`, solo en desarrollo) se construye cualquier pantalla. Si el código y este documento discrepan, gana el código y se corrige el documento.

La base es **Material 3 Expressive**: color por papeles, formas grandes, tipografía con énfasis, resortes. La voz es de Cuadra y no se negocia: **bosque** (la pieza que manda), **lima** (el resaltador y la única acción principal), **doble raya** (un total), **sello** (algo cuadró) y **tachado** (algo se anuló).

## 1. Principios

1. **La cifra manda.** Cada pantalla tiene una cifra o una tarea protagonista. Lo demás se subordina.
2. **Una acción principal por pantalla.** El lima de una página ya es «Anotar», y lo pone el marco: la principal de la página va en bosque (`filled`). En una hoja o un diálogo, la principal va en lima (`primary`).
3. **El nombre basta.** Título, etiqueta, dato. Sin subtítulos, sin párrafos de ayuda, sin explicar lo que se ve.
4. **Tono, no cajas.** Los grupos se separan con aire y con el tono de `--card` sobre `--page`. Sin bordes, sin sombras, sin tarjetas dentro de tarjetas.
5. **Nada desaparece.** Anular tacha; archivar apaga. Siempre queda y siempre se puede deshacer.
6. **El color nunca va solo.** Entrada, salida y transferencia llevan signo, icono o palabra.
7. **Dos toques como mucho** desde cualquier sitio hasta cualquier pantalla.

## 2. Tokens

Están en `src/ui/tokens.css`. Los colores y los resortes los genera `pnpm tokens` (`scripts/gen-tokens.ts`, HCT desde las semillas de la marca): no se editan a mano. Las pruebas comprueban contraste, reproducibilidad y nombres. **Nunca escribas un color, una medida, una sombra o una duración sueltos.** Si falta un token, se añade allí.

### 2.1 Color

Cada fondo tiene su color de texto: `--c-X` lleva `--c-on-X`, y `--c-X-container` lleva `--c-on-X-container`. No los mezcles.

| Para | Fondo | Texto |
|---|---|---|
| Página | `--page` | `--c-on-surface`; secundario, `--c-on-surface-variant` |
| Grupo, lista, tarjeta | `--card` | igual |
| Zona secundaria, hoja, menú | `--c-surface-container-low` … `-highest` | igual |
| Lo elegido | `--c-secondary-container` | `--c-on-secondary-container` |
| Acción fuerte sin lima, opción activa | `--c-primary` | `--c-on-primary` |
| «Anotar», acción principal de una hoja, resaltador | `--c-highlight` | `--c-on-highlight` |
| Pieza protagonista | `--c-forest` | `--c-on-forest`, `--c-on-forest-variant` |
| Entró / salió / transferencia | `--c-in-container`, `--c-out-container`, `--c-transfer-container` | su `on-` |
| Aviso / error | `--c-warn-container`, `--c-error-container` | su `on-` |

- `--c-in`, `--c-out`, `--c-transfer` y `--c-warn` son para texto, iconos y gráficas sobre página o tarjeta.
- `--c-highlight` es **solo relleno**: nunca texto, nunca borde, nunca gráfica. En Buscar es el trazo bajo lo que coincide (`<mark>`), y ahí no hay otro lima.
- Bordes: `--c-outline` en campos; `--c-outline-variant` en separadores dentro de una tabla. Nada más lleva borde.
- `--tint-1…8` (y `-container`) distinguen espacios y opciones de lista. No significan nada más.
- El tema sale de `light-dark()`: no escribas reglas para el oscuro.

### 2.2 Tipografía

Una familia, **Radio Canada Variable** (cifras tabulares, ancho variable). Siempre `font: var(--type-…)`, nunca `font-size` ni `font-weight` sueltos.

| Papel | Token | Clase |
|---|---|---|
| Título de pantalla | `--type-headline-md-em` | `PageHeader` |
| Título de sección (`h2`) | `--type-title-lg` | `t-title-lg` |
| Título de tarjeta o fila | `--type-title-md` | `t-title` |
| Texto | `--type-body-lg` / `-md` | `t-body`, `t-body-sm` |
| Dato secundario | `--type-body-sm` | `t-meta` |
| Etiqueta de control | `--type-label-lg` | `t-label` |
| Mínimo legible | `--type-label-sm` (12 px) | |

Cada uno tiene su variante enfatizada `-em` para lo elegido o lo que manda. Las cifras de dinero **no usan esta escala**: usan `AmountText`.

### 2.3 Forma, elevación, estados

- Forma: `--shape-xs` 4 · `sm` 8 · `md` 12 · `lg` 16 · `lg-inc` 20 · `xl` 28 · `xl-inc` 32 · `xxl` 48 · `full`. Tarjeta y hoja `xl`; grupo de lista `lg-inc` por fuera y `xs` por dentro; botón y chip, los pone el componente.
- Elevación: `--elev-2` a `--elev-4` solo para lo que **flota** (menú, hoja, aviso, FAB). Lo apoyado en la página no lleva sombra.
- Estados: capa del color del texto (`--state-hover`, `-focus`, `-press`). En un control propio basta la clase `ui-state`.

### 2.4 Medidas

- Espacio `--s-1`…`--s-16` (base 4). Margen lateral `--gutter`; entre grupos `--section-gap`.
- Toque mínimo `--touch` (48 px). Alturas: `--ctl-h`, `--ctl-h-sm`, `--ctl-h-lg`, `--row-h`, `--row-h-dense`. Con ratón se compactan solas: usa el token, no el número.
- Anchos: `--content-max` (página), `--form-max` (formularios y ajustes).
- Publicadas por el marco: `--sticky-top` (para lo pegado arriba), `--toolbar-bottom` (para una barra de acciones flotante).

### 2.5 Tamaños de pantalla

Container queries sobre `page`, en rem: `@container page (width >= 37.5rem)`. Con la letra normal: compacta < 600 px · media 600 (37.5rem) · expandida 1024 (64rem) · amplia 1280 (80rem, panel de detalle fijo). En rem porque las columnas también lo están: con la letra al 200 %, una pantalla de 1440 px se arma como una de 720. En JavaScript, `useBreakpoint()`; para saber si algo cabe en su sitio, con un panel abierto o la letra grande, `useRoom(rem)`. Diseña primero a 360 y comprueba a 390, 820, 1440×900 y 1920.

### 2.6 Nombres viejos

Los de la 0.1 siguen funcionando como alias y **están obsoletos**: al tocar una pantalla se cambian.

| Viejo | Nuevo |
|---|---|
| `--bg` · `--surface` · `--surface-2` · `--sunken` | `--page` · `--card` · `--c-surface-container-high` · `-highest` |
| `--ink` · `--ink-2`, `--ink-3` | `--c-on-surface` · `--c-on-surface-variant` |
| `--rule` · `--rule-strong`, `--control` | `--c-outline-variant` · `--c-outline` |
| `--forest`, `--on-forest`, `--on-forest-2` | `--c-forest`, `--c-on-forest`, `--c-on-forest-variant` |
| `--lime`, `--on-lime`, `--accent-ink` | `--c-highlight`, `--c-on-highlight`, `--c-primary` |
| `--in`, `--out`, `--xfer`, `--warn-ink` y sus `-wash` | `--c-in`, `--c-out`, `--c-transfer`, `--c-warn` y sus `-container` (con su `on-`) |
| `--t-*`, `--lh-*`, `--w-*` | `font: var(--type-…)` |
| `--r-1` · `--r-2` · `--r-3` · `--r-pill` | `--shape-md` · `-lg-inc` · `-xl` · `-full` |
| `--sh-*` | `--elev-*` o nada |
| `--fila`, `--fila-densa`, `--target`, `--key` | `--row-h`, `--row-h-dense`, `--touch`, `--key-h` |
| `--d-*`, `--ease-*` | `--motion-…` (§6) |

## 3. Un componente por función

Todo sale de `src/ui`. Si existe aquí, no lo escribas en tu feature. Las propiedades están comentadas en el código y cada estado se ve en la galería.

| Necesitas | Usa | Regla |
|---|---|---|
| Título de la pantalla | `PageHeader` | Siempre, también con pestañas (§5). Dos acciones como mucho; el resto a un `Menu` |
| El título es también un menú: lo que se está viendo y lo que se puede ver en su lugar | `PageHeader titleMenu` | Las vistas guardadas de Movimientos. En el teléfono va en la fila del título, que la pinta el marco |
| Crear algo desde la pantalla | `PageHeader create` | Una cosa por pantalla: «Nuevo fijo». En ancho flota en la esquina; en el teléfono, su icono al final de la fila del título. Sus hermanas, en `more`. Con `at: 'title'`, en ancho va en la línea del título: donde la esquina taparía lo que se mira (Deudas, Facturas, Sanes). Si se hace a diario (fiar), no flota: `SplitButton` junto a buscar, y solo ahí |
| La cifra protagonista | `HeroAmount` | Una por pantalla. Lleva el resaltador |
| Cuántas cosas quedan por resolver en una pantalla que se vacía | `CountHead` | La cifra y lo que se hace con ellas («por revisar»), y debajo, si hace falta, las fichas para quedarse con una clase. No es dinero: eso es `HeroAmount`. La usan Señales y Preguntas |
| Cualquier otra cifra | `AmountText` | Nunca formatees dinero a mano. `row` en filas, `table` en tablas, `m` en fichas |
| Entró y salió | `InOut` | `pressed` si filtra la lista de abajo |
| Una cifra y de qué está hecha: lo que te deben, por cuándo y de quién | `SumBand`, y dos a la par en `SumBands` | Ver §4 «Cabecera que cuenta» |
| Lo que viene, cada cosa con su día | `Agenda` | La fecha delante. Es lo que va en `RestPanel` |
| Un total | `Total` | `double` cierra; `single` subtotal |
| Movimientos | `MovementRow` dentro de `ListGroup` por día | |
| Qué días pasa algo y cuánto pesa cada uno | `DayStrip` | Ver §4 «Los días en fila» |
| Un año del libro: cuánto quedó cada mes y cuál está cerrado | `YearStrip` | Ver §4 «El año en frascos». Solo en Cierres |
| Probar cuánto, viendo cómo cambia el resultado | `Slider` | Montos que se dicen (500, 1,000, 1,500), no una escala al centavo. `notch` marca dónde se está hoy. `says`, obligatorio, dice el punto y su resultado. Para una cifra exacta, un campo |
| Cuánto entró y salió cada día de un periodo, para filtrar con él | `RhythmBars` | Ver §4 «El pulso» |
| De qué cuenta a qué cuenta o persona fue el dinero | `MoneyPath` | En la ficha. Con un nombre largo, uno debajo del otro: no se corta |
| Una lista de personas, cuentas o deudas, con su cifra | `WideRow` | Ver §4 «Fila ancha» |
| Cualquier otra lista | `List` + `ListItem` | Ajustes, cuentas, lotes, resultados. `chevron` si lleva a otra pantalla; `wrap` si el nombre comparte la fila con un botón y no puede cortarse. Con cifra y botón, `stacked`: en estrecho el botón baja bajo la cifra. Con cifra al lado, el nombre no se parte ni se queda en «…»: si no cabe, toma el renglón entero y la cifra baja; con un botón debajo, tampoco se corta la segunda línea. Lo hace la fila sola. `extra` para lo que cambió o un motivo: debajo en estrecho, en su columna en ancho. `expanded` si al tocarla despliega otras filas |
| Una lista que puede traer miles dentro de una página | `LongList` | Hasta 60 filas es una `List`; con más, solo pinta lo que se ve. No sirve dentro de una hoja |
| Una lista larga por días | `useVirtualDays` (`app/state`) | Pinta solo lo que se ve y deja pegado el día que toca. La usan Movimientos e Historial |
| Muchas columnas (≥ 1024 px) | `Table` | En estrecho, `List`. `rowProps` para arrastrar una fila o marcarla. Con `sortBy` en la columna, tocar su cabecera ordena: la pantalla guarda el `sort` y pasa las filas por `sortRows` |
| Acción principal de una hoja, un diálogo o una pantalla sin marco | `Button variant="primary"` (lima) | Una. En formularios, `size="lg"` y a todo el ancho en móvil |
| Acción principal de una página | `Button variant="filled"` (bosque) | Una como mucho |
| Acción normal / de poco peso | `secondary` / `ghost` | |
| Anular, borrar | `danger`, tras un `Dialog variant="destructive"` | |
| Acción con variantes | `SplitButton` | |
| Exportar, imprimir, compartir | `ExportButton` (`app/data/ExportButton`) | Siempre este. Recuerda el último formato. Con `bare`, un solo icono con todos los formatos, para la línea del título en estrecho. Un archivo suelto, `saveFileOrWarn` de `app/data/download` |
| Acción solo con icono | `IconButton` | Únicamente iconos conocidos; `label` obligatorio |
| Más de dos acciones | `Menu` | |
| Contestar una pregunta que ocupa la pantalla | `ChoiceTiles` | No dentro de un formulario. Con `picture`, el dibujo dice lo que pasa y la etiqueta lo nombra: en Conexiones, tres renglones del libro y lo que esa IA les hace |
| Primera vez de una pantalla | `Start` (`src/app/registry/start.tsx`) | La pantalla en blanco, que se toca, y piezas que abren el formulario ya empezado. Receta en §4, «Vacío» |
| Hasta tres cosas | `Pieces`, `Piece` | Cada una en grande, con su dibujo y sus acciones; desde la cuarta, `List` o `Table` |
| Renglones de libreta, escritos o en blanco | `LeafRows` | Con su columna para el dinero |
| De qué es algo: un propósito, un servicio | `TintMark` | Icono o letra sobre una de las ocho tintas. El nombre, siempre al lado. Si es una cosa del libro (un fijo, una deuda, una factura), su icono y su tinta salen de `thingMark` (`app/registry/marks`) |
| De qué es una categoría | `CategoryMark` | Su icono sobre su color, el mismo en toda la app: en Anotar, en los selectores, a la cabeza de cada movimiento, en Presupuesto, Resumen y Ajustes. Sale de `categoryLook`: el nombre manda, después la clave de su plantilla y, si no se reconoce, su inicial. El color guardado siempre gana. Donde solo hay un id, `CategoryIcon` y `optionMark` (`app/data/categories`). Cuadrado blando; las personas van en círculo |
| Qué cambió: antes y después | `ChangeLines` (`app/record`) | Lo de antes tachado, flecha, lo de ahora. Igual en la ficha y en Historial |
| Probar una cantidad y ver qué pasa | `Slider` | Al lado, lo que da, escrito y en `valueText`. No guarda nada. Para anotar una cantidad exacta, `MoneyInput` |
| Rellenar o elegir un dato | La pieza de su dato | Ver «Qué pieza para cada dato», aquí abajo |
| Filtros activos | `FilterChips`, `PeriodPicker` | |
| Etiqueta pequeña | `Chip variant="info"` | |
| Formulario o detalle | Ruta con `presentation: 'sheet'` | El marco pone hoja en móvil y panel en ancho. El formulario se arma como dice §4 «Formulario» |
| Pregunta o confirmación | `Dialog` | El título nombra la consecuencia |
| Resultado de una acción | `useToast` | Con «Deshacer» si se puede |
| Algo que la persona debe resolver | `Banner` | Uno por pantalla |
| Explicación imprescindible | `InfoTip` | Una frase |
| Filtro sin resultados, o todo al día | `EmptyState` | Una línea y la salida; con `kind="clear"`, la buena noticia |
| Espera corta / con avance | `Skeleton`, `LoadingIndicator` / `Progress` | |
| Algo que otro propone y todavía no está en el libro | `PencilCard` con `PencilEntry`, o `PencilRows` con `PencilRow` si son varias | Ver §4 «A lápiz». Si es de una IA, `ProposalCard` (`app/proposals`), que solo pide la propuesta |
| Marcar filas | `useSelection`, y `mark={selection.mark(id)}` en la fila | Ver §4 «Marcar» |
| Acciones sobre lo marcado | `SelectionBar` | Con la suma. Dos o tres a la vista, el resto en `more` |
| Teclado de una lista | `useListKeys` | `data-row` en cada fila (`rowId` lo pone). Con `accept`, las flechas recorren y `Enter` pulsa el botón de cada fila |
| Cambiar un dato sin abrir el formulario | `EditableField` (`app/data`), que es `EditableValue` con aviso y «Deshacer» | Esc deshace; Enter, Tab o salir guardan |
| La ficha de algo | `Detail` + `DetailData` + `Related` + `DetailHistory` | Ver §4 «Detalle» |
| Tarea larga con pasos | Ruta con `presentation: 'task'`, `useTask` y `TaskFrame` | Ver §4 «Tarea» |
| Bloque destacado | `Card` | `forest` una por pantalla. Nunca dentro de otra |
| Un espacio | `SpaceMark` | |
| La marca | `Wordmark` | |
| Dos cuentas dieron lo mismo, o algo se anuló | `Stamp` | Nunca para «listo» ni «guardado» |
| Se está comprobando y luego coincide | `StampSlot` | El sello ocupa el sitio del indicador |
| Algo terminó y no había qué comparar | `DoneMark` | El texto de al lado dice qué |
| Tipo de movimiento, cuenta | `KindBadge`, `AccountChip` | |
| Cuánto va de un tope o de una meta | `Meter` | `pending` es lo que ya tiene dueño. La cifra siempre al lado, escrita |
| Lo que casi nunca hace falta | `Disclosure` | «Más» en un formulario, «Historial» en una ficha |
| Gráficas | `Bars`, `Line`, `Ladder`, `Sparkline` | |
| De qué está hecha una cifra y cómo cambió | `Strata` | Una columna por mes, una capa por cosa; la última desemboca en sus renglones. Ver §4 «Cifra que se abre» |
| De dónde vino y a dónde fue | `River` | Lo que entró a la izquierda, en qué se fue a la derecha y lo que quedó. Los renglones son los mismos |
| Una sola cosa mes a mes, para tocar | `Steps` | Se toca un mes y es el que se mira. Lo negativo cuelga de la línea. Con sitio, la columna ancha lleva su cifra entera; en estrecho el mismo dato son renglones, con lo que faltó en ámbar. Nunca las dos cosas a la vez |
| Cómo se fue juntando un mes, contra el anterior | `Road` | Con flechas o el dedo, el día elegido dice las dos cifras |
| Dos sumas que tienen que dar lo mismo | `TwoSides` | Una sobre otra y a la misma escala: si cuadra, acaban en el mismo sitio. Lo que resta va en el otro lado. La cifra que se vino a mirar, en lima; lo que falta, en ámbar |
| Un dibujo de un vistazo, dentro de una ficha | `MonthBars` con `glance`, `Trend` | Sin ejes ni tabla: llenan el alto que les den. Una columna en color, las demás apagadas; señalar una dice su monto |
| Un año mes a mes, en una ficha | `MonthBars` | Con el color de quien es (`tint`). El mes de hoy va lleno: no ha terminado |
| Saldo de aquí a unas semanas | `Projection` | Marca el día más bajo; su cifra la dice la pantalla. Con flechas o el dedo, el día elegido lleva la suya. `marks` pone una cara en los escalones que más pesan. Con `tone="forest"` es el fondo de la losa, y sus números los da la pantalla como tabla (`?vista=tabla`) |

`Fab` no se usa en una pantalla: la lima es solo de «Anotar» y la pone el marco; la de crear, del color de la app, sale de `PageHeader create`. Nunca están las dos en la misma esquina: en ancho «Anotar» vive en el riel.

Obsoletos, con el mismo comportamiento hasta que se migren: `Segmented` → `ButtonGroup`; `ListRow` → `ListItem`; `LedgerList` → `List`; `LedgerDay` → `ListGroup`; `.meta`, `.small`, `.ink-2` → `.t-meta`, `.t-body-sm`.

### 3.1 Qué pieza para cada dato

Un campo es un trozo de papel con su rótulo dentro. **Donde hay renglón, se escribe; donde hay flecha, se elige; donde hay candado, no se toca y dice por qué.** Todo va en un `Field`, y los `Field` en un `FieldGroup`.

| El dato | La pieza | Lo que hay que saber |
|---|---|---|
| Texto corto | `Input` | El `placeholder` es un ejemplo o nada: nunca repite el rótulo |
| Texto que se repite: un concepto | `Combobox text onText` | Lo escrito vale tal cual, y además sugiere |
| Texto largo | `Textarea` | Papel rayado que crece |
| Teléfono, correo, RNC o cédula | `Input type="tel"`, `type="email"`, `format="taxId"` | Se ordenan solos y dicen qué les falta. Avisan, no impiden guardar |
| Contraseña | `Input type="password"` | Trae su ojo para verla mientras se escribe; no se pone otro |
| Dinero | `MoneyInput` (`app/data`). Si es la única cifra y hay teclado de montos, `AmountKeypad` | Entiende «1500+250» |
| Fecha de algo que se anota | `DateField posting` | Lo de un periodo cerrado sale con candado |
| Fecha por venir | `DateField future="ok"`, con `min` si va después de otra | Los atajos van hacia delante |
| Fecha que puede faltar | `clearable` | Vacía se lee «Sin fecha» |
| Una de 2 a 4, cortas | `ButtonGroup` | Todas a la vista. No para navegar |
| Una de pocas y fijas | `Select` | Con 8 o más trae buscador |
| Lo que se cuenta: un día del mes | `Select columns={7}` | Rejilla como un calendario, sin buscador. `short` es lo que dice la casilla |
| Varias de una tira fija: días de la semana, números de un san | `ToggleGrid` | Casillas iguales que se encienden. Con Tab se entra una vez; las flechas se mueven |
| Una cuenta | `AccountPicker` (`app/data/pickers`) | Con su saldo, y crea |
| Una persona, una categoría, otra lista del espacio | `OptionPicker` (`app/data/pickers`) | Por uso, con su color, y crea en el campo |
| Las de siempre, a un toque | `Shelf` | Siete categorías con su icono, o tres cuentas con su saldo (`shape="row"`). La elegida se llena entera; la última pieza abre la lista completa |
| Un día de esta semana | `DayShelf` | Los siete últimos, a un toque; el calendario, detrás de «Otro día» |
| Una persona, cuando es la primera pregunta | `Combobox layout="inline" featured={4}` | Las de siempre en grande, con lo que deben. Elegida, `PersonLine` |
| Una que se reconoce mejor viéndola | Cada opción dibujada: `NewFieldDialog`, `ReportList` | Un dibujo hecho con sus datos, no un icono |
| Sí o no | `Switch` si vale al momento; `Checkbox` si se guarda con lo demás | Van en el `FieldGroup`, sin `Field` |
| Varios textos | `TextList` | Enter añade, pegar varias líneas también |
| Varias filas con lo mismo | `EditableRows` con `blank` | El renglón en blanco sustituye al botón «Añadir». `keep`, la fila que no se quita |
| Lo que no se puede cambiar | `Field lock="Mes cerrado hasta el 30 nov"` | El porqué, siempre |
| Lo que calcula la app | Texto o `AmountText`, fuera de un `Field` | Nunca un campo de solo lectura |
| Cualquiera, en una fila de filtros | `Select` y `DateField` con `size="chip"` y `aria-label` | Sin `Field`. Elegido, se entinta |
| Un campo propio del espacio | `FieldInput` | Elige la pieza por su tipo |

Del `Field`: `lead`, el protagonista; `half`, media fila; `aside`, un dato breve junto al rótulo («opcional») o la acción sobre el campo (`FieldAction`: «Dividir»); `help`, si sin ella se equivocarían; `error`, con qué hacer. El `id` va en el `Field`, no en el control, o el control se queda sin nombre. `FieldGroup row` pone en fila lo que vale para todo un lote.

**Iconos:** Lucide, trazo por defecto, `--icon-row` en filas y botones, `--icon-nav` en la navegación. Un icono significa una sola cosa en toda la app.

## 4. Patrones de pantalla

El marco pone margen, ancho y aire arriba y abajo: la página empieza en `PageHeader` y apila grupos con `gap: var(--section-gap)`. No pongas `padding` lateral en la raíz de la página. Las páginas de la raíz (`scope: 'root'`) sí traen su margen: `var(--s-4) var(--gutter)`.

**Antes del primer dato, una fila de controles como mucho.** Quien abre una pantalla viene a ver algo, no sus botones. Cada control tiene su sitio según para qué sirve:

| Para qué | En el teléfono | En ancho | Cómo |
|---|---|---|---|
| Crea algo: un fijo, una cuenta, una factura | Su icono, al final de la fila del título | Flota en la esquina de abajo a la derecha, o en la línea del título si ahí taparía algo (`at: 'title'`) | `PageHeader create` |
| Hace algo con la pantalla entera: exportar, ordenar | En la barra de arriba, solo con su icono. Dos como mucho | A la derecha del título o de las pestañas | `PageHeader actions` |
| Lo mismo, pero se usa poco: guardar vista, configurar, duplicar | Dentro de ⋯ | Dentro de ⋯ | `Menu` en `actions` |
| Cambia lo que se ve: mes, filtros, alcance | En la página, una sola fila que se desliza y no se parte | Igual | `PageHeader tools` o la fila de filtros |
| Cambia solo una pieza: tipo de gráfico, orden de una lista | En esa pieza, no en la cabecera | Igual | |
| Es la tarea principal de la pantalla y se hace a diario: cobrar | Con su nombre, al lado de lo que cambia | Igual | `Button` |

Los nombres de las pestañas tienen todo el ancho: un botón al lado las tapa en cuanto se abre el panel.

Un botón que solo sirve cuando algo cambió («Guardar») sale cuando cambia. `node scripts/tour.mjs` avisa de la pantalla que se pasa: más de una fila, más del 15 % del alto o un grupo partido en dos.

**Lista.** `PageHeader` → filtros en una fila que se desliza → totales si los hay → `ListGroup` por día o `List`. En esa fila van el mes, los filtros, buscar en la lista y las vistas guardadas; a lo ancho sube junto al título, y en el teléfono, buscar es un icono que ocupa la fila mientras se escribe. Un monto o una fecha escritos al buscar salen cada uno en su ficha, que se quita sola; una fecha de fuera del periodo lo pone en «Todo», a la vista, y al quitarla vuelve. Tocar abre el detalle; deslizar o ⋯ da las acciones. Más de cien filas, virtualiza y pasa `place`.

**Buscar.** Llega a cualquier cosa del libro, y lo que sale se reconoce sin leerlo: cada resultado se pinta con las piezas de su pantalla.

- **Nace de su botón**, con la lupa en el mismo punto. Hasta que llega lo nuevo se queda lo anterior.
- **Mide lo que lleva:** crece en cuanto hace falta y encoge una vez, al parar de escribir. Ni en cada letra ni al ir de una fila a otra.
- **Sin escribir:** «Lo último» y «Lo que más mueves». Libro nuevo: las maneras de anotar. Sin espacio abierto: los espacios.
- **Al escribir:** primero lo que se llama justo así, luego tres de cada clase y «Ver los 352». Los espacios van en su grupo. «En la app», detrás de todo, es solo para pantallas y ajustes, con icono sin tinta; lo que coincide solo por otra palabra dice por cuál.
- **Desde 1024**, al lado de la lista va la ficha de lo marcado: qué es, cuánto, qué se hace y, al pie, **sus datos dibujados**. Uno por clase: las últimas veces de un movimiento o de un fijo, los meses de una categoría, el saldo de una cuenta, de una deuda o de una persona, cuánto va de un apartado o de un san. Sin título ni leyenda; señalar una parte dice su monto. Las columnas son `MonthBars` con `glance`; las de una persona van con su color (`personTint`), como su cara y su año en Personas. Llega el último, en un sitio que ya tenía. Sin nada que dibujar, la ficha es más baja, no más vacía. Más estrecho, esa pieza la lleva solo lo que se llama justo así, y con dibujo cuando no hay nada más debajo. El saldo de una cuenta que cambió más de 40 veces se dibuja por semanas, con hoy al final. De color, las personas y lo que tiene cifra propia; lo demás, neutro.
- **Lo que se hace** con cada cosa: cada botón se llama como en su ficha y solo sale si allí saldría (ni «Editar» en un saldo inicial o en un periodo cerrado). La primera es la que más se usa: en una tarjeta, «Pagar»; en una persona sin nada pendiente con la que casi todo es al contado, «Anotar» con ella puesta. A un proveedor (lo es por su ficha, o sin ella porque casi todo es compra) no se le fía: se le queda debiendo. «Pagado», «Llegó» o «Hecho» en un fijo sale solo si toca una sola fecha, de este mes y de monto sabido; si no, «Abrir». Dos toques son uno.
- **Lo marcado** (donde está Enter) lleva un tono neutro, no el verde de lo elegido. Solo hay algo marcado si hay teclado.
- **En el teléfono** ocupa la pantalla y las fichas para quedarse con una clase van al pie, junto al pulgar. Salen solo si algo se queda sin enseñar; la elegida se queda a la vista aunque no tenga nada, con «Buscar en todo». Atrás cierra.
- **Nada encontrado** no es un callejón: lo mismo sin el trozo que sobra, anotarlo, y lo que más se mueve.

**El pulso.** `RhythmBars` es la cabecera de Movimientos: por cada día, lo que entró hacia arriba y lo que salió hacia abajo. Tocar un día o estirar un tramo filtra la lista; el tramo no cambia el periodo, y con ‹ › se corrige sin arrastrar. La altura va por raíz cuadrada para que un gasto pequeño se vea al lado de un sueldo: enseña el ritmo, no mide, y por eso la cifra va siempre escrita. Pasado mes y medio, cada barra es una semana; después, un mes o un año (`cuadra.rhythm`). Tocar «Entró» o «Salió» deja ese lado y apaga el otro, sin ponerlo a cero.

**El día es un capítulo.** En Movimientos, cada día lleva su número, su nombre y lo que entró y salió; con sitio, la fecha va en el margen. La fila corre (`MovementRow flow`): la cara y la cifra mandan, y el concepto pasa por debajo de la cifra en vez de cortarse. El símbolo de la moneda se dice arriba, una vez. La categoría no se repite si el concepto ya la dice. El título de la pantalla es la vista guardada que está puesta, y al tocarlo se cambia.

**Detalle.** Ruta `sheet` y `Detail`, igual para un movimiento, una persona, una factura o una deuda: qué es, cifra (`AmountText size="l"`), nombre, fecha, dos o tres acciones y ⋯, datos, relacionado, historial. Con `face`, la de una persona o un negocio: la cara y el nombre arriba y la cifra debajo. Los campos vacíos no se enseñan; si faltan varios, una sola línea los ofrece («Añadir teléfono, cédula o correo»). En un movimiento, el título dice qué es (Entrada, Salida, Transferencia), la cara es la de su categoría, y la cuenta y la persona van en `MoneyPath`, no otra vez en los datos. Un dato que lleva a algún sitio es un enlace en toda la fila (`href`). `Related` recibe los datos hechos y sabe a dónde va cada cosa (`app/registry/entities`); lo que todavía no tiene pantalla se enseña sin enlace.

**Cabecera que cuenta.** Lo que la pantalla sabe, dibujado con sus datos: `SumBand` es una cifra, una banda repartida y, debajo, cada parte con su nombre y su suma. **El color dice cuánto urge** (`late`, `now`, `next`, y rayado `open`, lo que no tiene fecha) y **la marca dice de quién es**; no se cruzan. `note` nombra la mayor parte solo si de verdad pesa (más de un tercio) y lleva a su ficha. Tocar la cifra o una parte filtra la lista, y **las filas que quedan suman esa cifra**; tocar otra vez lo quita. En el teléfono las partes salen al tocar su cifra. Lo que no se distinguiría en la banda va junto y sin marca. Las partes llegan sumadas del núcleo. Lo que va a plazos se parte: la próxima cuota, en su día; las demás, en `plan`. Si la pantalla tiene un dibujo que cuenta más que la banda, va en `drawing`: en Facturas, los días que lleva esperando cada papel frente a lo que suelen tardar en pagar. El dibujo repite lo que dicen las cifras o la lista, así que el lector se lo salta. **Un color que no se explica solo lleva su muestra al lado del nombre que ya está escrito** (`swatch`), no una frase aparte. Una parte sin `tone` va sin muestra: su nombre basta.

**La pregunta es una conversación.** Se pregunta en cualquier libro menos en el de la casa (`useAsks`): desde el ⋯ de la ficha o marcando varios movimientos; la ficha solo abre la sección «Preguntas» cuando ya hay alguna. En Preguntas, cada tarjeta junta el movimiento (un enlace a su ficha; más de tres, «Ver 2 más»), lo que se preguntó, a la izquierda, y lo que se contestó, a la derecha, y se responde ahí mismo: las categorías de siempre en un `Shelf`, el campo y la foto. Una sola está abierta a la vez; las demás enseñan su botón. Quien contesta ve primero lo que le falta; en la copia del contador, primero lo que le contestaron, para revisarlo y cerrarlo. Lo cerrado va en `RestPanel` (`fit`) con «Reabrir». Contestar, cerrar y reabrir se deshacen desde el aviso.

**La rueda del san.** `Wheel` (`features/sans`): cada número en su ángulo, en el centro quién cobra ahora y, si lo lleva uno mismo, un punto por quien ya puso, con su leyenda debajo. El nombre va corto si no se confunde con otro (`shortNames`) y en dos líneas si hace falta; no se corta. Los de más de 24 van en fila. Sale en la pieza y, cuando la pieza no está a la vista, en la ficha.

**Al lado no se repite.** Con la lista y la ficha a la vez, la ficha cuenta lo que la lista no dice: en Sanes, quién cobró ya y lo que has puesto; en Deudas, los pagos y los intereses. El dibujo sale en la ficha solo si va sola en la pantalla (`useOpenDetail() === null`).

**El camino a cero.** `Road` (`features/people`): todas las deudas en cuotas sobre la misma línea de meses, una barra por deuda y un tramo por cuota, desde hoy hasta el día en que queda en cero. Así se compara cuál acaba antes sin leer una fecha. Si no se sabe cuándo acaba, la barra se queda abierta y en su sitio se dice qué falta. Debajo, «Si pones más en cada cuota»: un `Slider` que acorta la barra de verdad. Solo se ofrece donde el núcleo puede contestarlo sin suponer un interés.

**El año en frascos.** `YearStrip` es la portada de Cierres. Doce frascos: lo lleno es lo que quedó al acabar el mes, sobre el que más. Cerrado, lleno en bosque y con su sello (solo si lo de antes y los movimientos dan ese saldo); terminado sin cerrar, rayado, porque todavía puede cambiar; el que toca, con el hueco donde va a caer el sello; el que corre, claro; sin nada, apagado. En estrecho van seis y seis. Cada mes abre su cierre o sus movimientos.

**Los días en fila.** `DayStrip` enseña un día detrás de otro. **El relleno dice cuánto sale** al lado del día que más; **el color, cuánto urge** (los de `SumBand`); **las caras, de qué es**, la que más pesa delante. El día de cobro va entero en verde con su flecha y el resuelto, con su visto. Se abre en lo atrasado de hace poco o en hoy. Tocar un día cambia la cifra de arriba por la suya y deja abajo solo lo de ese día; tocarlo otra vez lo suelta. Un día sin nada no se toca. Es una sola parada del tabulador: dentro, flechas, Inicio y Fin.

**Agenda y Proyección no se repiten.** La Agenda dice qué sale, qué día y si ya se pagó; la Proyección, hasta dónde baja el saldo y qué pasaría si se mueve algo. El camino del saldo solo se dibuja en Proyección, y la losa de Por venir es la suya. «Saldo» es lo que hay en total al acabar un día; «Te queda», lo que se puede gastar hasta cobrar: es de Inicio y de «Hasta que cobres», y la Agenda solo enlaza ahí. La cifra de la Agenda es la suma de las filas que se ven debajo.

**Fijos y Suscripciones son una pantalla.** Una suscripción es un fijo: aparte, la misma fila se leería dos veces y habría que sumar de cabeza. `ButtonGroup` cambia cuáles se miran, y cada vista tiene su dirección. **Se leen por lo que cuestan al mes y al año, de más a menos**; cuándo tocan es de la Agenda. El mosaico (`Mosaic`, en `features/upcoming`) parte el mes que entra: cada pieza ocupa lo que pesa y lo que queda libre va del color de las filas. Si sale muy poco de lo que entra, se dibuja más grande y lo libre se pierde por el borde: así se ve que no va a escala. En el teléfono lo libre es siempre una franja, para no empujar la lista. Lo que no cabe en una pieza se quita entero, y con tantos que no se distinguen se dibuja por categoría o no se dibuja. «¿Qué cortarías?» apaga cosas y, al pie, dice cuánto es al año, sin guardar nada; no ofrece deudas, casa, luz ni escuela.

**La pregunta, de una en una.** Lo que la app descubre («¿se repite?», «subió de precio», «te cobró después de cancelarla») sale en una sola tarjeta (`AskCard`) con el color de la cosa, una frase, un dato y sus respuestas. Contestada, entra la siguiente; «Quedan 4» la pasa al final. Primero lo que ya cuesta dinero. Nunca es otra lista.

**El presupuesto es una carrera contra el mes.** `PaceBar`: el relleno es lo gastado; lo rayado, lo que ya tiene dueño; **la raya vertical, por dónde se iría hoy yendo justo**. Si el relleno la pasa, se va deprisa. La barra va en bosque: qué categoría es ya lo dice su icono. Solo en la que no va a alcanzar, lo que se adelantó al ritmo cambia de color. Lo que se sale del tope sigue más allá de un corte. Debajo, lo que queda y cuánto es al día. Al lado, «¿De dónde lo sacas?»: lo que falta, de una categoría que va sobrada y solo por ese mes; si no falta nada, en qué se fue lo más grande y lo que aún sale. **El mes va junto a la cifra que cambia**, no en la cabecera, donde se comía las pestañas.

**Lo que se calcula a futuro no se dice al centavo:** tres cifras y lo demás en cero («te pasas por RD$6,200»). Lo que se puede gastar al día se redondea hacia abajo y lo que hace falta apartar, hacia arriba: quien se atiene a eso, llega. La tabla sí lleva la cifra exacta.

**El vaso.** Un apartado se llena (`Jar`): el nivel es lo que hay; cada tono, un mes en que se metió algo; las rayas de la pared, hasta dónde llegará cada mes a este paso, con la fecha en el borde. Al probar otro monto, las rayas se mueven. La fecha que se quería lleva bandera. No es la barra de una deuda: allí se baja a cero y aquí se llena. Lleno, va del color entero.

**Fila ancha.** `WideRow` es la fila de toda lista que se mira en ancho. `lead` es obligatorio: se reconoce sin leer (`PersonMark`, `TintMark`, el logotipo). `cells`, hasta tres datos, los mismos y en el mismo orden en todas las filas: en el teléfono van bajo el nombre y con sitio cada uno en su columna. Un dato que falta se pasa vacío y guarda su sitio; con `wide`, en el teléfono no sale. `minor`, su cifra, o `amount` si va con signo o con «aprox.»; `action`, un solo botón, el de casi siempre. El nombre no se corta en ancho y, con letra grande o siete cifras, se queda con la línea entera y la cifra baja. Lo que el nombre lleva entre paréntesis al final cede primero, y entero. No se ponen dos `WideRow` con formas distintas en la misma lista.

**Lista y ficha a la vez.** Desde 1280 px la ficha se abre al lado. Sin nada elegido, ese sitio es de `RestPanel` (`app/registry/inspector`): lo que toca hoy en esa pantalla, nunca una explicación ni un hueco. Se aparta solo cuando se abre una ficha y no existe en pantallas menores: lo que dice tiene que estar también en la lista, o ir en la propia página (`inline`). Si es un archivo de unas pocas filas (lo revisado, lo cerrado), `fit`: mide lo que lleva en vez de ocupar la columna en gris.

**La tabla, a un toque.** Quien lleva la contabilidad quiere la lista entera en columnas: un icono en `PageHeader actions` cambia de lista a tabla (`?vista=tabla`), ordenable y con `ExportButton`. Es la misma lista, no otra pantalla: busca igual y su pie suma lo mismo que la cabecera.

**Marcar.** Con ratón, la casilla sale al pasar por encima, donde estaba el distintivo; con el dedo, al mantener pulsado; con teclado, `X`. Desde ahí tocar la fila marca. `SelectionBar` ocupa el sitio de «Anotar». Con todo lo cargado marcado y más en el filtro, ofrece el resto en una línea: `selection.target(filter)` da entonces el filtro y no una lista de ids. Esc o Atrás sueltan la selección antes de salir de la pantalla.

```tsx
const selection = useSelection(ids, { total });
const keys = useListKeys({ rows: ids, selection, actions: { c: category, a: voidAll } });
<div ref={keys.ref} {...selection.listProps}>
  <List>{rows.map((r) => <MovementRow key={r.id} rowId={r.id} mark={selection.mark(r.id)} … />)}</List>
</div>
{selection.active ? <SelectionBar count={selection.count} netMinor={net} … onClose={selection.clear} /> : null}
```

**Tarea.** Traer, contar, cerrar: ruta `task`, a pantalla completa. El paso va en la dirección (`?paso=columnas`): recargar no lo pierde y Atrás vuelve al anterior. Un paso al que todavía no se puede llegar (`reachable`) devuelve al último posible. El botón dice lo que pasa: «Traer 48 movimientos», no «Siguiente». Lo que hay que tener a la vista (el total, la foto) va en `aside`.

**Mesa.** Lo que se cuadra poco a poco y se deja para luego (conciliar) es una página, no una tarea: no hay pasos, se entra y se sale. Un protagonista, lo que falta, que al desplazarse se encoge arriba y no se pierde. Debajo, primero lo que pide algo, con lo propuesto y **un** botón por fila; lo resuelto, plegado en una línea con su cuenta. Lo dudoso (se parece a otro, el periodo está cerrado) se dice en la fila antes de poder tocar. «De una vez» solo entra lo que no pide mirarlo, y se deshace junto. Al resolver una fila el foco pasa a la siguiente. «Terminar» sale cuando se puede; antes no hay un botón apagado. Terminada, la misma dirección en lectura.

**Formulario.** Ruta `sheet`. Se compone, no se apila:

1. **Di qué se está haciendo en una frase** («fiarle 350 a Carmen hasta el viernes»). Lo que está en la frase va primero y en ese orden. Lo que no está, detrás, y si casi nunca se toca, en un `Disclosure`.
2. **Un protagonista** (`lead`): la cifra, o el nombre de lo que se crea. Uno o ninguno.
3. **Un `FieldGroup` por asunto.** Uno solo no lleva título. Tres como mucho; si salen más, sobra algo o es una tarea con pasos.
4. **Parejas de dos en dos** (`half`): dos datos cortos que se leen juntos, como Fecha y Vence. `half="wide"` si necesitan sitio, como Teléfono y Correo. Nunca una mitad suelta.
5. **Lo que se sabe viene puesto**: hoy, la cuenta de siempre, lo que falta por cobrar.
6. **Lo de casi siempre se ve sin desplazarse** a 390 × 844, y el botón principal no sale nunca de la vista: `SheetSave` en una hoja, el pie de `TaskFrame` en una tarea. Dice lo que hace: «Emitir n.º 12».
7. **Un botón suelto no gasta una fila.** Va dentro de lo que cambia («Poner descuento», en el renglón de conceptos) o en ⋯.
8. **No deshabilites el botón principal**: al pulsarlo, señala lo que falta y lleva el foco allí. `useSheet().setDirty(true)` al editar.
9. **El título de la hoja repite lo que se hace**: «Nueva suscripción», «Revertir asiento». Al crear, el foco empieza en el primer campo.
10. **Lo que falta se dice igual en todas partes**: en su campo, «Escribe un nombre.» o «Escribe un monto.». Lo que no es de un solo campo, en un `FieldNote` junto a lo que lo causa, nunca en un párrafo propio.
11. **Nada se guarda dos veces ni a medias**: un segundo Enter no repite, una fecha borrada no deja el saldo sin guardar y lo pegado entra entero o no entra. Lo que solo se prueba (Proyección) no es un `<form>`: un Enter suelto no guarda.

*¿Una columna o dos?* Una, siempre, en hoja y en panel; las parejas no son columnas. Dos solo en página o tarea, y la segunda no lleva más campos de lo mismo: lleva el papel que se está rellenando, o lo que no sale en él. Si lo que se rellena acaba siendo un documento, se escribe sobre el documento (la factura) o se ve cambiar a su lado (Datos del negocio). No las dos cosas a la vez.

*Iconos* en los campos: solo si se reconocen antes que el rótulo, y en todos los del bloque o en ninguno.

*Ajustes que se guardan solos*: `AutoText`, y `useSpaceSettingParts` si el ajuste tiene varias partes. Con `useSpaceSetting`, dos campos seguidos se pisan.

```tsx
// Antes: cinco cajas iguales. Nada manda, «Vence» no se puede quitar y guardar queda bajo el pliegue.
<Field label="Persona"><Select options={people} … /></Field>
<Field label="Monto"><Input … /></Field>
<Field label="Fecha"><DateField … /></Field>
<Field label="Vence"><DateField … /></Field>
<Field label="Nota"><Input placeholder="Escribe una nota" … /></Field>
<Button variant="primary">Guardar</Button>

// Después: a quién, cuánto y hasta cuándo.
<FieldGroup>
  <Field label="Persona"><OptionPicker field={contacts} … /></Field>
  <Field label="Monto" lead><MoneyInput … /></Field>
  <Field label="Fecha" half><DateField posting today={today} … /></Field>
  <Field label="Vence" half><DateField future="ok" clearable min={date} today={today} … /></Field>
  <Field label="Nota" aside="opcional"><Input … /></Field>
</FieldGroup>
<SheetSave><Button variant="primary" size="lg">Anotar deuda</Button></SheetSave>
```

En un formulario no van: campos fuera de un `FieldGroup`; un `<select>` o una fecha del sistema; bordes o cajas alrededor de un campo; un rótulo encima, fuera del campo; «Datos generales» y otros títulos que no dicen nada; ayuda bajo cada campo; asteriscos de obligatorio (se marca lo opcional, si hace falta); un botón «Añadir» donde cabe un renglón en blanco; una vista previa de lo que ya se está escribiendo.

En las E2E, `choose(select, 'Banco')` y `fillDate(campo, '15/12/2026')` de `e2e/helpers.ts`: ni `Select` ni `DateField` son del sistema.

**Anotar.** Se abre en el tipo que más se usa y basta el monto. Lo que se propone por costumbre se dice («Como otras veces: …») y se quita de un toque; nada se guarda sin que la persona pulse. Se propone cuando el concepto está dicho, no a cada letra; lo que se toca manda y lo que se quita no vuelve en ese movimiento. Con foto o PDF, el movimiento, el archivo y los datos de la factura entran juntos o no entra nada: en el Historial son un renglón («… con su factura») con un solo «Deshacer». Sin concepto se llama como su tipo, y sin categoría queda en «Por completar». En el teléfono es un papel, un estante y las teclas: el papel dice lo que se va a guardar (concepto, cuenta, fecha, foto), y tocar una de sus partes cambia el estante, no la pantalla. El monto, las teclas y el botón de guardar no salen de la vista. El aviso («Anotado · Deshacer») sale bajo el monto, no encima, y se quita al teclear el siguiente. Los tipos van en la barra de la hoja (`SheetBar`), en el sitio del título. Lo que llena el formulario sin teclearlo, una frase o la foto de una factura, se dice en una sola pieza («Leído de tu…», `ReadFrom`), con el mismo gesto para cambiarlo y para quitarlo. La hoja que nace de un papel parte de Salida, no del tipo que más se usa; puesta en el sentido contrario al del papel, se dice de qué es y se cambia de un toque («El papel es una compra. Poner Salida»). El tipo que la persona toca manda, también mientras se está leyendo el QR. De una factura, cada campo dice junto a su rótulo si lo puso el QR o si el QR no lo trae (`PaperMark`); en el teléfono, lo que falta y no está a la vista es además un botón que lleva a su campo. En un teléfono bajo las categorías no se cortan: con el papel puesto la cifra baja un tamaño, y ese botón cede su renglón a «Más», en ámbar, cuando hay un aviso (y en los más bajos, siempre). Con dos o tres avisos a la vez ya no cabe todo y la hoja se desliza. Con sitio la foto va al lado del formulario; en estrecho es una miniatura que se amplía. La factura en PDF es la misma pieza: sus hojas se ven como la foto, lo que salió de su texto dice «Del PDF», la contraseña se pide ahí mismo (`PdfPassword`, la misma de Traer) y un emisor que no está en el libro se crea de un toque, nunca solo.

**Anotar varios.** Una sola hoja (`/captura`) donde se escribe, se revisa y se guarda. Lo que vale para todas las filas (cuenta, fecha, un campo) se dice una vez en «En todas». La cifra grande compara las filas con «El papel suma»: «Van», «Faltan», «Sobran» o «Cuadra», con el sello al cuadrar; una transferencia cambia de cuenta y no cuenta como gasto. Desde 1024 px es una tabla («Entra», «Sale» y, si hay transferencias, «Se pasa») donde «hielo 350» se reparte al salir del concepto, con la cifra, el papel y el botón al lado. En estrecho es una fila por renglón: tocarla la abre ahí mismo y se escribe abajo, con las teclas de montos si se piden (mientras están abiertas no hay botón de guardar). El papel (foto, PDF o texto) se pone, se enseña y se esconde con el mismo botón «Papel». Si el PDF pide contraseña, se escribe donde iría el papel, con la misma pieza que en Anotar y en Traer. Se puede empezar pegando, con una foto por recibo (el QR de una factura electrónica llena el monto y el comprobante) o trayendo un archivo. El botón dice lo que va a pasar («Anotar los 6», «… sin cuadrar», «Completar la fila»); que un renglón no diga si entra o sale se avisa y no impide guardar. Ya guardada, se ve en tinta con «Deshacer». Si entra solo una parte, la hoja dice lo que falta por cuadrar y nada más, y el aviso sale abajo: en estrecho encima de donde se escribe, en ancho encima del botón, sin pisar la tabla ni la suma (medido, no anclado). La fila repetida que trae impuesto lo enseña con los botones de Anotar y se le quita ahí. Lo que queda a medias se guarda solo en el equipo, con su total y su papel, y aparece en Lotes.

**Cambiar varios.** Lo marcado se cambia en una sola hoja (`/cambiar`): antes de aceptar dice cuántos cambian y cuáles no, y por qué. Al terminar, un aviso con «Deshacer».

**Panel** (Inicio, Análisis). Una pieza protagonista y luego dos a cuatro grupos, de más a menos importante. En ancho, dos columnas como mucho. Cada bloque lleva a algún sitio. No repitas una cifra que ya está en pantalla.

**Cifra que se abre** (Resumen). Una pregunta, una cifra y de qué está hecha. El dibujo y la lista son una sola pieza: cada capa llega a su renglón, y señalar uno enciende el otro. Tocar un renglón entra en él, con el mismo dibujo una capa más abajo, hasta los movimientos; arriba queda el camino de vuelta. Las otras dos cifras van al lado y se tocan para ponerse delante. Lo que cambió va bajo cada monto, contra los mismos días de antes, y no se dice si antes no había libro. Nada se elige antes de ver. La tabla es otra forma de mirar lo mismo, a un toque. Una vista guardada se ve en su propio dibujo, en pequeño.

**Un libro en su hoja** (Libros). Arriba, un solo sitio para cambiar, igual en el teléfono y en ancho: para qué se abre (Mirar, Corregir, Entregar) y cuál. Debajo manda la hoja: su nombre, el sello si cuadra, una cifra grande, cuánto cambió y por qué cuenta, y las dos mitades (`TwoSides`). El color de cada mitad es el de su sección en la tabla. Al sello se le puede pedir la prueba: lleva a la balanza. Lo que se corrige y lo que se entrega son piezas sueltas sobre la mesa, no hojas. La cabecera y el cambio de libro no se desmontan al pasar de uno a otro, y «Cuenta» y «Asiento» se crean desde la cabecera.

**El papel que toca** (Informes). Delante, uno solo: el del último periodo que ya terminó, o el de este mes si aquel no tiene nada. De cuándo es, en grande; si ya salió («Sin entregar» o «Entregado el…»); «Exportar a Excel», y su primera hoja de verdad, que asoma hasta el total. Detrás, el estante: una portada por informe, que se distingue sin leer por de cuándo es y su color (mes, trimestre, año), por su dibujo (dos barras si resume, renglones si lista) y por la marca de entregado; lo que dejó fuera se dice bajo el nombre. Un periodo sin nada es una hoja en blanco, no dos ceros. Lo guardado con las mismas fechas ocupa el sitio del de siempre. Abierto, son los ajustes y la hoja: nada se corta, lo que no quepa en columnas va en renglones y con cifras de nueve dígitos la hoja escribe más pequeño.

**Pendientes.** Una sola lista de lo que toca, en la tarjeta de Inicio (tres líneas) y en su página (todas, por cuándo). La fila se titula con la cosa o la persona, y debajo va qué le pasa: «Venció hace 4 días». Arriba, por cobrar y por pagar, que filtran; luego «Lo primero», una sola pieza en bosque con la cifra resaltada; lo que no corre prisa, en filas quietas. El botón de cada fila lleva la palabra exacta de su siguiente paso (`step.word`: «Cobrar», «Pagado», «Respaldar»); posponer va en su ⋯. Solo lo atrasado va en tinta de aviso y solo el libro dañado en tinta de error. Nada se marca como leído: se vacía al resolverlo, a la vista de quien lo resolvió, o al posponerlo.

**A lápiz.** Lo que alguien propone se pinta como la fila que quedará en el libro, sin serlo todavía: el distintivo solo en su contorno y el renglón punteado. Al aceptarlo pasa a tinta en su sitio (se rellena y la raya se vuelve continua), y «Deshacer» ocupa el lugar del botón y recibe el foco.

- **El botón dice lo que hace, con su monto:** «Anotar RD$1,250.00», «Corregir a RD$3,150.00», «Anular RD$4,300.00». Nunca «Aceptar» a secas si es una sola cosa. Es `filled`; si anula, `danger`. A su izquierda, «Descartar».
- **Quién lo pide va una vez por tanda** (`WhoHead`), también si es una sola.
- **Tocar la tarjeta la cambia:** el lápiz de la esquina lo dice y el enlace la cubre entera. Abre el formulario de siempre relleno (`?propuesta=`); al guardar, la propuesta se descarta. Lo que se anula no se cambia: ahí no hay lápiz.
- **Un cambio enseña lo de antes** tachado sobre lo de ahora. Lo que conviene mirar (una cuenta que queda en negativo, un presupuesto que se pasa, algo que ya no está igual) va arriba, con las palabras de Anotar.
- **Hasta dos, cada una con su tarjeta; con más, una sola que abre su hoja.** Allí las dudas van delante y abiertas, y lo demás es un renglón. «Aceptar los 12 cambios» no sale mientras quede una duda: en su sitio, «Ver los 2 con dudas».
- **Mientras una IA puede editar, una franja lo dice en todas las pantallas,** con lo que le queda y «Parar». Lo que hace sola se queda en Pendientes hasta que alguien abre «Lo que hizo».

**Historial.** Se titula con la cosa y debajo va qué se le hizo, con la frase del núcleo; delante, el distintivo de la cosa con la acción en la esquina (icono, no solo color). Editar lo mismo varias veces en un minuto es un cambio, con el antes del primero y el después del último. Lo que salió de un solo gesto es una fila que se despliega. «Deshacer» a la vista solo en lo que tocó varias cosas; lo de una sola se deshace en su ficha. Las preguntas de siempre son atajos junto a los filtros.

**Ajustes.** `List` de `ListItem` con el valor actual a la derecha. Lo que se decide en un toque se cambia ahí mismo (`Switch`, `ButtonGroup`) y se guarda solo. Ancho `--form-max`.

**Vacío, y casi vacío.** Hay tres vacíos y no se parecen. Ninguno explica la pantalla.

1. *Primera vez.* **La pantalla en blanco es la misma de siempre, sin escribir, y se toca.** Movimientos es la hoja donde se escribe; Fijos, el mes donde se señala el día; un san, sus diez números; Facturas, el papel del negocio; Personas, sus dos mitades; Inicio, la pizarra con un hueco por cuenta. Al lado o debajo, de tres a seis piezas para lo demás.
   - Se monta con `Start` (`src/app/registry/start.tsx`): `ask` es una pregunta corta cuyas respuestas son las piezas («¿Qué pagas todos los meses?»); cada `item` lleva icono, `tint`, una o dos palabras y `to`, la ruta del formulario **ya empezado** (`?cual=luz`, `?lado=owed`). El dibujo va en `lead`: algo que se toca por partes, o `StartLead` si entero abre una sola cosa. `leadLast` si nombrar es más rápido que señalar.
   - Una pieza lleva a algo que existe en ese espacio: `module` la quita con el módulo apagado, y el orden y las palabras salen de `templateId` (en un negocio se fía y se vende; en una casa se presta y entra).
   - `said` es lo mismo sin invitar («Ningún fijo»). `Start` lo pone solo con los montos escondidos, el aparato prestado o el espacio archivado.
   - El dibujo es del mundo de Cuadra y se hace con lo mismo que lleva la pantalla llena (`LeafRows`, `PaperView`, el calendario). Nada de ilustraciones, consejos ni frases de ánimo.
   - **Lo que se llena solo** (Resumen, Libros, un informe) no ofrece crear: su hoja en blanco, con sus columnas o sus renglones, y como mucho dos piezas que dicen por dónde entra («Anotar algo», «Traer del banco»). Si solo está en blanco por las fechas, «Ver todas las fechas», y únicamente cuando allí hay algo.
2. *Con este filtro no hay.* `EmptyState message action`: una línea y lo que se toca para salir, con la palabra exacta («Quitar filtros», «Ver todos»). El filtro sigue a la vista.
3. *Todo al día.* `EmptyState kind="clear"`: en bosque, con la marca y el subrayado, en el sitio de la pieza protagonista. Debajo, lo siguiente que viene. Solo si de verdad no queda nada: lo pospuesto no cuenta como hecho.

**Pocos** es hasta tres (`FEW`). Lo que hay se enseña entero y en grande, nunca con relleno:
   - Cada cosa va en su `Piece`: distintivo, nombre, cifra, dos o tres datos cortos, **el mismo dibujo del vacío ya escrito** (`drawing`) y sus acciones a la vista. Una sola ocupa el ancho; dos o tres, a la par.
   - Con una sola no hay total: la cifra grande de la pantalla sobra, porque sería la misma. Los filtros, la búsqueda y los segmentos esperan a que haya qué filtrar.
   - Sin nada con qué comparar no hay gráfica ni «más que el mes pasado».
   - Debajo, `Start more` con «¿Qué más?» y hasta cuatro piezas de lo que aún falta. Lo ya puesto no se ofrece.

**Para todos:** el botón de crear de la cabecera no sale mientras se lee ni con la pantalla en blanco (las piezas ya lo hacen), y hasta que llegan los datos no se pinta ni el vacío ni la lista: un vacío que parpadea miente. En las pruebas, los tres estados: nada, uno y muchos.

**Error.** Se queda lo que ya se veía. `Banner tone="error"` con qué pasó y un botón para seguir. Si falló una acción, un aviso con «Reintentar».

**Cargando.** Nada durante los primeros 300 ms; luego `Skeleton` con el alto real. Sin saltos al llegar los datos.

## 5. Navegación

Ocho destinos fijos, en este orden: **Inicio · Movimientos · Por venir · Cuentas · Personas · Análisis · Control · Ajustes**.

| Destino (`destination`) | Pantallas, la primera es la portada | Con módulo |
|---|---|---|
| Inicio (`home`) | Inicio | |
| Movimientos (`movements`) | Movimientos, Anotar varios, Lotes | |
| Por venir (`upcoming`) | Agenda, Fijos, Proyección | Presupuesto, Apartados, Suscripciones |
| Cuentas (`accounts`) | Cuentas | |
| Personas (`people`) | Personas, Deudas | Facturas (módulo `invoices`) |
| Análisis (`analysis`) | Resumen, Informes, Libros | Impuestos |
| Control (`control`) | Cierres, Señales, Verificar, Historial | Preguntas (cuando hay alguna) |
| Ajustes (`settings`) | Ajustes | |

- Móvil (< 600), arriba (`shell/PhoneTop`): la puerta del espacio (su marca, su nombre y ☰) y, siempre en el mismo orden, la vista en tabla, ⋯ y buscar. Debajo, el título de la pantalla y, al final de esa fila, lo que se crea en ella. Inicio no lleva título: es el espacio. La puerta abre los demás espacios, lo que no cabe en la barra con todas sus pantallas y, al pie, traer y guardar.
- Móvil, abajo (`shell/PhoneBar`): cuatro sitios y «Anotar». Los cuatro los elige el espacio (la plantilla pone los primeros, `navBar`, y «Barra y menú» los cambia); Inicio está siempre. Si se entra en uno que no está, toma prestado el último mientras dure la visita. Hay dos disposiciones, que se eligen en Apariencia: «Al centro», con «Anotar» entre los cuatro y las pantallas hermanas como pestañas bajo el título, y «Pastilla», con «Anotar» al lado y el título en grande, que abre las hermanas. Al bajar, la cabecera se recoge; con el teclado abierto, la barra se aparta. En un espacio archivado no hay «Anotar».
- Desde 600: riel con icono y nombre, Ajustes al pie. Desde 1024 se abre y se cierra, y se recuerda.
- **Insignia:** un número sobre el destino cuando algo espera ahí hoy (un fijo sin registrar, una cuenta en negativo). Lo que puede esperar sale en Inicio, sin número: uno que nunca baja a cero se deja de mirar. En el teléfono, la puerta suma los de lo que no está en la barra.
- Un destino con varias pantallas las enseña como **pestañas que hacen de título**. Las pinta el marco; el `h1` de `PageHeader` queda para lectores de pantalla y sus acciones suben a la altura de las pestañas en ancho.
- Buscar (`Ctrl K`, `/` o su botón) llega a todo. En el riel va bajo «Anotar», con forma de campo; en el teléfono es la lupa de arriba.

**Una pantalla sin nada que enseñar no pone pestaña.** La entrada de `nav` lleva `needs` (hoy, `'questions'`): mientras el espacio no tenga ninguna pregunta, Preguntas no sale en las pestañas ni en «Más». Sigue abriéndose por un enlace, desde Pendientes, desde Buscar y con `G` `P`; estando en ella, su pestaña se ve. Quien no tiene contador ni cliente no ve una pantalla vacía.

**Una feature no crea destinos: registra pantallas dentro de uno**, en su `index.ts`. Un destino sin pantallas no aparece, y en la barra del móvil su sitio lo toma el siguiente.

```ts
nav: [
  { id: 'agenda', destination: 'upcoming', to: 'por-venir', labelKey: 'upcoming.agenda', icon: CalendarClock, order: 10, goKey: 'v' },
  { id: 'debts', destination: 'people', to: 'deudas', labelKey: 'debts.nav', icon: HandCoins, order: 20 },
],
```

- `order` menor: la pantalla a la que lleva el destino. De 10 en 10. En Control, Historial va en 90: la portada debe quedar por debajo.
- `within`: id de la pantalla que la contiene. Sale en Buscar y detrás de la puerta del teléfono, sin pestaña propia: deja marcada la de la otra. Suscripciones vive así dentro de Fijos.
- `tabKey`: nombre corto para la pestaña (una palabra). `goKey`: letra tras `g`, sin repetir.
- Lo que se configura va en `settingsSections`, no en `nav`.
- Ids, atajos y órdenes repetidos rompen `realRegistry.test.ts`.

**Volver.** Una hoja lleva ‹, que vuelve un paso, y ×, que la cierra entera; el botón y el gesto Atrás hacen lo mismo que ‹. Debajo queda la pantalla de la que se vino, con su filtro, su desplazamiento y el foco en la misma fila. Con un enlace directo, detrás va la lista natural: decláralo en la ruta con `behind` si no es la portada de su destino. Para salir de una hoja por código, `useSheet().back()` (un paso) o `.close()`; nunca `go('/…')` a la lista.

**Moverse por código:** `const go = useGo(); go(resolveTo('workspace', 'cuentas', wsId))`, de `app/registry/navigation` y `app/registry/links`. `useNavigate` a secas pierde la transición y el camino de vuelta: una prueba (`architecture.test.ts`) lo impide en las features. Un enlace es `<Link viewTransition>`.

**Detalle sin cambiar de ruta:** `InspectorPanel` (`app/registry/inspector`). **Sin nada elegido:** `RestPanel`, del mismo sitio (§4).

**Teclas:** `N` anotar · `E` `S` `T` `R` entrada, salida, transferencia, anotar varios · `/` y `Ctrl K` buscar · `?` ayuda · `G` y letra, ir. En una lista con `useListKeys`: `J` `K` mueven, `Enter` abre, `X` marca, `Mayús J` `K` extienden, `Ctrl A` marca todo, `F2` edita y `C` `P` `D` `A` `Q` cambian categoría, persona, duplican, anulan y preguntan por la fila enfocada o lo marcado. En una lista que se despacha (`accept`), además: las flechas recorren, `Enter` acepta, `E` empareja, `X` marca o deja fuera y `Z` deshace lo último. Con una fila enfocada esas letras son de la lista; sin ella, del marco. En un formulario, `Ctrl Enter` guarda (`ctrlEnterSaves` en su `onKeyDown`; `focusFirstInvalid` lleva a lo que falta). `Ctrl Z` deshace lo que ofrezca el aviso.

## 6. Movimiento

Dos familias de resortes. **Espacial** (`--motion-spatial-fast`, `--motion-spatial`, `--motion-spatial-slow`) para posición, tamaño y forma: rebota un poco. **De efectos** (`--motion-effects-fast`, `--motion-effects`, `--motion-effects-slow`) para color y opacidad: nunca rebota. Cada token ya trae duración y curva.

```css
transition: translate var(--motion-spatial), opacity var(--motion-effects);
```

- Rápido en lo pequeño (botón, chip), normal en hojas y paneles, lento en pantalla completa.
- Anima solo `transform`, `translate`, `scale`, `opacity` y `clip-path`. Excepción: `border-radius` al pulsar, que ya lo hacen los componentes.
- Todo se puede interrumpir. Nada en bucle, salvo esperar. Nada se mueve al desplazar la página.

| Momento | Cómo |
|---|---|
| Fila que se convierte en detalle | `ListItem` y `MovementRow` lo hacen solos si se navega con `useGo`. Desde otra pieza: `morphFrom(el)` y luego `go(…)` |
| Entre destinos y pestañas | El marco. En navegación propia, `setNavDirection('forward' \| 'back', 'x' \| 'y')` antes de ir |
| Cambio grande dentro de la página | `withTransition(() => setState(…))` |
| Cifra que cambia | `<AmountText animate>` |
| Resaltador que se traza | `HeroAmount`, o `highlight` en `AmountText`. Se traza al llegar; si la cifra cambia, se queda quieto. `highlightKey` lo vuelve a trazar al cambiar de periodo |
| Algo cuadró delante de la persona | `<Stamp play={useMoment(…) === 'play'}>`: se dibuja y vibra una vez; al volver ya está puesto |
| Un total nuevo | `<DoubleRule animate animateKey={total}>` |
| Lo propuesto pasa al libro | `<PencilCard state="ink" play>`: el lápiz se vuelve tinta, sin moverse de sitio |
| Fila recién anotada | `ui-enter`, con `useMomentIn('record_saved', ids)` |
| Algo se anuló | `voided` en la fila: el tachado se traza |

Con movimiento reducido nada cambia de sitio, tamaño ni forma: queda un fundido o el resultado puesto. Las transiciones se paran solas si usan los tokens espaciales. Un `@keyframes` que mueve algo lleva debajo, en la misma hoja, su versión quieta con el mismo nombre dentro de `@media (prefers-reduced-motion: reduce)`; lo comprueba `src/ui/reducedMotion.test.ts`.

**En la mano.** `haptic('key' | 'hold' | 'stamp' | 'warn')` dice qué pasó y el sistema decide cómo se nota. Vibran el teclado de montos, la pulsación larga, el sello al caer y un rechazo. Nada más.

## 7. Textos

Español claro, de tú, para quien no sabe contabilidad.

- **Escribe:** el nombre de la cosa, el dato, el verbo de la acción («Anotar salida», «Guardar», «Anular»). El mismo nombre en el menú, en el título y en el aviso.
- **No escribas:** subtítulos, bienvenidas, «Aquí puedes…», «Gestiona tus…», ventajas de la app, ni lo que ya se ve. Si quitas la frase y la pantalla se entiende, sobra.
- Una idea por frase. Ayuda bajo un campo solo si sin ella se equivocarían; máximo ocho palabras.
- Error: qué pasó y qué hacer. «No se guardó. Queda sin espacio en el teléfono.» Sin culpar y sin «¡Ups!».
- Palabras de la app: anotar (no registrar), entrada y salida (no ingreso y egreso), anular (no eliminar), espacio, lote, cuadrar.
- Mayúscula solo al empezar. Sin punto en títulos, botones ni etiquetas. Sin signos de exclamación. Sin rayas largas: punto o coma.
- Dinero y fechas, con los formateadores: `RD$1,850.00`, `22 dic`, «ayer».
- Los textos viven en `src/i18n/es/<feature>.ts`. Los datos inventados se marcan «Ejemplo».

## 8. Accesibilidad

- Contraste AA en los dos temas y con colores forzados. Los pares de §2.1 ya cumplen: no inventes otros.
- Todo con teclado, en orden, con el foco a la vista. No quites `outline`.
- 48 × 48 px por toque, con 8 px entre objetivos.
- Un `h1` por pantalla, `h2` por grupo. Listas con `List`, tablas con `Table`.
- El monto se lee en palabras («menos cuatro mil pesos»): lo hace `AmountText`.
- Un gesto siempre tiene su botón. Un color, su palabra o su signo. Un icono, su `label`.
- Al abrir una hoja o un panel el foco entra: al campo con `autoFocus` o, si no hay, al título. A quien ya está escribiendo dentro no se le quita. Al cerrar vuelve. Lo hace el marco (`enterFocus`).
- A 320 px no hay desplazamiento lateral ni texto cortado que importe. La letra al 200 % no se prueba ni se arregla mientras las pantallas sigan cambiando de forma; se repasa entera cuando estén fijas.

## 9. Prohibido

1. Tarjeta dentro de tarjeta, o una caja alrededor de cada cosa.
2. Otro botón lima en una página, dos en una hoja, o lima como texto, borde o adorno.
3. Subtítulos, párrafos de introducción y texto que explica la pantalla.
4. Bordes para separar grupos; franja de color al lado de una tarjeta.
5. Degradados, brillos, vidrio, sombras en lo que no flota, emojis.
6. Fila de tarjetas iguales con icono, número y texto. Usa `InOut`, `List` o una sola cifra.
7. Colores, tamaños, radios o duraciones sueltos. Nombres obsoletos en código nuevo.
8. Un `<button>`, `<select>`, casilla, fecha o diálogo hechos en la feature.
9. Dinero sin `AmountText`, centrado, cortado con «…» o alineado a la izquierda en una tabla.
10. Todo en mayúsculas; más de dos tamaños de texto en una fila.
11. El mismo dato, enlace o acción dos veces en la pantalla. Un botón que lleva a una pestaña visible.
12. `ButtonGroup` o chips para navegar entre pantallas.
13. Una pantalla a más de dos toques, o sin nombre visible en el menú.
14. Botón deshabilitado sin decir por qué. Diálogo para avisar de un éxito.
15. Animar alto, ancho o márgenes; rebote en opacidad o color.
16. Iconos de adorno: si no ayuda a reconocer, fuera.
17. El sello sin dos cuentas que coincidan: ni en «guardado», ni en una bienvenida, ni en una deuda en cero.

## 10. Antes de dar por buena una pantalla

1. Capturas a 360, 390, 820, 1440×900 y 1920, en claro y oscuro. **Míralas.** ¿Qué se ve primero? ¿Es lo que importa?
2. Tapa los textos secundarios: si se entiende igual, bórralos.
3. Cuenta los limas: «Anotar» y el resaltador en una página; el botón principal en una hoja. Ninguno más.
4. Montos largos (`−RD$1,002,470.00`), nombres largos, lista vacía, un solo elemento, mil elementos.
5. Solo con teclado, y con movimiento reducido.
6. `pnpm lint`, `pnpm test` y las E2E de la pantalla.

## 11. Pendiente de migrar

| Feature | Qué |
|---|---|
| `capture` | La casilla de sí o no de la rejilla está hecha a mano → `Checkbox` |
| `workspaces`, `onboarding` | Lomos y tinta propios → `SpaceMark`, `spaceTint` |
| `settings` | «Plantilla del espacio» y «Plantillas» son una sola cosa |
| `insights`, `reports`, `settings`, `backup` | Cabeceras propias → `PageHeader`; listas propias → `List` |
| Todas | Tokens obsoletos (§2.6). Las menciones a «DESIGN §10.x» en comentarios son del documento anterior: bórralas |
