// El driver que comparten los servicios de fuera. Sabe qué está pedido y sin contestar: si `compose` se queda colgado
// con el libro cogido, casi siempre es porque `fn` pidió algo por fuera, y eso no puede guardarse justo después de que
// `compose` diga que no.
import type { SqlDriver, SqlExecutor } from './ports';
import { UowError } from './uow';

export type GatedDriver = SqlDriver & {
  /** Lo que está esperando turno no se hará; quien lo pidió recibe el error. */
  dropWaiting(): void;
};

export function gateDriver(driver: SqlDriver): GatedDriver {
  const waiting = new Set<{ dropped: boolean }>();
  /** `op` llama a `start` cuando le toca, si puede saberlo: desde ahí ya no se descarta. */
  async function ask<T>(op: (start: () => void) => Promise<T>): Promise<T> {
    const mine = { dropped: false };
    const start = () => {
      waiting.delete(mine);
      if (mine.dropped) throw new UowError('no se hizo: se pidió mientras compose estaba colgado. Dentro de compose solo vale el cuadra que él da');
    };
    waiting.add(mine);
    try {
      const out = await op(start);
      // Una lectura no avisa al empezar y no cambia nada: basta con no contestarla, y lo que iba a guardar después no llega.
      start();
      return out;
    } finally {
      waiting.delete(mine);
    }
  }
  return {
    info: driver.info,
    all: (sql, params) => ask(() => driver.all(sql, params)),
    get: (sql, params) => ask(() => driver.get(sql, params)),
    transaction: (fn) =>
      ask((start) =>
        driver.transaction((tx) => {
          start();
          return fn(tx);
        }),
      ),
    ...(driver.withAttachedImage
      ? {
          withAttachedImage: <T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>) =>
            ask<T>((start) =>
              driver.withAttachedImage!(alias, image, (tx) => {
                start();
                return fn(tx);
              }),
            ),
        }
      : {}),
    // Escrituras sueltas: solo las hace el mantenimiento del respaldo, nunca un servicio de los que se componen.
    run: (sql, params) => driver.run(sql, params),
    runMany: (sql, rows) => driver.runMany(sql, rows),
    ...(driver.runSeries ? { runSeries: (steps) => driver.runSeries!(steps) } : {}),
    exec: (sql) => driver.exec(sql),
    exportBytes: () => driver.exportBytes(),
    close: () => driver.close(),
    dropWaiting() {
      for (const w of waiting) w.dropped = true;
    },
  };
}
