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
- **Accesibilidad como requisito:** WCAG 2.2 AA, 48 px táctiles, teclado completo, lector de pantalla, texto del sistema al 200 %, colores forzados.
- **Navegación corta.** Hasta cinco destinos en móvil y siete en escritorio, siempre con etiqueta. Todo lo demás, a dos toques. Mapa: **Inicio** · **Movimientos** (con lotes y captura en tabla dentro) · **Por venir** (agenda, fijos, deudas) · **Análisis** (resumen e informes) · **Cuentas** · **Control** (señales, cierres, arqueo, verificación, historial) · **Ajustes** (campos, plantillas, importar, respaldo, seguridad, apariencia).
- **El sitio web usa los mismos tokens.** App y sitio se reconocen como la misma cosa.

## 6. Plataformas

Web/PWA sigue siendo la principal. Escritorio con Tauri y, nuevo, APK de Android con la misma cáscara. El sitio público vive en la raíz de Pages y la app pasa a `/app/`, sin que nadie pierda datos ni enlaces.

## 7. Licencia

Se queda en MIT, que ya es de las más permisivas. Copiar código GPL/AGPL obligaría a una licencia **más** restrictiva, así que de esos proyectos solo se toman ideas; de los permisivos (Actual Budget, ezBookkeeping…) se puede adaptar código con su aviso en `THIRD_PARTY_LICENSES.md`.

## 8. Fuera de 0.2

Conexión bancaria, sincronización en la nube, multiusuario, IA integrada, cobros, varias monedas por espacio.
