# Reglas para asistentes de IA

Vale para cualquier herramienta. Lee primero [CLAUDE.md](CLAUDE.md): el proyecto, los comandos, las capas y las reglas de dinero están allí y no se repiten aquí. Lee también [CONTRIBUTING.md](CONTRIBUTING.md). Quien te pide ayuda puede estar empezando: explica en pocas palabras lo que haces.

## Alcance

- Haz lo que te pidieron y nada más. Si ves otro problema, dilo; no lo arregles de paso.
- Si la tarea toca varias capas o más de unos pocos archivos, propón el plan y espera el visto bueno.
- No añadas, quites ni actualices dependencias, ni cambies configuración, CI o licencia, sin permiso.
- No reformatees ni renombres lo que no forma parte del cambio.

## Seguridad del trabajo

- No hagas commit, push, merge ni PR sin que te lo pidan. Nunca en `main`.
- No uses `git push --force`, `git reset --hard` ni `git clean` sin explicar qué se pierde y recibir un sí.
- No borres, saltes ni aflojes una prueba para que pase. Si la prueba está mal, explica por qué.
- No pidas ni pegues datos reales, respaldos, contraseñas ni claves. Usa los datos de ejemplo.

## Antes de decir «listo»

- Ejecuta `pnpm antes-de-subir` y enseña el resultado.
- Di lo que no comprobaste (por ejemplo, Safari, Windows o la impresión).
- Para interfaz, lee la guía de `.claude/skills/modern-web-guidance/` y el diseño vigente ([docs/PLAN-0.2.md](docs/PLAN-0.2.md) y [docs/DESIGN.md](docs/DESIGN.md)).
