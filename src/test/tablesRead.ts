// Qué tablas lee de verdad una consulta. Lo que no declare no la vuelve a leer cuando cambia, y la pantalla se queda atrás.
import type { SqlDriver, SqlExecutor } from '../core/ports';
import { COLUMNS } from '../core/sql/rows';

const TABLES: ReadonlySet<string> = new Set(Object.keys(COLUMNS));

/** Desde aquí, `read(fn)` dice qué tablas aparecen en el SQL que se ejecuta mientras corre `fn`. */
export function recordTables(driver: SqlDriver): (fn: () => Promise<unknown>) => Promise<string[]> {
  let seen = new Set<string>();
  const note = (sql: string): void => {
    for (const [, table] of sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)) if (TABLES.has(table!)) seen.add(table!);
  };
  const listening = <T extends SqlExecutor>(of: T): T =>
    new Proxy(of, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (key === 'all' || key === 'get') note(args[0] as string);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  const { transaction } = driver;
  const heard = listening(driver);
  driver.all = heard.all.bind(heard);
  driver.get = heard.get.bind(heard);
  driver.transaction = (fn) => transaction.call(driver, (tx) => fn(listening(tx))) as ReturnType<typeof fn>;
  return async (fn) => {
    seen = new Set();
    await fn();
    return [...seen].sort();
  };
}
