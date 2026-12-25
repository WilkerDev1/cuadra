# Pruebas manuales

Lo que las pruebas automáticas no cubren: ellas corren en Chromium, sin pantalla y sin manos. Aquí van Safari, Windows, imprimir de verdad, teclados, lectores de pantalla, instalar la app y equipos flojos.

El reparto por persona está en [EQUIPO.md](EQUIPO.md).

## Cómo se hace una ronda

1. Usa la versión publicada (con `https`) que indique quien organiza la ronda. No pruebes el teléfono contra `pnpm dev` por la red local: sin `https` no funcionan el cifrado ni la instalación.
2. Trabaja con **Ver con datos de ejemplo**. Nunca con un libro real.
3. **Dónde anotar:** abre (o busca) el issue `Ronda de pruebas AAAA-MM-DD` y deja **un comentario tuyo** con esta tabla. Edítalo según avances.

   ```markdown
   Equipo, sistema y navegador: …
   Versión de Cuadra (Ajustes): …

   | Caso | Bien / Falla / No pude | Nota |
   |------|------------------------|------|
   | IOS-01 |  |  |
   ```

4. Cada **Falla** lleva además su propio issue con la plantilla **Fallo**, con el código del caso. Antes, mira si ya existe.

Si un botón no se llama como dice aquí, o no encuentras dónde hacer algo, eso también es un hallazgo: anótalo.

**Empieza por** IOS-01 a IOS-05, PDF-01, TEC-02, LEC-01, AND-01 y POC-01. Son lo que menos se ha probado.

## Android (teléfono, Chrome)

| Caso | Pasos | Resultado esperado |
|---|---|---|
| AND-01 | Abre la app, menú de Chrome → *Instalar app*. Ábrela desde su icono. | Se abre sin barra del navegador, con su icono sin recortes raros. Los datos siguen. |
| AND-02 | Instalada, mantén pulsado el icono → *Anotar salida*. | Abre la anotación de salida en el último espacio usado. |
| AND-03 | Tras cargar datos, activa el modo avión, cierra la app del todo y ábrela. Anota una salida. | Abre sin red, guarda, y sigue ahí al reabrir. |
| AND-04 | Anota una salida de `1500+250-50` con el teclado de la app. | Guarda 1,700.00 exactos. El teclado no tapa el botón de guardar. |
| AND-05 | En Ajustes activa *Usar el teclado del sistema para montos* y repite. | Sale el teclado del teléfono y el formulario sigue visible y utilizable. |
| AND-06 | Abre una anotación a medias y usa el gesto o botón *atrás*. | Cierra la hoja, no la app. |
| AND-07 | Gira el teléfono con la anotación abierta. | No se pierde lo escrito. |
| AND-08 | Ajustes del sistema → tamaño de letra y de pantalla al máximo. Recorre Inicio, Movimientos y anota algo. | Nada cortado ni encimado; todo se puede pulsar. |
| AND-09 | Descarga un respaldo y un XLSX, y ábrelos desde *Descargas*. Restaura el respaldo. | Los archivos están, con su nombre; el respaldo se puede elegir y restaurar. |
| AND-10 | *(APK de la ronda, si hay)* Instálalo, carga ejemplos, anota, cierra y reabre. | Funciona sin red y conserva los datos. |

## iPhone (Safari)

Las pruebas automáticas no usan Safari: todo aquí es terreno nuevo.

| Caso | Pasos | Resultado esperado |
|---|---|---|
| IOS-01 | Abre la app en Safari y carga los datos de ejemplo. | Carga sin errores y sin el aviso *Los datos no se guardarán*. |
| IOS-02 | Anota una salida, cierra Safari desde el selector de apps y vuelve. | El movimiento está y el saldo cuadra. |
| IOS-03 | *Compartir → Añadir a pantalla de inicio*. Ábrela desde el icono. | Pantalla completa, sin que la muesca ni la barra inferior tapen botones. **Anota si los datos de Safari aparecen o si empieza vacía** (iOS puede separarlos). |
| IOS-04 | Modo avión y abre la app instalada. | Abre y funciona. |
| IOS-05 | Toca cada campo de texto y de monto. | El teclado no tapa lo que escribes ni el botón de guardar; la pantalla no hace zoom sola. |
| IOS-06 | Cambia fechas con el selector. | La fecha elegida es la que se guarda, sin correrse un día. |
| IOS-07 | Descarga un respaldo, un CSV y un XLSX. Búscalos en *Archivos*. Restaura el respaldo. | Se guardan y se pueden volver a elegir. |
| IOS-08 | Importa un CSV guardado en *Archivos*. | El selector deja elegirlo y la vista previa sale bien. |
| IOS-09 | Deja la app en segundo plano unos 30 minutos usando otras apps. Vuelve. | Sigue donde estaba o recarga sin perder datos; no queda en blanco. |
| IOS-10 | Desliza desde el borde para volver atrás, dentro y fuera de una hoja. | Navega sin pantallas en blanco ni hojas pegadas. |
| IOS-11 | Abre una ventana privada y entra. | O funciona avisando que los datos no se guardarán, o explica el problema. Nunca pierde datos en silencio. |

## Windows (Chrome y Edge)

| Caso | Pasos | Resultado esperado |
|---|---|---|
| WIN-01 | Instala la app desde la barra de direcciones. Ciérrala y ábrela desde el menú Inicio. | Ventana propia, icono correcto, mismos datos. |
| WIN-02 | Escala de pantalla al 150 % y zoom del navegador al 200 %. | Sin barras horizontales ni botones perdidos. |
| WIN-03 | Activa un *tema de contraste* (Configuración → Accesibilidad). Recorre Inicio y anota algo. | Se ven textos, foco, botones y gráficas. Entrada y salida se distinguen sin color. |
| WIN-04 | Arma una tabla en Excel con encabezado (Fecha, Concepto, Categoría, Entrada, Salida), con comas y decimales, y pégala en «Anotar varios». | Las filas caen en sus columnas; lo que no entiende se marca y no se guarda solo. |
| WIN-05 | Guarda desde Excel un *CSV (delimitado por comas)* con tildes y eñes e impórtalo. | Acentos correctos y montos iguales a los del archivo. |
| WIN-06 | Exporta CSV y XLSX y ábrelos en Excel. | Acentos bien; los montos son números que se pueden sumar. |
| WIN-07 | Cambia la región de Windows a España y en Ajustes el *Formato regional*. | Separadores y fechas coherentes; ningún monto cambia de valor. |
| WIN-08 | Deja el equipo en suspensión con la app abierta y contraseña activada. Despierta pasado el tiempo de bloqueo. | Aparece bloqueada. |

## Tableta (iPad o Android)

| Caso | Pasos | Resultado esperado |
|---|---|---|
| TAB-01 | Recorre todas las secciones en vertical y horizontal. | La navegación se adapta; no hay huecos enormes ni columnas aplastadas. |
| TAB-02 | Gira con un detalle abierto y con una anotación a medias. | Conserva lo abierto y lo escrito. |
| TAB-03 | Pantalla dividida con otra app, en mitad y en un tercio. | Se ve como en un teléfono, sin cortes. |
| TAB-04 | Con teclado físico, anota tres movimientos sin tocar la pantalla. | Se puede de principio a fin y siempre se ve dónde está el foco. |
| TAB-05 | Toca barras y puntos de las gráficas con el dedo. | Muestra el valor; no hace falta pasar un ratón. |

## Teclado de verdad (computadora)

| Caso | Pasos | Resultado esperado |
|---|---|---|
| TEC-01 | Sin ratón: cambia de espacio, abre un movimiento, edítalo y ciérralo. | Todo alcanzable, orden lógico, foco visible, `Esc` cierra y el foco vuelve a donde estaba. |
| TEC-02 | Con distribución **Latinoamérica** o **España**, prueba `Ctrl+K`, `/`, `N`, `?` y en la tabla `Alt+↓`, `Ctrl+D`. Si usas Mac, con `⌘`. | Cada atajo hace lo suyo. Anota los que abren algo del navegador o no responden. |
| TEC-03 | Escribe montos con el teclado numérico, con `,` y con `.`. | Interpreta lo que ves escrito; si no, avisa antes de guardar. |
| TEC-04 | Escribe conceptos con tildes, `ñ` y emojis. Búscalos sin tildes. | Se guardan igual y aparecen en la búsqueda. |
| TEC-05 | En la anotación, pulsa `Ctrl+Enter` dos veces muy rápido. | Un solo movimiento. |

## Lector de pantalla

Usa el que tengas: VoiceOver (iPhone o Mac), TalkBack (Android) o NVDA (Windows, gratuito).

| Caso | Pasos | Resultado esperado |
|---|---|---|
| LEC-01 | Con la pantalla apagada o sin mirar: entra a Inicio y di cuál es el saldo total. | Se oye el nombre de la pantalla, la cifra y su moneda. |
| LEC-02 | Anota una salida sin mirar. | Cada campo y tecla tiene nombre; se anuncia que se guardó y los errores. |
| LEC-03 | Recorre la lista de movimientos. | Cada uno dice fecha, concepto, monto y si entra o sale; los anulados se anuncian. |
| LEC-04 | Entra a una gráfica. | Hay un resumen en palabras o los valores se pueden recorrer. |
| LEC-05 | Abre y cierra una hoja o diálogo. | El lector no se escapa al fondo y el foco vuelve. |

## Impresión y PDF

| Caso | Pasos | Resultado esperado |
|---|---|---|
| PDF-01 | Informe resumido → *Imprimir / PDF* → *Guardar como PDF*, en A4 y en Carta. Abre el archivo. | Sin menús ni botones; nada cortado a la derecha; en una app de PDF el texto se puede seleccionar. |
| PDF-02 | Informe detallado de 12 meses. | Las filas no se parten por la mitad entre páginas; los totales salen una vez y cuadran con la pantalla. |
| PDF-03 | Imprime con la app en modo oscuro y sin *gráficos de fondo*. | Fondo blanco y todo legible. |
| PDF-04 | Imprime desde el iPhone (*Compartir → Imprimir*) y desde Android. | Sale el informe entero, no solo la pantalla visible. |
| PDF-05 | Imprime en papel en una impresora en blanco y negro. | Entradas y salidas se distinguen. |

## Contraseña, respaldo e importación

| Caso | Pasos | Resultado esperado |
|---|---|---|
| RES-01 | Activa una contraseña, guarda la clave de recuperación, bloquea y falla 5 veces seguidas. | Tras 5 fallos obliga a esperar. Entra al esperar y poner la buena. |
| RES-02 | *Olvidé la contraseña* → clave de recuperación escrita a mano, en minúsculas y sin guiones. | Deja poner una contraseña nueva. |
| RES-03 | Descarga un respaldo cifrado, pásalo a **otro equipo** y restáuralo. | Pide la contraseña; saldos y número de movimientos iguales. |
| RES-04 | Intenta restaurar una foto, un CSV renombrado a `.cuadra.zip` y un respaldo al que le borraste un trozo. | Lo rechaza con un mensaje claro y no toca los datos. |
| RES-05 | Importa un `.xls` antiguo, un archivo vacío y uno de más de 25 MB. | Dice por qué no; la app sigue funcionando. |
| RES-06 | Importa dos veces el mismo archivo y anula el segundo lote. | Los saldos vuelven a como estaban tras el primero. |
| RES-07 | Anota un gasto, restaura un respaldo anterior y, en «Copias de este equipo», pulsa «Volver» en la primera. | El gasto vuelve a estar, y lo que había justo antes queda como otra copia. |
| RES-08 | Descarga un respaldo sin contraseña con alguna foto y ábrelo con el programa de ZIP del equipo. | Salen `libro.json` y la carpeta `fotos`, con las fotos legibles. |

## Lo nuevo de la 0.2

Pruébalo cuando esté en la versión de la ronda; si no está, marca *No pude*. Lo que promete cada cosa está en [PLAN-0.2.md](PLAN-0.2.md).

| Caso | Pasos | Resultado esperado |
|---|---|---|
| NUE-01 | Crea un fijo mensual automático el día 31. Mira las próximas fechas. | En meses cortos cae el último día. |
| NUE-02 | Crea un fijo que ya venció ayer. Abre la app en dos pestañas y reabre. | Se registra una sola vez. |
| NUE-03 | Cambia la fecha del equipo dos meses adelante, abre y devuélvela. *(Solo con datos de ejemplo.)* | Registra o pregunta lo atrasado sin duplicar; al volver no se corrompe nada. |
| NUE-04 | Crea una deuda «Me deben», anota un cargo fiado y dos abonos. | El saldo de la deuda cuadra; el fiado no mueve las cuentas, los abonos sí. |
| NUE-05 | Mira la proyección a 30 días y súmala a mano para una cuenta. | Coincide; señala el punto más bajo y su fecha. |
| NUE-06 | Cierra un periodo e intenta anotar, editar y anular dentro de él. | No deja. Reabrir pide motivo y queda en el historial. |
| NUE-07 | Haz un arqueo con una diferencia y registra el ajuste. | El saldo queda igual a lo contado y queda constancia. |
| NUE-08 | Restaura un respaldo en otro equipo y compara la huella del libro. Cambia un movimiento y compara otra vez. | Igual al principio; distinta después. |
| NUE-09 | Escribe «pagué 1,500 de luz ayer con Banco». Prueba también «mil quinientos» y «1.500,50». | Propone un borrador y nunca guarda sin confirmar. Anota lo que entienda mal. |
| NUE-10 | *(Android, instalada)* Comparte un texto desde WhatsApp o Notas hacia Cuadra. | Abre un borrador con ese texto. |
| NUE-11 | *(Android, instalada)* Comparte un Excel y luego una lista de varias líneas hacia Cuadra, con la red apagada. | Los dos abren Traer datos con sus filas. |
| NUE-12 | En Movimientos, guarda el Excel. Ábrelo en Excel, en Google Sheets y en la vista previa del teléfono. | Están Movimientos, Resumen y Cuentas; los totales se ven en los tres sitios y en los dos primeros son fórmulas. |

## Equipos flojos y accidentes

| Caso | Pasos | Resultado esperado |
|---|---|---|
| POC-01 | En el teléfono más viejo o con menos memoria que consigas, carga los ejemplos y usa la app. | Termina de cargar; desplazarse y anotar no se traban. Anota cuánto tardó. |
| POC-02 | Con muchas apps abiertas, cambia a otra y vuelve mientras se cargan los ejemplos o se importa. | Termina o falla con aviso; nunca datos a medias sin decirlo. |
| POC-03 | Cierra la pestaña justo al pulsar *Guardar*, y también durante una importación. Reabre. | El movimiento está entero o no está; la importación, completa o nada. Saldos cuadran. |
| POC-04 | Llena casi todo el almacenamiento del teléfono y anota. | Avisa si no pudo guardar. |
| POC-05 | Abre la app en dos pestañas y pulsa *Usar aquí* de un lado a otro varias veces mientras anotas. | Solo una usa el libro; nada se pierde ni se duplica. |
| POC-06 | En la versión instalada, deja que se publique una versión nueva y acepta *Actualizar*. | Actualiza y los datos siguen. |
| POC-07 | Fechas raras: 29 de febrero, mañana, año 2020. Montos: `0`, `0.01`, `999999999999`, `100-200`. | Acepta lo válido sin redondear; rechaza o avisa lo demás con palabras claras. |
| POC-08 | Nombres de 80 caracteres y conceptos larguísimos sin espacios. | Se recortan o envuelven; nada se sale de la pantalla. |
| POC-09 | Cambia la zona horaria del equipo y mira movimientos ya anotados. | Las fechas no se mueven de día. |
| POC-10 | Activa *reducir movimiento* en el sistema y usa la app. | Sin desplazamientos ni rebotes; a lo sumo fundidos. |
