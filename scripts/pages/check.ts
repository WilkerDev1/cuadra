// Revisa lo que se va a publicar: enlaces internos, un solo h1, metadatos, CSP, nada de terceros y ningún borrador.
//
//   node scripts/pages/check.ts [--out dist-pages]
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { out: { type: 'string', default: 'dist-pages' } } });
const out = resolve(values.out);
const problems: string[] = [];
const pages = globSync('**/*.html', { cwd: out }).filter((file) => !file.startsWith('app/'));

const read = (file: string): string => readFileSync(join(out, file), 'utf8');
const all = (html: string, pattern: RegExp): string[] => [...html.matchAll(pattern)].map((m) => m[1] ?? '');
const decode = (text: string): string => text.replace(/&#x27;|&#39;/g, "'").replace(/&quot;|&#34;/g, '"').replace(/&amp;|&#38;/g, '&');

const canonical = all(read('index.html'), /<link rel="canonical" href="([^"]+)"/g)[0];
if (canonical === undefined) throw new Error('La portada no tiene canonical');
const root = new URL(canonical);

function target(url: URL): string | null {
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return null;
  const file = decodeURIComponent(url.pathname.slice(root.pathname.length));
  const full = join(out, file);
  if (file === '' || file.endsWith('/')) return join(file, 'index.html');
  return existsSync(full) && statSync(full).isDirectory() ? `${file} (falta la barra final)` : file;
}

for (const page of pages) {
  const html = read(page);
  const fail = (what: string): void => void problems.push(`${page}: ${what}`);
  const here = new URL(page.replace(/index\.html$/, ''), root);

  if (!html.includes('<html lang="es"')) fail('sin lang="es"');
  const h1 = all(html, /<(h1)[\s>]/g).length;
  if (h1 !== 1) fail(`${h1} h1`);
  let level = 1;
  for (const next of all(html, /<h([1-6])[\s>]/g).map(Number)) {
    if (next > level + 1) fail(`salta de h${level} a h${next}`);
    level = next;
  }
  for (const [name, pattern] of [
    ['title', /<title>([^<]+)</g],
    ['description', /<meta name="description" content="([^"]+)"/g],
    ['og:title', /<meta property="og:title" content="([^"]+)"/g],
    ['og:image', /<meta property="og:image" content="([^"]+)"/g],
  ] as const) {
    if (all(html, pattern).length !== 1) fail(`${name} falta o se repite`);
  }
  if (page !== '404.html' && !html.includes(`<link rel="canonical" href="${here.href}"`)) fail('canonical distinto de su dirección');

  const csp = decode(all(html, /http-equiv="Content-Security-Policy" content="([^"]+)"/g)[0] ?? '');
  if (!csp.startsWith("default-src 'none'")) fail('sin CSP');
  for (const [, attributes = '', code = ''] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    // Los externos son de este sitio: más abajo se comprueba que existen.
    const allowed = /\ssrc=/.test(attributes) ? "'self'" : `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
    if (!(csp.split('; ').find((rule) => rule.startsWith('script-src ')) ?? '').includes(allowed)) fail('script que la CSP bloquea');
  }
  if (/\sstyle="|<style[\s>]/.test(html)) fail('estilo en línea que la CSP bloquea');
  if (/<img(?![^>]*\salt=)/.test(html)) fail('imagen sin alt');

  const ids = new Set(all(html, /\sid="([^"]+)"/g));
  for (const raw of all(html, /\s(?:href|src)="([^"]*)"/g).map(decode)) {
    const url = new URL(raw, here);
    const file = target(url);
    if (file === null) continue;
    if (!existsSync(join(out, file))) fail(`enlace roto: ${raw}`);
    else if (url.hash !== '' && !url.hash.startsWith('#/')) {
      const known = file === page ? ids : new Set(all(read(file), /\sid="([^"]+)"/g));
      if (!known.has(decodeURIComponent(url.hash.slice(1)))) fail(`ancla que no existe: ${raw}`);
    }
  }
  const srcset = all(html, /\ssrcset="([^"]*)"/g).flatMap((set) => set.split(',').map((part) => part.trim().split(/\s+/)[0] ?? ''));
  const loaded = [
    ...all(html, /<(?:img|script|source|iframe|video|audio)[^>]*\ssrc="([^"]*)"/g),
    ...all(html, /<link rel="(?:stylesheet|icon|preload|modulepreload|apple-touch-icon)"[^>]*href="([^"]*)"/g),
    ...srcset,
  ];
  for (const raw of loaded.map(decode)) {
    const file = target(new URL(raw, here));
    if (file === null) fail(`recurso de otro sitio: ${raw}`);
    else if (!existsSync(join(out, file))) fail(`recurso que falta: ${raw}`);
  }
}

for (const css of globSync('**/*.css', { cwd: out }).filter((file) => !file.startsWith('app/'))) {
  if (/url\(\s*["']?(?:https?:)?\/\//.test(read(css)) || /@import/.test(read(css))) problems.push(`${css}: pide algo de fuera`);
}

// Los borradores de la guía no se publican.
for (const file of globSync('docs/guia/*.md')) {
  const id = file.replace(/^.*[\\/]|\.md$/g, '');
  const draft = /^borrador:\s*true$/m.test(readFileSync(file, 'utf8'));
  if (existsSync(join(out, 'docs', id, 'index.html')) === draft) problems.push(`docs/${id}/: ${draft ? 'es un borrador y sale publicado' : 'no se publicó'}`);
}

const listed = all(read('sitemap.xml'), /<loc>([^<]+)<\/loc>/g);
const expected = pages.filter((page) => page !== '404.html').map((page) => new URL(page.replace(/index\.html$/, ''), root).href);
for (const url of new Set([...listed, ...expected])) {
  if (!listed.includes(url) || !expected.includes(url)) problems.push(`sitemap.xml no coincide con las páginas: ${url}`);
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${pages.length} páginas revisadas, sin problemas`);
