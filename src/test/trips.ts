// Cuenta las idas al driver: cada una es un postMessage en la web y una llamada al proceso nativo en Tauri.
import type { SqlDriver, SqlExecutor } from '../core/ports';

export interface Trips {
  total: number;
  /** Cada ida, con el principio de su sentencia: para ver cuál sobra. */
  log: string[];
  reset(): void;
}

const METHODS = ['all', 'allArrays', 'get', 'run', 'runMany', 'runSeries'] as const;
const head = (sql: unknown): string => String(typeof sql === 'string' ? sql : (sql as Array<{ sql: string }> | undefined)?.[0]?.sql).replace(/\s+/g, ' ').slice(0, 90);

/** Cambia los métodos de `driver` para que cuenten. BEGIN y COMMIT de cada transacción son dos idas más. */
export function countTrips(driver: SqlDriver): Trips {
  const trips: Trips = {
    total: 0,
    log: [],
    reset() {
      trips.total = 0;
      trips.log = [];
    },
  };
  const note = (line: string) => {
    trips.total += 1;
    trips.log.push(line);
  };
  const count = <A extends unknown[], R>(m: string, f: (...a: A) => R) => (...args: A): R => (note(`${m} ${head(args[0])}`), f(...args));
  const wrapped = new WeakSet<SqlExecutor>();
  const wrap = (target: SqlExecutor): SqlExecutor => {
    if (wrapped.has(target)) return target;
    const w: SqlExecutor = {
      all: count('all', target.all.bind(target)) as SqlExecutor['all'],
      ...(target.allArrays ? { allArrays: count('allArrays', target.allArrays.bind(target)) } : {}),
      get: count('get', target.get.bind(target)) as SqlExecutor['get'],
      run: count('run', target.run.bind(target)),
      runMany: count('runMany', target.runMany.bind(target)),
      ...(target.runSeries ? { runSeries: count('runSeries', target.runSeries.bind(target)) } : {}),
    };
    wrapped.add(w);
    return w;
  };
  const transaction = driver.transaction.bind(driver);
  for (const m of METHODS) {
    const f = driver[m];
    if (f !== undefined) Object.assign(driver, { [m]: count(m, (f as (...a: unknown[]) => unknown).bind(driver)) });
  }
  driver.transaction = <T>(fn: (tx: SqlExecutor) => Promise<T>) => {
    note('BEGIN');
    return transaction((tx) => fn(wrap(tx))).finally(() => note('COMMIT'));
  };
  if (driver.withAttachedImage) {
    const withAttachedImage = driver.withAttachedImage.bind(driver);
    driver.withAttachedImage = <T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>) => {
      note(`ATTACH ${alias}`);
      return withAttachedImage(alias, image, (tx) => fn(wrap(tx))).finally(() => note(`DETACH ${alias}`));
    };
  }
  if (driver.replaceEmptyWithImage) {
    const replaceEmptyWithImage = driver.replaceEmptyWithImage.bind(driver);
    driver.replaceEmptyWithImage = (image: Uint8Array, after: (tx: SqlExecutor) => Promise<void>) => {
      note('REPLACE_EMPTY_IMAGE');
      return replaceEmptyWithImage(image, (tx) => after(wrap(tx)));
    };
  }
  return trips;
}
