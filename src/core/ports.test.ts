import { describe, expect, it } from 'vitest';
import { ROWS_PER_TRIP, runManyInTrips, runSeries, type SqlExecutor } from './ports';

describe('ports: runSeries', () => {
  it('sin runSeries en el adaptador (p. ej. Tauri) ejecuta las sentencias una a una, en orden', async () => {
    const calls: Array<[string, unknown]> = [];
    const exec: SqlExecutor = {
      all: async () => [],
      get: async () => undefined,
      run: async (sql, params) => {
        calls.push([sql, params]);
        return { changes: calls.length };
      },
      runMany: async () => ({ changes: 0 }),
    };
    expect(await runSeries(exec, [{ sql: 'A', params: [1] }, { sql: 'B' }])).toEqual({ changes: [1, 2] });
    expect(calls).toEqual([['A', [1]], ['B', undefined]]);
    expect(await runSeries(exec, [])).toEqual({ changes: [] });
  });

  it('con runSeries en el adaptador lo usa en una sola llamada', async () => {
    let series = 0;
    const exec: SqlExecutor = {
      all: async () => [],
      get: async () => undefined,
      run: async () => {
        throw new Error('no debería');
      },
      runMany: async () => ({ changes: 0 }),
      runSeries: async (steps) => {
        series++;
        return { changes: steps.map(() => 1) };
      },
    };
    expect(await runSeries(exec, [{ sql: 'A' }, { sql: 'B' }])).toEqual({ changes: [1, 1] });
    expect(series).toBe(1);
  });
});

describe('ports: tandas', () => {
  const trips: number[] = [];
  const seen: number[] = [];
  const exec: SqlExecutor = {
    all: async () => [],
    get: async () => undefined,
    run: async () => ({ changes: 1 }),
    runMany: async (_sql, rows) => {
      trips.push(rows.length);
      seen.push(...rows.map((r) => (r as number[])[0]!));
      return { changes: rows.length };
    },
  };

  it('reparte las filas sin perder ninguna ni cambiar el orden', async () => {
    const rows = Array.from({ length: ROWS_PER_TRIP * 2 + 1 }, (_, i) => [i]);
    trips.length = 0;
    expect(await runManyInTrips(exec, 'A', rows)).toEqual({ changes: rows.length });
    expect(trips).toEqual([ROWS_PER_TRIP, ROWS_PER_TRIP, 1]);
    expect(seen).toEqual(rows.map(([i]) => i));
    expect(await runManyInTrips(exec, 'A', [])).toEqual({ changes: 0 });
  });
});
