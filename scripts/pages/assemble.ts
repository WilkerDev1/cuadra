// Arma lo que se publica en GitHub Pages: el sitio en la raíz, la app en `app/` y el service worker de relevo en
// `sw.js`, donde lo buscan los navegadores que ya tenían la versión anterior.
//
//   node scripts/pages/assemble.ts [--app dist] [--site site/dist] [--out dist-pages]
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    app: { type: 'string', default: 'dist' },
    site: { type: 'string', default: 'site/dist' },
    out: { type: 'string', default: 'dist-pages' },
  },
});
const app = resolve(values.app);
const site = resolve(values.site);
const out = resolve(values.out);

for (const dir of [app, site]) {
  if (!existsSync(join(dir, 'index.html'))) throw new Error(`Falta compilar ${dir}`);
}
for (const taken of ['app', 'sw.js']) {
  if (existsSync(join(site, taken))) throw new Error(`El sitio no puede traer «${taken}»: es de la app`);
}

rmSync(out, { recursive: true, force: true });
cpSync(site, out, { recursive: true });
cpSync(app, join(out, 'app'), { recursive: true });

// La misma lista que la app guarda para funcionar sin conexión, leída del service worker que genera Workbox.
const appSw = readFileSync(join(app, 'sw.js'), 'utf8');
const files = [...new Set([...appSw.matchAll(/\burl"?:\s*"([^"]+)"/g)].map((m) => m[1] as string))].sort();
for (const needed of [/^index\.html$/, /^manifest\.webmanifest$/, /sqlite3-[\w-]+\.wasm$/, /db\.worker-[\w-]+\.js$/]) {
  if (!files.some((file) => needed.test(file))) throw new Error(`El service worker de la app no lista ${needed}`);
}
const digest = createHash('sha256');
for (const file of files) digest.update(file).update(readFileSync(join(app, file)));
const version = digest.digest('hex').slice(0, 12);

const template = readFileSync(join(import.meta.dirname, 'root-sw.js'), 'utf8');
const rootSw = template.replace("'__VERSION__'", JSON.stringify(version)).replace("['__APP_FILES__']", JSON.stringify(files));
// Los huecos por su nombre: la huella de un archivo también puede llevar «__».
if (/__(VERSION|APP_FILES)__/.test(rootSw)) throw new Error('No se rellenó scripts/pages/root-sw.js');
writeFileSync(join(out, 'sw.js'), rootSw);

console.log(`Sitio y app en ${out} · relevo ${version} con ${files.length} archivos`);
