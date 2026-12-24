// El libro de ejemplo de los recorridos: un perfil de Chromium con los cuatro libros dentro, guardado en disco y
// compartido por todos los procesos, los dos tamaños y las tandas siguientes. Prepararlo en cada proceso era la mayor
// parte del tiempo de una tanda corta.
//
// Vale mientras la app sea la misma y no cambie el día: los movimientos del ejemplo se fechan contando desde hoy.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface Demo {
  /** Perfil con el ejemplo ya cargado y cerrado. */
  dir: string;
  ws: string;
}

const HOME = resolve(import.meta.dirname, '../node_modules/.cache/e2e-ejemplo');
/** Cuántos se guardan: el de ahora y los de las últimas compilaciones. */
const KEPT = 3;
/** Quien lo esté preparando y tarde más que esto, murió a medias. */
const STUCK_MS = 150_000;

const age = (path: string): number => Date.now() - statSync(path).mtimeMs;

/** Con qué se hizo el ejemplo. `sw.js` lleva la lista de archivos de la compilación, cada uno con su huella; el servidor
 * de desarrollo no lo sirve, y entonces no hay con qué saber si la app cambió. */
async function keyOf(baseURL: string, browser: string): Promise<string | undefined> {
  const r = await fetch(new URL('/sw.js', baseURL)).catch(() => undefined);
  if (r?.ok !== true || !/javascript/.test(r.headers.get('content-type') ?? '')) return undefined;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date());
  return createHash('sha1').update([await r.text(), today, baseURL, browser].join('\n')).digest('hex').slice(0, 16);
}

/** El ejemplo de esta app, hecho por `prepare` si aún no está. Si varios procesos lo piden a la vez, lo hace uno. */
export async function sharedExample(baseURL: string | undefined, browser: string, prepare: (dir: string) => Promise<string>): Promise<Demo | undefined> {
  const key = baseURL === undefined ? undefined : await keyOf(baseURL, browser);
  if (key === undefined) return undefined;
  mkdirSync(HOME, { recursive: true });
  const at = join(HOME, key);
  const dir = join(at, 'perfil');
  const lock = `${at}.lock`;
  for (;;) {
    if (existsSync(at)) {
      utimesSync(at, new Date(), new Date());
      return { dir, ws: readFileSync(join(at, 'ws'), 'utf8') };
    }
    try {
      mkdirSync(lock);
      break;
    } catch {
      try {
        if (age(lock) > STUCK_MS) rmSync(lock, { recursive: true, force: true });
      } catch {
        // Lo acaban de soltar.
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  try {
    // Quien tuvo el turno justo antes pudo dejarlo hecho.
    if (!existsSync(at)) {
      // Se arma dentro del candado y se pone en su sitio de una vez: a medias no lo ve nadie.
      const draft = join(lock, 'nuevo');
      mkdirSync(join(draft, 'perfil'), { recursive: true });
      writeFileSync(join(draft, 'ws'), await prepare(join(draft, 'perfil')));
      renameSync(draft, at);
      for (const old of readdirSync(HOME).filter((d) => !d.endsWith('.lock')).toSorted((a, b) => age(join(HOME, a)) - age(join(HOME, b))).slice(KEPT)) {
        rmSync(join(HOME, old), { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  return { dir, ws: readFileSync(join(at, 'ws'), 'utf8') };
}

/** Un Chromium sigue abierto con ese perfil. */
function open(profile: string): boolean {
  try {
    process.kill(Number(readlinkSync(join(profile, 'SingletonLock')).split('-').at(-1)), 0);
    return true;
  } catch {
    return false;
  }
}

/** Borra los perfiles de pruebas que dejó una tanda cortada: la carpeta temporal suele estar en memoria. */
export function sweepProfiles(prefix: string): void {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(prefix)) continue;
    const dir = join(tmpdir(), name);
    try {
      if (age(dir) > 3_600_000 && !open(dir)) rmSync(dir, { recursive: true, force: true });
    } catch {
      // Lo borró otro.
    }
  }
}
