// Qué tablas lee de verdad una consulta. Lo que no declare no la vuelve a leer cuando cambia, y la pantalla se queda atrás.
import { TABLE_NAMES, type TableName } from '../core/events';
import type { SqlDriver, SqlExecutor } from '../core/ports';

/** Las tablas de dentro cambian siempre con la que las representa en los avisos, que es la que se declara. */
const BEHIND: Readonly<Record<string, TableName>> = { audit_log_changes: 'audit_log', audit_chain: 'audit_log', audit_seals: 'audit_log', attachment_blobs: 'attachments' };
const TABLES: ReadonlySet<string> = new Set(TABLE_NAMES);

/** Desde aquí, `read(fn)` dice qué tablas aparecen en el SQL que se ejecuta mientras corre `fn`. */
export function recordTables(driver: SqlDriver): (fn: () => Promise<unknown>) => Promise<string[]> {
  let seen = new Set<string>();
  const note = (sql: string): void => {
    // La comprobación con la que empieza todo guardado (también el de prueba, sin guardar): no es un dato de nadie.
    if (sql.includes("key = 'sys.maintenance'")) return;
    for (const [, found] of sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)) {
      const table = BEHIND[found!] ?? found!;
      if (TABLES.has(table)) seen.add(table);
    }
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
