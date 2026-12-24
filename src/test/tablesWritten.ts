// Lo contrario de tablesRead: qué tablas cambia de verdad cada guardado. Una que no vaya en el evento (`ctx.touch`)
// deja en pantalla lo de antes. `setup.ts` lo pone en todas las pruebas: ninguna tiene que pedirlo.
import { expect } from 'vitest';
import type { ChangeEvent, TableName } from '../core/events';
import type { SqlDriver, SqlExecutor, SqlStep } from '../core/ports';

/** Contadores internos que ninguna pantalla enseña (el siguiente número de una cuenta), el modo mantenimiento y lo que tiene su propio aviso. */
const INTERNAL: readonly RegExp[] = [/^\s*UPDATE accounts SET next_seq = next_seq \+ 1\b/, /'sys\.maintenance'/, /avisa connections\.subscribe/];
const WRITE = /\b(?:INSERT(?:\s+OR\s+[A-Z]+)?\s+INTO|REPLACE\s+INTO|DELETE\s+FROM|UPDATE(?:\s+OR\s+[A-Z]+)?)\s+([a-z_]+)/g;
/** Lo primero que hace `mutate` (integrity/seal.ts, clearForeignMarks): así se le distingue de una lectura. */
const MUTATION = 'SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM sys_unsealed)';

let tables: ReadonlySet<string> = new Set();
/**
 * Por cada base vigilada, lo escrito desde su último evento. Se junta porque cargar los datos de ejemplo guarda muchas
 * veces y avisa al final.
 */
const watched: Set<string>[] = [];
let wrong: string[] = [];

/**
 * El oyente de un bus nuevo (setup.ts): mira la última base abierta antes de crearlo, que es la suya. Así dos pruebas a
 * la vez, cada una con su base, no se mezclan.
 */
export function listener(): (event: Pick<ChangeEvent, 'reason' | 'tables'>) => void {
  const pending = watched.at(-1);
  return (event) => {
    if (pending === undefined) return;
    const missing = [...pending].filter((t) => !event.tables.includes(t as TableName));
    pending.clear();
    if (missing.length > 0) wrong.push(`${event.reason}: cambia ${missing.join(', ')} y no lo dice`);
  };
}

/** Lo avisado a medias desde la última vez. */
export function takeUntouched(): string[] {
  const found = [...new Set(wrong)];
  wrong = [];
  return found;
}

/** Lo que se guardó y no salió en ningún evento. Se mira al acabar el archivo: antes puede haber una carga a medias. */
export function takeUnannounced(): string[] {
  return watched.flatMap((pending) => {
    const left = [...pending];
    pending.clear();
    return left.length > 0 ? [`un guardado cambió ${left.join(', ')} y no avisó`] : [];
  });
}

export function watchWrites(driver: SqlDriver, known: readonly string[]): void {
  // Las de rendimiento miden el producto, sin el vigilante encima.
  if (expect.getState().testPath?.endsWith('.perf.test.ts') === true) return;
  tables = new Set(known);
  const pending = new Set<string>();
  watched.push(pending);
  const wrote = (sql: string, into: Set<string>): void => {
    if (INTERNAL.some((r) => r.test(sql))) return;
    for (const [, table] of sql.matchAll(WRITE)) if (tables.has(table!)) into.add(table!);
  };
  const listening = (of: SqlExecutor, into: Set<string>, seen: { first: string | null }): SqlExecutor =>
    new Proxy(of, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          if (key === 'get' || key === 'all') seen.first ??= args[0] as string;
          const result: unknown = await (value as (...a: unknown[]) => unknown).apply(target, args);
          // Lo que no cambió ninguna fila no cuenta: borrar donde no había nada no deja nada atrás.
          if (key === 'runSeries') {
            const { changes } = result as { changes: number[] };
            (args[0] as readonly SqlStep[]).forEach((s, i) => (changes[i] ?? 0) > 0 && wrote(s.sql, into));
          } else if (key === 'run' || key === 'runMany') {
            if ((result as { changes: number }).changes > 0) wrote(args[0] as string, into);
          } else if (result !== undefined && (!Array.isArray(result) || result.length > 0)) {
            wrote(args[0] as string, into); // con RETURNING
          }
          return result;
        };
      },
    });
  const transaction = driver.transaction.bind(driver);
  driver.transaction = (async (fn: (tx: SqlExecutor) => Promise<unknown>) => {
    const into = new Set<string>();
    const seen = { first: null as string | null };
    const result = await transaction((tx) => fn(listening(tx, into, seen)));
    if (seen.first?.startsWith(MUTATION) === true) for (const t of into) pending.add(t);
    return result;
  }) as SqlDriver['transaction'];
}
