#!/usr/bin/env node
// Recorre la app con los datos de ejemplo y captura muchas pantallas en una sola sesión de navegador.
//
//   node scripts/tour.mjs rutas.txt --size 390x844 --out salida --full
//
// rutas.txt  una por línea: `nombre ruta`. `@colmado`, `@despacho`, `@personal`, `@iglesia` son los espacios de ejemplo.
//            `>` sigue el primer enlace de la pantalla anterior que encaje: `persona > /personas/[^/]+$`
// --size, --scheme, --base  como en shot.mjs        --full  página completa, hasta tres pantallas de alto
//
// Además de la imagen, avisa de lo que no se ve en ella: errores de consola, contenido más ancho que la pantalla,
// claves de texto sin traducir y valores rotos (`undefined`, `NaN`).
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from './shot.mjs';

const args = process.argv.slice(2);
const one = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const size = one('size', '1440x900');
const out = one('out', 'tour');
const [width, height] = size.split('x').map(Number);
const suffix = `${width < 600 ? 'm' : 'd'}${one('scheme', 'light') === 'dark' ? '-oscuro' : ''}`;
const routes = readFileSync(args[0], 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));

mkdirSync(out, { recursive: true });
const app = await openApp({ size, scheme: one('scheme', 'light'), base: one('base', 'http://localhost:5199') });
const { page } = app;
let problems = 0;
try {
  for (const line of routes) {
    const cut = line.indexOf(' ');
    const name = line.slice(0, cut);
    let to = line.slice(cut + 1).trim();
    const notes = [];
    app.errors.length = 0;
    if (to.startsWith('>')) {
      const found = await page.evaluate((re) => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href').replace(/^#/, '')).find((h) => new RegExp(re).test(h.split('?')[0])) ?? null, to.slice(1).trim());
      if (found === null) {
        console.log(`✗ ${name}: ningún enlace encaja con ${to.slice(1).trim()}`);
        problems += 1;
        continue;
      }
      to = found;
    }
    await app.go(to);
    // Lo que carga después de pintar: se espera a que nada diga que está ocupado.
    await page.waitForFunction(() => document.querySelector('[aria-busy="true"], .ui-skeleton') === null, null, { timeout: 6000 }).catch(() => notes.push('sigue cargando a los 6 s'));
    await page.waitForTimeout(350);
    const seen = await page.evaluate(() => {
      const text = document.body.innerText;
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return { wide, keys: [...new Set(text.match(/\b[a-z]+(?:\.[a-zA-Z]+){2,}\b/g) ?? [])].filter((k) => !/\.(com|do|org|net|app)\b/.test(k)), broken: text.match(/\b(undefined|NaN|\[object Object\])\b/g) ?? [], tall: document.documentElement.scrollHeight };
    });
    if (seen.wide > 0) notes.push(`${seen.wide}px más ancho que la pantalla`);
    if (seen.keys.length > 0) notes.push(`sin traducir: ${seen.keys.slice(0, 5).join(', ')}`);
    if (seen.broken.length > 0) notes.push(`valor roto: ${seen.broken[0]}`);
    if (app.errors.length > 0) notes.push(`consola: ${app.errors[0].slice(0, 200)}`);
    const full = args.includes('--full');
    await page.screenshot({ path: join(out, `${name}-${suffix}.png`), ...(full ? { fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(seen.tall, height * 3) } } : {}) });
    problems += notes.length;
    console.log(`${notes.length === 0 ? '✓' : '✗'} ${name}${notes.length === 0 ? '' : `: ${notes.join('; ')}`}`);
  }
} finally {
  await app.close();
}
console.log(`${routes.length} pantallas, ${problems} avisos`);
