# Plan de Cuadra 0.2: «Por venir, bajo llave»

Rama: `feat/cuadra-0.2`. Este documento manda sobre [PLAN.md](PLAN.md) en lo que lo contradiga. La arquitectura y el diseño siguen en [ARCHITECTURE.md](ARCHITECTURE.md) y [DESIGN.md](DESIGN.md).

## 1. De dónde sale

Lo que el equipo habló el 22 de diciembre de 2026 y qué se hace con cada punto:

| Punto | Decisión |
|---|---|
| Revisión general y mejora de detalles | Auditoría de núcleo, datos e interfaz; los fallos confirmados se corrigen con prueba |
| Animaciones | Sistema de movimiento propio (sección 5) |
| Protecciones antifraude | Integridad verificable, cierre de periodo, arqueo y señales (sección 3) |
| Optimización | Mediciones antes y después con 100 000 movimientos; arranque y peso |
| Conectar cuentas de banco | **No, por ahora.** El equipo prefiere mantener baja la responsabilidad mientras el proyecto crece. No se piden credenciales ni hay conexión con ningún banco |
| «Pseudo seguimiento»: lo que ganas al mes, lo que debes, gastos fijos que se descuentan solos | Fijos, deudas y proyección (sección 2) |
| «En el sistema ya hay algo así» (recurrentes) | No lo había: PLAN.md lo dejó fuera. Se construye ahora |
| «Que se lo diga a su IA favorita» | Captura por texto (sección 4). La IA la pone el usuario, fuera de Cuadra; la app solo entiende texto, en el dispositivo |
| «Los datos quedan en el dispositivo» | Se mantiene. Sin servidor |
| «La sincronización compara que los datos estén bien» | No hay sincronización. Sí una **huella** del libro para comparar dos dispositivos (sección 3) |
| Que trabajemos los cinco | Reparto en [EQUIPO.md](EQUIPO.md); guía para clonar y ejecutar; integración continua en cada PR |

## 2. Por venir: fijos, deudas y proyección

Vocabulario de interfaz: **Por venir** (la sección), **Fijo** (movimiento que se repite), **Deuda** («Debo» / «Me deben»), **Proyección**. En código: `schedule`, `debt`, `forecast`.

- **Fijo:** entrada, salida o transferencia que se repite. Frecuencia: cada n días, semanas, meses o años; en mes admite varios días (quincena = 15 y último). Un día 31 cae en el último día del mes. Ajuste opcional si cae en fin de semana. Fin por fecha o por número de veces.
- **Modo:** `auto` lo registra solo cuando llega la fecha; `confirm` lo deja en «Por registrar» para confirmar o corregir el monto (luz, agua). Monto estimado implica `confirm`.
- **Registro idempotente:** una fila por (fijo, fecha). Abrir la app dos veces, en dos pestañas o tras un corte nunca duplica. Si hay más de 31 atrasados, se preguntan en bloque. Si la fecha cae en un periodo cerrado, queda por confirmar.
- **Deuda:** libreta con alguien: cargos y abonos. Cubre préstamos, tarjetas y el fiado del colmado. Un cargo puede no mover dinero (fiado) o estar ligado a un movimiento (préstamo recibido). Un abono es un movimiento real. Un fijo puede estar ligado a una deuda y cada pago la baja.
- **Proyección:** saldo día a día a 30, 60 o 90 días con lo ya fechado a futuro, los fijos y las deudas con vencimiento. Muestra el punto más bajo y cuándo.

## 3. Integridad y antifraude

**Modelo de amenaza, dicho sin adornos.** Cuadra es local: quien controla el equipo y sabe editar SQLite puede reescribirlo todo. Lo que sí se puede es que **no pase desapercibido** y que lo cotidiano (borrar, cambiar después, antedatar) deje rastro o esté impedido.

1. **Cadena del historial.** Cada acción lleva `hash = SHA-256(posición, hash anterior, contenido)`. Cada movimiento tiene su sello con el contenido que dejó la última acción. Verificar recorre la cadena, recalcula los sellos y comprueba que no falten números.
2. **Anclas fuera del equipo.** La cadena sola no basta (se puede recalcular entera). El **código de verificación** sale impreso en informes y cierres y viaja en los respaldos: si alguien reescribe el libro, el código del papel deja de cuadrar.
3. **Huella del libro.** Código corto para comparar dos dispositivos o un respaldo restaurado.
4. **Cierre de periodo.** Hasta la fecha cerrada no se crea, edita, anula ni restaura nada. Lo impide el núcleo y también un trigger. Reabrir exige motivo (y contraseña si hay) y queda en el historial.
5. **Arqueo de caja.** Contar billetes y monedas, comparar con el saldo esperado, anotar la diferencia y, si se quiere, registrar el ajuste.
6. **Señales.** Reglas explicables, sin puntuaciones mágicas: antedatados, montos rebajados después, anulaciones tardías o tras un arqueo, montos fuera de lo habitual en su categoría, posibles duplicados, saltos de numeración. Cada señal dice por qué salió y se puede marcar como revisada.

## 4. Captura por texto

«pagué 1,500 de luz ayer con Banco» → borrador de salida con monto, fecha, cuenta y categoría. Determinista, en español, sin red. Sirve para: escribir una línea, pegar varias (van a la tabla de captura), recibir texto compartido desde otra app en Android (`share_target`) y pegar lo que ordenó una IA con un prompt que la app deja copiar. **Nunca guarda sin que la persona confirme.**

## 5. Diseño: Material 3 Expressive con la voz de Cuadra

La interfaz adopta los fundamentos de **Material 3 Expressive** (roles de color tonales, escala de formas, tipografía con énfasis, movimiento por resortes, componentes grandes y amables). No es una copia de una app de Google: se conserva lo que hace a Cuadra reconocible (bosque y lima, el resaltador bajo la cifra que importa, la doble raya, el sello de cuadre).

**Vara de medir.** Alguien que nunca vio la pantalla dice en tres segundos qué es, qué cifra importa y qué puede hacer. Si no, la pantalla está mal.

- **Una jerarquía por pantalla:** una cifra o un objeto protagonista, una acción principal. El resto se subordina o se va.
- **Sin texto de relleno.** Nada de subtítulos que repiten el título, párrafos explicativos, ayudas permanentes, etiquetas sobre etiquetas ni rótulos decorativos. Si algo necesita explicación, primero se rediseña. Solo se escribe lo que evita un error o informa de una consecuencia.
- **Agrupar con forma y tono, no con líneas ni cajas dentro de cajas.** Contenedores tonales, listas segmentadas (esquinas grandes por fuera, pequeñas por dentro), aire.
- **Un componente por función en toda la app.** Elegir entre 2 a 5 opciones, filtrar, confirmar, editar un monto o elegir fecha se hace siempre igual.
- **Color con significado:** primario para la acción, contenedores tonales para agrupar, y entrada, salida, transferencia y aviso siempre acompañados de signo, icono o texto.
- **Movimiento por resortes** que explica qué cambió: la forma cede al pulsar, el contenedor se transforma en su detalle, la cifra rueda, el resaltador se traza, el sello se estampa. Solo `transform`, `opacity` y `clip-path`; interrumpible; nunca retrasa la captura; con movimiento reducido, fundido.
- **Accesibilidad como requisito:** WCAG 2.2 AA, 48 px táctiles, teclado completo, lector de pantalla, colores forzados. El texto del sistema al 200 % se deja para cuando las pantallas estén fijas (`DESIGN.md`).
- **Navegación corta.** Ocho destinos en escritorio y cuatro más «Más» en el teléfono, siempre con etiqueta; Ajustes va al pie. El cuarto sitio del teléfono depende de la plantilla: **Personas** en un negocio, **Análisis** en lo demás. Todo lo demás, a dos toques. El mapa completo está en la sección 9.
- **El sitio web usa los mismos tokens.** App y sitio se reconocen como la misma cosa.

## 6. Plataformas

Web/PWA sigue siendo la principal. Escritorio con Tauri y, nuevo, APK de Android con la misma cáscara. El sitio público vive en la raíz de Pages y la app pasa a `/app/`, sin que nadie pierda datos ni enlaces.

## 7. Licencia

Se queda en MIT, que ya es de las más permisivas. Copiar código GPL/AGPL obligaría a una licencia **más** restrictiva, así que de esos proyectos solo se toman ideas; de los permisivos (Actual Budget, ezBookkeeping…) se puede adaptar código con su aviso en `THIRD_PARTY_LICENSES.md`.

## 8. Fuera de 0.2

Conexión bancaria, sincronización en la nube, multiusuario, IA integrada, cobros con tarjeta, varias monedas por espacio, nómina, inventario y firma o envío de comprobantes electrónicos a la DGII.

## 9. Uso profesional

**La vara.** Un contador tiene que poder recibir el libro de su cliente y trabajar con él sin rehacerlo. Y quien solo quiere saber en qué se le va el dinero no tiene que ver una palabra de contabilidad.

### 9.1 Un libro, dos lecturas

La persona anota como siempre: entró, salió, me deben, debo. La **partida doble se deriva** de esos movimientos, deudas y facturas cada vez que se pide. No se guarda. Así los libros nunca pueden decir algo distinto de lo que se anotó, y no hay dos sitios que mantener de acuerdo.

Solo se guarda lo que no se puede deducir: el catálogo de cuentas, a qué cuenta del catálogo va cada cosa y los asientos de ajuste.

| Lo que pasó | Debe | Haber |
|---|---|---|
| Entrada | la cuenta de dinero | su categoría, y el impuesto por pagar aparte |
| Salida | su categoría, y el impuesto adelantado aparte | la cuenta de dinero |
| Transferencia | destino | origen |
| Saldo inicial | la cuenta de dinero | capital inicial |
| Me deben, sin mover dinero | cuentas por cobrar | la categoría del cargo |
| Debo, sin mover dinero | la categoría del cargo | cuentas por pagar |
| Abono de una deuda | contra cuentas por cobrar o por pagar | lo que pase de la deuda es interés y va a su categoría |
| Factura emitida | cuentas por cobrar | ventas e impuesto por pagar |
| Deuda perdonada | incobrables si me debían; cuentas por pagar si debía yo | cuentas por cobrar; otros ingresos |
| Arqueo con ajuste | faltantes y sobrantes, contra la caja | |

- Una cuenta de tipo tarjeta es un pasivo. Las demás cuentas de dinero son activo.
- Lo que no tiene categoría va a «Sin clasificar», y se ve. Nunca se descarta nada para que cuadre.
- Los resultados de años anteriores se calculan al vuelo. No hay asiento de cierre que olvidar.
- Un asiento de ajuste no puede tocar una cuenta de dinero: el dinero solo se mueve con movimientos. Depreciación, provisiones y reclasificaciones, sí.
- **Los libros van en base devengada** (cuando nace la obligación) y los **informes de siempre en base de efectivo** (cuando se mueve el dinero). Cada documento dice en cuál está.

Salen de ahí: libro diario, mayor, balanza de comprobación, estado de resultados, balance general y flujo de efectivo, con comparación entre periodos, y un paquete en Excel para el contador.

### 9.2 Las piezas

| Pieza | Qué hace | Cómo se nota que está bien |
|---|---|---|
| **Contactos** | La ficha de clientes y suplidores (RNC o cédula, teléfono, días de crédito) cuelga de la persona que ya se elegía al anotar | «Te debe» y «le debes» de cada uno, con su historia |
| **Impuestos** | ITBIS dentro del total y retenciones, por movimiento. Sale solo de la categoría | El reporte del mes dice cuánto toca pagar y de qué movimientos sale |
| **Comprobantes** | NCF y e-NCF validados en su forma. Formatos 606 y 607 listos para cargar | Avisa del que falta o se repite antes de exportar |
| **Facturas y cotizaciones** | Se escriben, se emiten con número seguido y quedan fijas. El cobro parcial o total baja el saldo | PDF limpio con logotipo. Una factura emitida no se edita, se anula |
| **Conciliación** | Se trae el estado de cuenta (CSV, Excel, OFX o texto pegado) y se empareja solo. Lo que falta se anota desde ahí | Termina cuando la diferencia es cero, y lo conciliado queda fijo |
| **Presupuesto** | Un tope por categoría que vale hasta que se cambie | Se ve lo que queda, no lo que se gastó |
| **Apartados** | Dinero separado para algo sin moverlo de la cuenta | El disponible de la cuenta lo descuenta |
| **Fotos** | El recibo pegado al movimiento, comprimido y dentro del libro y del respaldo | Se ve sin salir del movimiento |
| **Dividir** | Una compra que va a varias categorías | La suma siempre es la del recibo |

Todo lo anterior entra en el historial, en la huella del libro y en el respaldo, y respeta los periodos cerrados.

### 9.3 Dónde vive cada cosa

- **Inicio** · qué tengo, qué viene y qué hay pendiente.
- **Movimientos** · lista, captura rápida, tabla, lotes. El detalle tiene la foto, los impuestos y dividir.
- **Por venir** · agenda, fijos, proyección, presupuesto y apartados.
- **Cuentas** · saldos y disponible, arqueo y conciliación de cada una.
- **Personas** · contactos con lo que te deben y les debes, y sus facturas. Las deudas viven aquí.
- **Análisis** · resumen, informes, libros e impuestos.
- **Control** · señales, cierres, verificación e historial.
- **Ajustes** · campos, plantillas, importar, respaldo, seguridad, apariencia.

Las piezas que un espacio personal no necesita (libros, impuestos, facturas) no estorban: un espacio las tiene puestas o no, lo decide la plantilla con la que nace y se cambia con un interruptor.

### 9.4 Para quien solo quiere ordenar su dinero

- **Unas preguntas al empezar.** Para qué la quieres, cómo te llega el dinero, en qué se te va. Se tocan, se pueden saltar y nada sale del aparato. De ahí salen los módulos, la barra del teléfono, las categorías y las tarjetas de Inicio. Quien organiza su sueldo no ve facturas; quien vende sola no ve lo pensado para un contador. Se vuelve a contestar en Ajustes y nunca borra nada.
- **Suscripciones.** Se detectan en lo ya anotado. Cuánto suman al mes y al año, cuál subió de precio y qué prueba está por acabarse.
- **Gastos hormiga.** Lo pequeño que se repite, con su total del mes y del año. Un dato, nunca un regaño.
- **Hasta que cobres.** Cuánto queda para gastar hasta el próximo ingreso, y cuánto es por día.
- **Lo de aquí.** El san con sus turnos, el corte y la fecha límite de la tarjeta, el doble sueldo y el 0.20 % por transferir a otros.

### 9.5 Límites dichos

Cuadra prepara y ordena; no declara por nadie. Los formatos para la DGII se generan con lo anotado y los revisa quien los firma. Un NCF se valida en su forma, no contra la DGII, porque eso necesita red.

## 10. Una sola app por dentro

Cada pieza nueva se conecta con las demás por los mismos sitios. Sin bus de eventos, sin tareas de fondo y sin tablas de resultados guardados: todo se deriva del libro.

| Qué | Dónde vive | Quién lo lee |
|---|---|---|
| **Cuánto hay.** El saldo es hasta hoy; lo ya fechado va aparte | `services/balances.ts` | Inicio, Cuentas, Espacios, arqueo, conciliación, proyección y libros |
| **Qué se repite.** Una regla de duplicado | `core/duplicates.ts` | Anotar, importar, señales y cierre |
| **Qué hay pendiente.** Una lista con su urgencia y su enlace | `services/attention.ts` | Inicio, insignias, avisos del sistema y cierre |
| **Qué acaba de pasar.** Acción y hechos tras cada escritura | `ChangeEvent` | Refresco, momentos y avisos |
| **Qué no se puede romper.** Lo contado, conciliado, facturado o cerrado | `services/movement-guard.ts` | Anular, editar y restaurar, uno a uno y en lote |
| **Qué se rellena solo.** La costumbre, el impuesto y el contacto | `core/autofill.ts` | Formulario, tabla, texto e importación |
| **A dónde lleva.** Toda cifra, fila y aviso se abre | `registry/links.ts` | Todas las pantallas |

`services/convergence.test.ts` comprueba, sobre cada libro de ejemplo, que la misma cifra sale igual por todos los caminos. Cada pieza nueva añade su fila.

**Reglas que valen en toda la app**

- El cierre avisa de lo que falta y nunca impide cerrar. Lo pendiente queda escrito en el cierre.
- Enlazar un movimiento con un fijo, una deuda o una línea del banco se propone y se acepta con un toque. Nunca se hace solo.
- Lo reversible se hace y se deshace. Solo pregunta antes lo que toca algo contado, conciliado o facturado.
- Una deuda abierta por persona y lado, con sus facturas dentro.

## 11. Avisos y momentos

Un hecho del libro tiene dos salidas. Si pide algo, es un **aviso**: una fila en Pendientes que se va sola cuando el libro dice que ya está. Si termina algo, es un **momento**: una respuesta en el sitio donde pasó, una vez.

- **Sin servidor.** El libro no cambia con la app cerrada, así que los avisos de los próximos 35 días se calculan al salir y valen hasta la próxima apertura. En Android los muestra el sistema; en la web, lo que cada navegador permita, dicho tal cual en Ajustes.
- **Sin montos** en los avisos del sistema. La pantalla bloqueada la ve cualquiera.
- **Uno al día como mucho**, agrupado, y se puede posponer hasta siete días.
- **Cada gesto significa una cosa.** La cifra rueda porque la acabas de cambiar. El resaltador señala la que importa. La doble raya cierra un total. **El sello** solo sale cuando dos cuentas hechas por separado dan lo mismo: arqueo exacto, conciliación en cero, verificación, lote con control, respaldo releído e importación que coincide con su archivo.
- **Sin confeti, medallas, rachas ni felicitaciones.** Celebrar es parar un segundo en la cifra que lo merece.

## 12. Fases

| Fase | Qué queda hecho | Cómo se sabe que terminó |
|---|---|---|
| **1. Cimientos** | Núcleo con integridad, fijos, deudas y proyección; captura por texto; sistema visual nuevo; escritorio y Android; sitio público | Unido y con sus pruebas en verde |
| **2. Tejido** | La sección 10 entera, la migración 005, ocho destinos, volver siempre a donde estabas, una sola pieza por función | La prueba de convergencia pasa sobre cada libro de ejemplo |
| **3. Oficio** | Libros, conciliación, contactos, facturas, presupuesto, apartados, fotos y dividir. Perfil fiscal, comprobantes, 606, 607 y 608, IR-17 y reglas con fecha. Cartera de clientes, abrir el libro de un cliente y devolvérselo con propuestas. Cerrar el día y fiar en tres toques. Perfil al empezar, suscripciones, gastos hormiga, san | Un contador recibe un libro, encuentra lo dudoso, lo corrige y lo devuelve sin salir de Cuadra |
| **4. Pantallas** | Cada área rehecha sobre las piezas comunes, buscador universal, primera vez y llegada desde Excel | Los doce recorridos, a 390 y a 1440, con teclado y con lector |
| **5. Avisos y momentos** | La sección 11 en las tres plataformas | Un aviso real en un teléfono con la app cerrada |
| **6. Calidad** | Datos de ejemplo de todo lo nuevo, pruebas de punta a punta, rendimiento con 100 000 movimientos, revisión de gente y modelos que no lo construyeron, guía y textos legales al día | Nada abierto que haga perder datos, dé una cifra falsa o deje a alguien sin salida |

Las fases se solapan. Lo que manda es el orden de dependencias: primero la definición única de cada cifra y después las pantallas que la enseñan.
