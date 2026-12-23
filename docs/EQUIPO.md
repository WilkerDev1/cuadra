# Reparto del trabajo

Cinco frentes, uno por persona. Cada frente tiene dueño: decide, prueba y responde por esa parte. Quién lleva cuál se anota en el tablero del equipo, no aquí.

Nadie revisa su propio frente. El PR de A lo revisa B, el de B lo revisa C, y así hasta E, que lo revisa A.

## Antes de elegir

Todos hacen esto primero, en su propia máquina:

1. Seguir [Primeros pasos](PRIMEROS-PASOS.md) hasta abrir la app con datos de ejemplo.
2. Usar Cuadra tres días con gastos propios. Lo que confunda se anota tal como pasó, sin arreglarlo todavía.
3. Abrir un issue por cada fallo, con la plantilla **Fallo**.

## Los frentes

### A. Teléfonos

Que anotar un gasto en la calle tarde menos que sacar una libreta.

- Pasar las rondas de Android, iPhone y tableta de [Pruebas manuales](PRUEBAS-MANUALES.md) en aparatos de verdad.
- Medir cuánto se tarda en anotar un gasto, con cinco personas ajenas al proyecto y sin ayudarlas.
- Comprobar la instalación, compartir un mensaje hacia Cuadra y lo que ocurre sin conexión.

Archivos: `src/features/capture`, `src/ui`, `src-tauri`.
**Terminado cuando** la mediana de esas cinco personas baja de 10 segundos y no queda un fallo grave abierto en teléfonos.

### B. Windows e importación

Que quien lleva sus cuentas en Excel se pueda mudar en una tarde.

- Pasar las rondas de Windows e impresión, y probar el instalador en un equipo sin herramientas de programación.
- Reunir archivos reales de Excel y extractos de bancos, **con los datos cambiados**, y convertir en prueba cada uno que falle.
- Escribir la guía para mudarse desde Excel.

Archivos: `src/features/import`, `src/core/services/importCsv.ts`, `docs/guia`.
**Terminado cuando** diez archivos distintos entran sin tocarlos a mano y sus totales coinciden con los del original.

### C. Accesibilidad y textos

Que se entienda a la primera, se vea quien se vea delante de la pantalla.

- Recorrer la app entera solo con teclado, con lector de pantalla y con la letra al 200 %.
- Leer todos los textos en voz alta y quitar lo que sobra. Si una pantalla necesita una explicación, el problema es la pantalla.
- Mantener la guía al día con la app.

Archivos: `src/i18n/es`, `docs/guia`, `e2e`.
**Terminado cuando** los cinco recorridos principales se completan sin ver la pantalla y sin ratón.

### D. Dinero

Que los números estén bien. Siempre.

- Llevar un mes de un negocio real o inventado en Cuadra y, en paralelo, en una hoja de cálculo. Comparar cada semana.
- Comprobar a mano fijos, deudas, proyección y cierres: meses de 28 y 31 días, pagos parciales, cobros atrasados, varias monedas.
- Convertir cada diferencia en una prueba antes de arreglarla.

Archivos: `src/core/services`, `src/core/money.ts`, `src/core/dates.ts`.
**Terminado cuando** el mes cuadra al centavo y cada caso raro encontrado tiene su prueba.

### E. Confianza y publicación

Que nadie pueda cambiar un libro sin que se note, y que cada versión salga bien.

- Atacar tu propio libro: editar la base a mano, cambiar un respaldo, borrar una fila, mover el reloj. Cuadra tiene que avisar, y donde no pueda debe decirlo.
- Llevar las versiones: revisar que el CI esté en verde, publicar, y comprobar el instalador y el sitio después.
- Mantener al día dependencias y licencias de terceros.

Archivos: `src/core/integrity`, `.github`, `scripts`, `site`.
**Terminado cuando** todo ataque de la lista se detecta o está documentado como límite, y otra persona puede publicar una versión siguiendo solo lo escrito.

## Cada semana

- Un PR por persona como mínimo, aunque sea pequeño.
- Un reporte en el tablero con tres cosas: qué se probó y en qué aparato, qué se encontró (enlace al issue) y qué sigue.
- Una prueba cuenta cuando hay algo que enseñar: una captura, un vídeo corto, un issue o un PR.

## Usar una IA

Está permitido y se dice en el PR. Quien lo abre explica cada línea con sus palabras y ha probado el resultado a mano. Los límites están en [CONTRIBUTING.md](../CONTRIBUTING.md#trabajar-con-una-ia-sin-que-haga-de-más).
