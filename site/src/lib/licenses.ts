import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface PackageLicense {
  name: string;
  version: string;
  license: string;
  text: string;
}

interface Manifest {
  name: string;
  version: string;
  license?: string;
  dependencies?: Record<string, string>;
}

const ROOT = resolve(process.cwd(), '..');
const readJson = (file: string): Manifest => JSON.parse(readFileSync(file, 'utf8')) as Manifest;

/** Busca un paquete como lo haría Node: subiendo por los node_modules desde quien lo pide. */
function locate(name: string, from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dir === dirname(dir)) return null;
  }
}

/** Aviso de cada paquete que viaja dentro de la app: las dependencias de producción y las de estas. */
export function distributedLicenses(): PackageLicense[] {
  const found = new Map<string, PackageLicense>();
  const visit = (dir: string, manifest: Manifest): void => {
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const at = locate(name, dir);
      if (at === null) throw new Error(`Licencias: no se encontró ${name}, que pide ${manifest.name}`);
      const own = readJson(join(at, 'package.json'));
      const key = `${own.name}@${own.version}`;
      if (found.has(key)) continue;
      const file = readdirSync(at).find((f) => /^(licen[cs]e|copying)/i.test(f));
      found.set(key, {
        name: own.name,
        version: own.version,
        license: own.license ?? 'sin declarar',
        text: file === undefined ? '' : readFileSync(join(at, file), 'utf8').trim(),
      });
      visit(at, own);
    }
  };
  visit(ROOT, readJson(join(ROOT, 'package.json')));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const ownLicense = (): string => readFileSync(join(ROOT, 'LICENSE'), 'utf8').trim();

/** Shantell Sans no llega como dependencia: el sitio lleva un recorte propio, y la OFL pide que su aviso viaje con él. */
export const handLicense = (): string =>
  readFileSync(join(ROOT, 'site/src/fonts/cuadra-mano.LICENSE.txt'), 'utf8').trim();
