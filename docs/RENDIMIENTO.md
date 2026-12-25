# Rendimiento

Medidas de la versión 0.2 con un libro ficticio de 100 000 movimientos (3 años, 5 cuentas, unos 160 MB). Equipo: PC con Linux y 16 hilos, compartido con otros trabajos.

**Las cifras de tiempo se tomaron con la máquina muy cargada.** Sirven para comparar antes y después, no como tiempos absolutos. Donde el resultado no es concluyente, se dice.

## Cómo repetirlas

```bash
pnpm bench                               # todo
pnpm bench --solo nucleo                 # o arranque, o navegador
pnpm bench --json antes.json             # guarda las cifras
pnpm bench --contra antes.json           # añade la columna «antes»
pnpm bench --asistente --filas 50000     # solo ensayar, guardar y deshacer
```

`nucleo` usa el SQLite de Node; `navegador`, Chromium con el worker WASM y OPFS reales; `arranque`, la compilación de producción con CPU 4 veces más lenta y red de 1,6 Mbit/s con 150 ms. Respaldo y restauración usan un libro de 20 000. El medidor nació en el commit `a9f1215`, con el código aún sin optimizar.

## Antes y después

### Núcleo (Node, ms de CPU)

Las dos versiones corrieron a la vez. El tiempo de CPU depende mucho menos de la carga que el de reloj.

| Operación | Antes | Después |
| --- | ---: | ---: |
| Movimientos, primera página | 336 | 55 |
| Una cuenta, con saldo corrido | 399 | 30 |
| Ordenados por monto | 405 | 101 |
| Búsqueda de texto | 307 | 65 |
| Lista de espacios con saldo | 70 | 22 |
| Cuentas con saldo | 109 | 19 |
| Resumen de todo por mes | 392 | 123 |
| Informe detallado del mes, una cuenta | 590 | 91 |
| Anotar un movimiento | 304 | 27 |
| Importar 5000 filas: revisar | 781 | 259 |
| Panel de inicio, móvil | 187 | 150 |
| Panel de inicio, año | 369 | 400 |
| Resumen del año por categoría | 89 | 95 |
| Informe detallado del mes | 144 | 145 |
| **Importar 5000 filas: guardar** | 1592 | **1889** |
| **Respaldo (20 000)** | 834 | **1047** |
| Restaurar (20 000) | 4946 | 4694 |

Filtros que llevan de una cifra a sus movimientos, con el mismo libro (primera página y totales, ms de CPU):

| Filtro | Movimientos que trae | ms |
| --- | ---: | ---: |
| Sin filtro | 98 146 | 66 |
| Una deuda, factura, fijo, conciliación, impuesto o compra dividida | 0 | menos de 1 |
| Una selección | 500 | 4 |
| Conciliados / sin conciliar | 0 / 98 146 | 49 / 88 |
| Con foto / sin foto | 0 / 98 146 | 20 / 86 |
| Por completar, todo el libro | 0 | 182 |
| Por completar, este mes | 0 | 6 |

El dinero y lo pendiente, con el mismo libro más 40 fijos y 40 deudas (ms de CPU). `useAttention` se lee en todas las pantallas, después de lo que la persona vino a ver:

| Operación | ms |
| --- | ---: |
| Saldo, apartado y disponible de todas las cuentas (`spaceMoney`) | 12 |
| Lista de cuentas / de espacios | 16 / 12 |
| Lo pendiente (`attention.list`) | 20 |
| Posibles duplicados de 30 días | 11 |
| Lo que conviene mirar al cerrar un mes (`attention.closing`) | 506, de ellos 496 de señales |

Página siguiente, movimientos por día y filtro por categoría no cambian. Guardar una importación sale algo peor: hay un índice más ancho que mantener.

El informe detallado de 12 meses de una cuenta con 10 000 movimientos no terminaba (se cortó tras más de 30 s) y ahora tarda unos 0,2 s: cruzaba cada fila con toda la cuenta.

### Libros (Node, ms de reloj)

100 000 movimientos en tres años, con categorías, ITBIS en el 40 %, 200 deudas y 40 asientos. Una corrida de `src/core/services/books.perf.test.ts` por versión, no a la vez y con la máquina ocupada. «Antes» es la primera versión, que unía todas las tablas en una sola consulta.

| Operación | Antes | Después |
| --- | ---: | ---: |
| Balanza del año | 1581 | 457 |
| Balanza de todo | 1962 | 435 |
| Resultados del mes | 59 | 17 |
| Resultados del año | 249 | 172 |
| Balance general | 1116 | 467 |
| Balance general, con el año pasado | 2010 | 450 |
| Flujo de efectivo del año | 265 | 209 |
| Mayor de Caja, todo | 1279 | 190 |
| Mayor de Ventas, el año | 901 | 195 |
| Diario, primera página | 22 | 12 |
| Comprobador | 985 | 492 |
| Paquete para exportar el año | 3915 | 2994 |

El tope de la prueba es de 2 s por pantalla. No se ha medido en el navegador, donde las demás lecturas de esta página salen más lentas que en Node.

### Herramientas del asistente (Node, ms de procesador)

El despacho de ejemplo con 50 000 movimientos más en tres años (`src/core/agent/agent.perf.test.ts`). La máquina estaba muy cargada: la cifra es la mejor de catorce vueltas en las lentas y de tres en las demás. No se ha medido con la máquina libre ni en el navegador.

| Llamada | ms |
| --- | ---: |
| Contexto, por venir, presupuesto, pendientes, historial del mes | 8 a 40 |
| Buscar, sin filtro / por texto / por monto | 38 / 61 / 186 |
| Resumir este mes / este año comparado / todo por categoría / todo por persona | 9 / 105 / 255 / 267 |
| Gastos pequeños de doce meses | 142 |
| Personas / una ficha | 39 / 66 |
| El mes fiscal | 49 |
| Resultados / balance comparado / balanza de todo / revisión de todo | 40 / 96 / 210 / 228 |
| Cierre del mes / señales de todo el libro | 299 / 291 |

Los gastos pequeños pasaron de 210–240 a 115–140 ms (mismo equipo, con menos carga que la de la tabla): la mayor parte era decir de qué grupo es cada concepto, probando 150 frases por palabra. El cierre y las señales, en ese equipo, quedan en 205–275 ms. Lo que pesa son dos lecturas del libro entero: ordenar para hallar duplicados y juntar los montos por categoría. No se vio un plan mejor sin otro índice, que se pagaría en cada alta.

Las señales y el cierre pasaban de 550 ms. Buscar duplicados en todo el libro abría cada movimiento; ahora lo que no está dividido sale del índice (de 322 a 184 ms, medidas seguidas).

### Navegador (WASM y OPFS, ms de reloj)

Una corrida de cada versión, seguidas. La segunda es anterior al último cambio de índices y al del saldo corrido.

| Operación | Antes | Después |
| --- | ---: | ---: |
| Movimientos, primera página | 762 | 358 |
| Una cuenta, con saldo corrido | 691 | 185 |
| Búsqueda de texto | 554 | 237 |
| Cuentas con saldo | 210 | 28 |
| Panel de inicio, móvil | 749 | 419 |
| Panel de inicio, año | 1239 | 647 |
| Anotar un movimiento | 395 | 41 |
| Importar 5000 filas: guardar | 1039 | 905 |

- **Últimos movimientos del panel, en frío:** de 450-2000 ms a 2-6 ms dentro del worker.
- **Restaurar:** con 100 000 movimientos, la versión anterior no acabó en más de 6 minutos. La actual restaura 20 000 en 4-7 s. No hay medida de las dos con el mismo tamaño.
- **Caché de 16 MB** (dos pares con 20 000): restaurar baja de 9,4-11,4 s a 3,9-6,8 s y respaldar de 2,6-3,9 s a 1,3-1,8 s. En las consultas no se nota.

### Ensayar y deshacer (libro de 50 000 movimientos, ms de reloj)

| Operación | Navegador | Hilo parado | Node | Rust |
| --- | ---: | ---: | ---: | ---: |
| Anotar uno a mano y anularlo, para comparar | 25 | 0 | 15 | 10 |
| Ensayar 1 movimiento | 17 | 0 | 9 | 10 |
| Ensayar 50 movimientos | 784 | 3 | 320 | 399 |
| Guardar los 50 ensayados | 622 | 0 | 364 | 366 |
| Historial: lo hecho con un asistente | 27 | 0 | 9 | 10 |
| Deshacer esos 50 | 464 | 0 | 129 | 155 |

«Hilo parado» es lo más que tardó de más un latido de 5 ms en el hilo de la pantalla: no se congela, porque SQLite va en su worker. Mientras dura, las demás lecturas esperan. «Rust» es `src-tauri/src/db.rs` compilado sin optimizar y hablando JSON por una tubería, sin WebKit: falta medirlo dentro de la aplicación de escritorio, donde cada uno de los 1063 viajes cuesta algo más.

### Arranque

| | Antes | Después |
| --- | ---: | ---: |
| Descargado hasta ver el saldo (KB) | 945-1050 | 866 |
| Peticiones hasta ver el saldo | 58-67 | 21 |
| Bloque `core` (KB, gzip) | 101 | 84 |
| En frío (s), dos corridas | 8,7 y 7,4 | 7,7 y 7,6 |
| En caliente (s), dos corridas | 3,7 y 3,8 | 3,7 y 3,0 |
| Memoria de la pestaña (MB) | 67-74 | 68-71 |

La bajada de descarga y peticiones es firme; **la mejora en segundos no está demostrada**. Con la máquina menos cargada, la versión anterior dio 6,6 s en frío y 2,0 s en caliente. Estas corridas usan un libro de 5000 movimientos y son anteriores a que el saldo dejara de esperar a la lista de espacios. El service worker guarda lo mismo que antes (3 MB).

## Respaldo con fotos

En Node, con fotos de 300 KB que no se pueden comprimir. Los tiempos de después se tomaron con la máquina muy cargada; la memoria no depende de eso.

| 500 fotos (146 MB) | Antes | Después |
| --- | ---: | ---: |
| Exportar | 10,6 s · 1,9 GB | 5,4 s · 310 MB |
| Restaurar | sin medir | 34,6 s · 330 MB |
| Exportar cifrado | sin medir | 17,9 s · 318 MB |
| Restaurar cifrado | sin medir | 64,0 s · 356 MB |
| Archivo | 197 MB | 148 MB |

Con 250 fotos, restaurar pedía antes 1,7 GB. Falta medirlo en un navegador y en un teléfono.

### Resumen (Node, 50 000 movimientos, la mejor de nueve, ms)

Lo que se lee al abrirlo. El de antes traía doce meses de una sola cifra; el de ahora, seis meses por categoría con las tres.

| Lectura | Antes | Después |
| --- | ---: | ---: |
| La cifra y el dibujo | 87 | 53 |
| Todo el libro por categoría | sin medir | 83 |

## Segunda tanda (50 000 movimientos, 2026-12-24)

Cada «antes» y «después» se midió en el mismo equipo, compartido; los de CPU sirven para comparar entre sí.

| Operación | Antes | Después |
| --- | ---: | ---: |
| Ensayar un gasto por la puerta del asistente (Node, ms de reloj) | 405 | 111 |
| Ensayar veinte | 569 | 306 |
| Buscar «zzzz yyyy 7777», sin resultados (Node, ms de CPU, con 1 500 contactos) | 146 | unos 80 |
| Buscar «zzzz» / «l» | 87 / 83 | 28 / 23 |
| Buscar «luz enero» / «2150» / «juana 500» | 88 / 85 / 124 | 29 / 27 / 62 |
| Abrir Movimientos (Chromium, ms) | unos 170 | 142 |
| Bajar por Movimientos a 600 px por cuadro: estilo / hilo principal (ms de CPU por cuadro) | 7,6 / 15,5 | 4,5 / 13,2 |

Qué cambió de fondo:

- **Ensayar.** La costumbre sale de un índice por concepto en vez de ordenar el libro con una función de ventana, y los impuestos solo se miran para las opciones de lo que se anota.
- **Buscar.** La lista de contactos dejó de recorrer todas las opciones por cada una, y las tildes solo se quitan de los textos que las tienen.
- **Migración 012.** Dos índices nuevos y uno más ancho: la base crece un 7 % y anotar 5 000 filas de golpe, en SQLite a secas, tarda entre un 13 y un 30 % más (unos 10-20 µs por fila). La importación desde la app no se ha medido.
- **Estilos.** Un `:has()` delante de «cualquier cosa» (`> *`, `> :last-child`) restila de más con cada fila que entra, aunque la regla sea de otra pantalla. Lo vigila `src/ui/hasSelectors.test.ts`.

Sin medir: ensayar y buscar en el navegador y en el escritorio; filtrar y cambiar de mes en Movimientos; `queries.perf` y `books.perf` tras los cambios. Con la CPU a un cuarto, bajar a 600 px por cuadro daba 83 ms por cuadro antes del arreglo de estilos y no se ha repetido; a 150 px iba a 17.

Probado y sin provecho: guardas `EXISTS` en la búsqueda, compartir sus subconsultas en una CTE materializada (2 ms), `:focus-within` y `@property` para la regla de la cabecera. Quitar todos los `:has` dejaría el estilo en 2,2 ms; lo que queda está repartido entre muchas reglas.

Pendiente, sin empezar: la vista de año del Inicio (400 ms con 100 000; meta 200), los avisos de cambios (`tell()`, crece al cuadrado), las señales (`signals.list`) y `useAttention`. Buscar sin resultados sigue por encima de la meta de 50 ms: quedan dos pasadas y media por el libro.

## Qué se cambió

- **Índices (`003_perf_indexes.sql`).** Saldos, totales y saldo corrido salen del índice sin abrir cada fila, y el listado por fecha sale ya ordenado. Se quitó `tx_ws_desc`, que nadie usaba.
- **Saldo corrido.** Parte del acumulado de la cuenta y abre solo las filas de la página.
- **Restauración.** Inserta en bloques de 200 filas. En un ensayo aislado bajó los temporales escritos de 572 MB a entre 20 y 52 MB por cada 20 000 filas; en Node el total apenas cambia.
- **Primera pantalla.** Los libros de ejemplo se descargan al cargarlos, los bloques de la app se piden desde el HTML, el service worker se instala 5 s después de abrir el libro y la lista de espacios deja pasar antes al panel.

## Qué lo vigila

`src/core/services/queryPlans.test.ts` comprueba índices y viajes al motor, sin cronómetro. `queries.perf.test.ts` tiene un tope holgado de 1 s con 20 000 movimientos, `books.perf.test.ts`, de 2 s con 100 000, y `agent.perf.test.ts`, de 300 ms en calma con 50 000.

## Límites conocidos

- Falta repetir todo con la máquina libre, sobre todo el arranque. Tampoco se ha medido en un teléfono real.
- La parte `navegador` del medidor no se ha vuelto a ejecutar desde que respaldo y restauración usan un libro aparte, y no está comprobado que `pnpm bench` completo quepa en un minuto.
- Buscar texto y ordenar por monto recorren todo el espacio: crecen con el libro.
- La primera lectura del panel tras abrir la app lee el índice entero desde disco (0,5-1,5 s con 100 000 movimientos y la máquina cargada).
- La caché ampliada solo está en el worker web, no en el escritorio.
