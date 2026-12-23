// Lo que lanza un trigger llega con su código, no como un error de SQLite sin nombre.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRIGGER_ERROR_CODES, triggerCodeOf } from './errors';

const dir = join(import.meta.dirname, 'migrations');
const raised = new Set(
  readdirSync(dir).filter((f) => f.endsWith('.sql')).flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/RAISE\s*\(\s*ABORT\s*,\s*'([a-z_]+)'/g)].map((m) => m[1]!)),
);

describe('códigos de los triggers', () => {
  it('están todos los que lanzan las migraciones, y ninguno de más', () => {
    expect([...raised].sort()).toEqual([...TRIGGER_ERROR_CODES].sort());
  });
  it('se reconocen en el mensaje de SQLite, con y sin prefijo', () => {
    for (const code of TRIGGER_ERROR_CODES) expect([triggerCodeOf(code), triggerCodeOf(`SQLITE_CONSTRAINT: ${code}`)]).toEqual([code, code]);
    expect(triggerCodeOf('UNIQUE constraint failed: accounts.name')).toBeNull();
  });
});
