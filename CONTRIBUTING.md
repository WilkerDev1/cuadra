# Cómo trabajar en Cuadra

Para instalar y ejecutar: [docs/PRIMEROS-PASOS.md](docs/PRIMEROS-PASOS.md). Para saber quién hace qué: [docs/EQUIPO.md](docs/EQUIPO.md).

## Ramas y PR

- Nadie escribe directo en `main`. Cada tarea va en su rama, creada desde `main` al día: `feat/…`, `fix/…`, `docs/…`.
- Un PR, un tema. Mejor tres pequeños que uno enorme.
- Si vas a tardar, abre el PR como borrador y avisa en qué archivos andas.
- Otra persona lo revisa. Se une solo con el CI en verde.
- Si `main` avanzó: `git fetch` y `git merge origin/main`, y resuelve los conflictos en tu rama.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/es/), en español: `tipo(área): qué cambia`.

```
feat(captura): admite restas en el monto
fix(informes): el total ignoraba los anulados
docs: aclara cómo restaurar un respaldo
```

Tipos habituales: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `ci`, `chore`.

## Mientras trabajas

```bash
pnpm prueba
```

Mira qué cambió desde la última vez que pasó y corre los tipos, las pruebas que usan esos archivos y los recorridos que pasan por esas pantallas. Con `--ver` dice qué correría.

## Antes de subir

```bash
pnpm antes-de-subir
```

Corre tipos, pruebas y compilación. La batería entera, con todos los recorridos, la corre el CI en cada PR; si falla, abre el registro: las trazas de las E2E quedan adjuntas a la corrida. Se abren con `pnpm exec playwright show-trace ruta/al/trace.zip`.

## Reglas del código

Las de [CLAUDE.md](CLAUDE.md) valen para personas y para IA. Las que más se rompen:

- **Dinero:** enteros en la unidad menor (centavos). Nunca decimales flotantes. Toda regla de dinero lleva prueba, y la prueba se escribe primero.
- **Capas:** `src/core` no sabe nada de React ni del navegador. Las carpetas de `src/features` no se importan entre sí. Los datos se piden a los servicios del núcleo. Una prueba lo vigila (`src/test/architecture.test.ts`).
- **Nada se borra:** se anula o se desactiva, y queda en el historial.
- **Interfaz:** textos en `src/i18n/es/`, colores y medidas de `src/ui/tokens.css`, usable con teclado, en claro y oscuro, desde 360 px de ancho.
- **Idioma:** interfaz y documentación en español; código en inglés.
- **Dependencias:** pregunta antes de añadir una. Licencia permisiva (MIT, Apache-2.0, BSD, ISC), versión exacta y anotada en `THIRD_PARTY_LICENSES.md`. De proyectos GPL/AGPL solo se toman ideas.

## Trabajar con una IA sin que haga de más

Las reglas para la IA están en [AGENTS.md](AGENTS.md). Lo que te toca a ti:

1. Dale **una** tarea concreta: qué pasa, qué esperas, en qué archivos. «Mejora los informes» invita a reescribir media app.
2. Pide el plan antes de los cambios, y dile qué no debe tocar.
3. Lee el cambio entero con `git diff` antes del commit. Si no entiendes una parte, pregunta o quítala.
4. Desconfía si borra o afloja pruebas, añade dependencias, reformatea archivos que no venían al caso o dice «listo» sin haber ejecutado nada.
5. Ejecuta tú `pnpm antes-de-subir` y prueba el cambio en la app.

El PR es tuyo, lo haya escrito quien lo haya escrito.

## Lo que nunca se sube

El repositorio es público y lo que se sube no se borra del todo.

- Libros o datos reales de cualquier negocio o persona, también en capturas, pruebas e issues.
- Respaldos (`*.cuadra.json`) y CSV o Excel exportados de un libro real.
- Contraseñas, claves de recuperación, tokens, archivos `.env`.
- Nombres, teléfonos o correos de clientes.

Para probar y enseñar, usa los datos de ejemplo. Lo mismo al pegar texto en una IA. Si subiste un secreto, avisa enseguida y cámbialo: borrarlo en otro commit no basta.
