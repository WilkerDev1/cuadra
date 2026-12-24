// Operaciones que se miden, iguales en el SQLite de Node y en el worker WASM del navegador.
// El tiempo es el que espera la pantalla: servicio del núcleo + viajes al motor + mapeo de filas.
import type { ComposedCuadra, Cuadra, SqlDriver, SqlExecutor } from '../../src/core';
import { addDays, CALENDAR, systemClock } from '../../src/core/dates';
import { mobileOptions } from '../../src/features/home/logic/period';
import type { BenchBook } from './dataset';

export interface OpResult {
  name: string;
  /** Mediana, en milisegundos. */
  ms: number;
  /** Viajes al motor (postMessage en la web) de una ejecución. */
  trips: number;
  /** Mediana de CPU del proceso, en milisegundos (solo en Node): apenas depende de la carga de la máquina. */
  cpu?: number;
  /** Lo más que estuvo parado el hilo de la pantalla en una ejecución (solo en el navegador). */
  parado?: number;
}

/** Cuenta los viajes: cada llamada al driver o a su transacción, más el BEGIN y el COMMIT. */
export function countTrips(driver: SqlDriver): { driver: SqlDriver; read: () => number } {
  let n = 0;
  const wrap = <T extends SqlExecutor>(exec: T): T =>
    new Proxy(exec, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (typeof value !== 'function') return value;
        const fn = (value as (...a: unknown[]) => unknown).bind(target);
        if (key === 'transaction') {
          return (body: (tx: SqlExecutor) => Promise<unknown>) => {
            n += 2;
            return fn((tx: SqlExecutor) => body(wrap(tx)));
          };
        }
        return (...args: unknown[]) => {
          n += 1;
          return fn(...args);
        };
      },
    });
  return { driver: wrap(driver), read: () => n };
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

export interface OpsOptions {
  /** Filas de la importación. */
  importRows: number;
  /** Solo respaldo y restauración (lo más largo): va aparte, con un libro menor. */
  backupOnly?: boolean;
  /** Solo lo del asistente: ensayar, guardar lo ensayado y deshacerlo. */
  assistantOnly?: boolean;
  onProgress?: (name: string) => void;
  /** Milisegundos de CPU consumidos por el proceso hasta ahora. */
  cpu?: () => number;
  /** El mayor parón del hilo desde la última vez que se preguntó. */
  stall?: () => number;
}

export async function runOps(cuadra: Cuadra, trips: () => number, book: BenchBook, opts: OpsOptions): Promise<OpResult[]> {
  const out: OpResult[] = [];
  const { ws, accounts, today } = book;
  const q = cuadra.queries;
  const measure = async <T>(name: string, reps: number, fn: (i: number) => Promise<T>, warm = true): Promise<T> => {
    opts.onProgress?.(name);
    if (warm) await fn(-1);
    const times: number[] = [];
    const cpu: number[] = [];
    let last!: T;
    let used = 0;
    let stalled = 0;
    for (let i = 0; i < reps; i++) {
      const before = trips();
      opts.stall?.();
      const c0 = opts.cpu?.() ?? 0;
      const t0 = performance.now();
      last = await fn(i);
      times.push(performance.now() - t0);
      cpu.push((opts.cpu?.() ?? 0) - c0);
      used = trips() - before;
      stalled = Math.max(stalled, opts.stall?.() ?? 0);
    }
    out.push({ name, ms: Math.round(median(times) * 10) / 10, trips: used, ...(opts.cpu === undefined ? {} : { cpu: Math.round(median(cpu) * 10) / 10 }), ...(opts.stall === undefined ? {} : { parado: Math.round(stalled) }) });
    return last;
  };

  if (opts.backupOnly === true) {
    const before = await q.totals(ws, { status: 'all' });
    const copy = await measure('Respaldo completo', 1, () => cuadra.backup.export({ scope: 'all' }), false);
    await measure('Restaurar el respaldo', 1, () => cuadra.backup.restoreAll(copy.blob, { confirm: true }), false);
    const after = await q.totals(ws, { status: 'all' });
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('los totales cambiaron al restaurar');
    return out;
  }

  if (opts.assistantOnly === true) {
    const actor = { via: 'assistant', client: 'Medidor', model: null } as const;
    const write = (n: number) => async (c: ComposedCuadra) => {
      for (let i = 0; i < n; i += 1) {
        await c.transactions.create({ accountId: accounts[1]!, kind: 'expense', amountMinor: 12_300 + i, date: today, description: `Pedido ${i}`, values: { [book.category]: { type: 'list', optionId: book.categoryOptions[0]! } } });
      }
    };
    await measure('Anotar 1 movimiento a mano, para comparar', 5, () => cuadra.transactions.create({ accountId: accounts[1]!, kind: 'expense', amountMinor: 100, date: today, description: 'A mano' }).then((m) => cuadra.transactions.void(m.value.id)));
    // Lo deshecho queda anulado, y eso sí se cuenta.
    const money = async () => JSON.stringify({ ...(await q.totals(ws, { status: 'active' })), voidedCount: 0 });
    const before = await money();
    await measure('Ensayar 1 movimiento', 5, () => cuadra.compose(actor, write(1), { workspaceId: ws, mode: 'rehearse' }));
    const shown = await measure('Ensayar 50 movimientos', 3, () => cuadra.compose(actor, write(50), { workspaceId: ws, mode: 'rehearse' }));
    if ((await money()) !== before) throw new Error('el ensayo dejó algo');
    const saved = await measure('Guardar los 50 ensayados', 1, () => cuadra.compose(actor, write(50), { workspaceId: ws, mode: 'commit', expect: shown.status === 'rehearsed' ? shown.print : null }), false);
    if (saved.status !== 'committed') throw new Error(saved.status);
    await measure('Historial: primera página', 5, () => cuadra.audit.list(ws, { limit: 100 }));
    await measure('Historial: lo hecho con un asistente', 5, () => cuadra.audit.list(ws, { assisted: true, limit: 100 }));
    await measure('Deshacer esos 50', 1, () => cuadra.undo.group(null, ws, saved.group), false);
    if ((await money()) !== before) throw new Error('al deshacer no volvieron los totales');
    return out;
  }

  // Lecturas, como las piden las pantallas.
  const all = await measure('Movimientos: primera página, sin filtro', 5, () => q.listTransactions(ws, { filter: {} }));
  await measure('Movimientos: página siguiente', 5, () => q.listTransactions(ws, { filter: {}, cursor: all.nextCursor! }));
  await measure('Movimientos: salidas del año de una categoría', 5, () =>
    q.listTransactions(ws, {
      filter: { period: { preset: 'last_12_months' }, kinds: ['expense'], fields: [{ fieldId: book.category, op: 'any_of', optionIds: [book.categoryOptions[1]!] }] },
    }),
  );
  await measure('Movimientos: una cuenta, con saldo corrido', 5, () => q.listTransactions(ws, { filter: { accountIds: [accounts[0]!] } }));
  await measure('Movimientos: ordenados por monto', 5, () => q.listTransactions(ws, { filter: {}, sort: { by: 'amount', dir: 'desc' } }));
  await measure('Movimientos por día', 5, () => q.listByDay(ws, { filter: {} }));
  await measure('Búsqueda de texto', 5, () => q.listTransactions(ws, { filter: { text: 'cafe 77' } }));
  await measure('Lista de espacios con saldo', 5, () => cuadra.workspaces.list());
  await measure('Cuentas con saldo', 5, () => cuadra.accounts.list(ws, { includeArchived: true }));
  await measure('Panel de inicio (móvil)', 5, () => q.dashboard(ws, mobileOptions('month', systemClock.today(), CALENDAR)));
  await measure('Panel de inicio (año)', 3, () => q.dashboard(ws, { period: { preset: 'this_year' } }));
  await measure('Resumen del año por categoría', 5, () =>
    q.summarize(ws, { filter: { period: { preset: 'last_12_months' } }, groupBy: { by: 'field', fieldId: book.category } }),
  );
  await measure('Resumen de todo por mes', 5, () => q.summarize(ws, { filter: {}, groupBy: { by: 'period', unit: 'month' } }));
  const report = cuadra.reports.preset('detailed', { preset: 'last_month' });
  await measure('Informe detallado del último mes', 3, () => cuadra.reports.build(ws, report));
  await measure('Informe detallado del último mes, una cuenta', 1, () =>
    cuadra.reports.build(ws, { ...report, filter: { ...report.filter, accountIds: [accounts[0]!] } }), false);

  // Escrituras.
  await measure('Anotar un movimiento', 5, (i) =>
    cuadra.transactions.create({ accountId: accounts[1]!, kind: 'expense', amountMinor: 12_300 + i, date: today, description: `Anotado ${i}`, values: { [book.category]: { type: 'list', optionId: book.categoryOptions[0]! } } } as never),
  );
  const rows = Array.from({ length: opts.importRows }, (_, i) => [
    addDays(today, -(i % 90)),
    `Movimiento importado ${i}`,
    String((i % 2 === 0 ? 1 : -1) * (100 + (i * 37) % 9_000)),
  ]);
  const mapping = {
    date: { column: 0, format: 'auto' as const },
    amount: { mode: 'signed' as const, column: 2 },
    amountLocale: 'es-DO',
    description: { column: 1 },
    fields: {},
    createMissingOptions: false,
  };
  const label = `Importar ${opts.importRows.toLocaleString('es-DO')} filas`;
  const raw = cuadra.importCsv.fromRows([['Fecha', 'Descripción', 'Monto'], ...rows], { headerRow: 0 });
  const preview = await measure(`${label}: revisar`, 1, () => cuadra.importCsv.preview(ws, accounts[2]!, raw, mapping as never), false);
  const include = preview.rows.filter((r) => r.draft !== null).map((r) => r.index);
  const done = await measure(`${label}: guardar`, 1, () => cuadra.importCsv.commit(ws, accounts[2]!, preview, { include, fileName: 'medicion.csv', mapping: mapping as never }), false);
  if (done.value.imported !== opts.importRows) throw new Error(`se importaron ${done.value.imported} filas de ${opts.importRows}`);
  return out;
}
