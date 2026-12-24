// Medición y perfilado del motor de libros de ejemplo (WASM y node:sqlite).
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { createCuadra, type DemoBook, type DemoBuilder, type DemoProfileId } from '../../src/core';
import { FixedClock } from '../../src/core/dates';
import type { Row, SqlDriver, SqlExecutor, SqlParams, SqlStep } from '../../src/core/ports';
import { migrate } from '../../src/data/migrate';
import { openNodeDriver } from '../../src/data/node/nodeDriver';
import { openScratch } from '../../src/data/wasm/scratch';
import { sendBook } from '../../src/app/demo/protocol';

const ANCHOR = '2026-11-27';
const NOW = '2026-11-27T16:00:00.000Z';
export const PROFILES: readonly DemoProfileId[] = ['colmado', 'despacho', 'personal', 'iglesia'];

let cachedSqlite: Promise<Sqlite3Static> | null = null;
const loadSqlite = (): Promise<Sqlite3Static> => (cachedSqlite ??= sqlite3InitModule());

export interface SqlStat {
  sql: string;
  op: string;
  calls: number;
  rows: number;
  ms: number;
}

export interface ProfiledDriver {
  driver: SqlDriver;
  stats: Map<string, SqlStat>;
  totalTrips: number;
  totalSqlMs: number;
  reset(): void;
}

function normSql(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

export function wrapProfiler(driver: SqlDriver): ProfiledDriver {
  const stats = new Map<string, SqlStat>();
  let totalTrips = 0;
  let totalSqlMs = 0;

  const record = (op: string, sql: string, ms: number, rows = 1) => {
    totalTrips += 1;
    totalSqlMs += ms;
    const key = `${op} ${normSql(sql)}`;
    const cur = stats.get(key);
    if (cur) {
      cur.calls += 1;
      cur.rows += rows;
      cur.ms += ms;
    } else {
      stats.set(key, { op, sql: normSql(sql), calls: 1, rows, ms });
    }
  };

  const wrapExec = (ex: SqlExecutor): SqlExecutor => ({
    async all<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T[]> {
      const t0 = performance.now();
      const res = await ex.all<T>(sql, params);
      record('all', sql, performance.now() - t0, res.length);
      return res;
    },
    ...(ex.allArrays
      ? {
          async allArrays(sql: string, params?: SqlParams) {
            const t0 = performance.now();
            const res = await ex.allArrays!(sql, params);
            record('allArrays', sql, performance.now() - t0, res.length);
            return res;
          },
        }
      : {}),
    async get<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T | undefined> {
      const t0 = performance.now();
      const res = await ex.get<T>(sql, params);
      record('get', sql, performance.now() - t0, res ? 1 : 0);
      return res;
    },
    async run(sql: string, params?: SqlParams): Promise<{ changes: number }> {
      const t0 = performance.now();
      const res = await ex.run(sql, params);
      record('run', sql, performance.now() - t0, res.changes);
      return res;
    },
    async runMany(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }> {
      const t0 = performance.now();
      const res = await ex.runMany(sql, rows);
      record('runMany', sql, performance.now() - t0, rows.length);
      return res;
    },
    ...(ex.runSeries
      ? {
          async runSeries(steps: readonly SqlStep[]): Promise<{ changes: number[] }> {
            const t0 = performance.now();
            const res = await ex.runSeries!(steps);
            const dt = performance.now() - t0;
            const head = steps.map((s) => normSql(s.sql).slice(0, 48)).join(' ; ');
            record('runSeries', `[${steps.length}] ${head}`, dt, steps.length);
            return res;
          },
        }
      : {}),
  });

  const wrappedExec = wrapExec(driver);
  const wrapped: SqlDriver = {
    info: driver.info,
    ...wrappedExec,
    async exec(sql: string): Promise<void> {
      const t0 = performance.now();
      await driver.exec(sql);
      record('exec', sql.slice(0, 120), performance.now() - t0, 1);
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const t0 = performance.now();
      let innerStart = 0;
      let innerEnd = 0;
      const out = await driver.transaction(async (tx) => {
        innerStart = performance.now();
        record('BEGIN', 'BEGIN IMMEDIATE', innerStart - t0, 1);
        const res = await fn(wrapExec(tx));
        innerEnd = performance.now();
        return res;
      });
      record('COMMIT', 'COMMIT', performance.now() - innerEnd, 1);
      return out;
    },
    ...(driver.withAttachedImage
      ? {
          async withAttachedImage<T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
            const t0 = performance.now();
            let innerStart = 0;
            let innerEnd = 0;
            const out = await driver.withAttachedImage!(alias, image, async (tx) => {
              innerStart = performance.now();
              record('ATTACH', `ATTACH+BEGIN ${alias}`, innerStart - t0, 1);
              const res = await fn(wrapExec(tx));
              innerEnd = performance.now();
              return res;
            });
            record('DETACH', `COMMIT+DETACH ${alias}`, performance.now() - innerEnd, 1);
            return out;
          },
        }
      : {}),
    ...(driver.replaceEmptyWithImage
      ? {
          async replaceEmptyWithImage(image: Uint8Array, after: (tx: SqlExecutor) => Promise<void>): Promise<boolean> {
            const t0 = performance.now();
            const ok = await driver.replaceEmptyWithImage!(image, async (tx) => {
              record('REPLACE', 'REPLACE_EMPTY_IMAGE', performance.now() - t0, 1);
              await after(wrapExec(tx));
            });
            return ok;
          },
        }
      : {}),
    exportBytes: () => driver.exportBytes(),
    close: () => driver.close(),
  };

  return {
    driver: wrapped,
    stats,
    get totalTrips() {
      return totalTrips;
    },
    get totalSqlMs() {
      return totalSqlMs;
    },
    reset() {
      stats.clear();
      totalTrips = 0;
      totalSqlMs = 0;
    },
  };
}

export interface BookTimings {
  profile: DemoProfileId;
  openMs: number;
  buildMs: number;
  sendMs: number;
  installMs: number;
  totalMs: number;
  txCount: number;
  rowCount: number;
}

async function openEngine(engine: 'wasm' | 'node'): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  if (engine === 'wasm') return openScratch(loadSqlite);
  const driver = await openNodeDriver({ path: ':memory:' });
  const { to } = await migrate(driver);
  return { driver, schemaVersion: to };
}

/** Simula el paso completo: abrir scratch → demo.build → sendBook → install en una base destino del mismo motor. */
export async function measureFullBook(engine: 'wasm' | 'node', profile: DemoProfileId): Promise<BookTimings> {
  // Base destino limpia (representa la base del usuario ya abierta).
  const target = await openEngine(engine);
  try {
    let openMs = 0;
    let buildMs = 0;
    let sendMs = 0;
    let rowCount = 0;
    let txCount = 0;
    let buildDoneAt = 0;

    const builder: DemoBuilder = async (req, onProgress) => {
      const tOpen = performance.now();
      const scratch = await openEngine(engine);
      openMs = performance.now() - tOpen;
      try {
        const clock = new FixedClock(req.now);
        const cuadra = createCuadra({ driver: scratch.driver, clock, locale: 'es-DO', schemaVersion: scratch.schemaVersion });
        const tBuild = performance.now();
        const book = await cuadra.demo.build(req.profile, {
          anchor: req.anchor,
          ...(engine === 'wasm' ? { image: true } : {}),
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          ...(req.months === undefined ? {} : { months: req.months }),
          onProgress,
        });
        buildMs = performance.now() - tBuild;
        txCount = book.result.value.transactions;
        const tSend = performance.now();
        // Simula empaquetado + reensamblaje en protocol.ts (sin postMessage real, pero con los cortes y copias).
        const reassembled: DemoBook = await new Promise((resolve) => {
          const acc = new Map<string, DemoBook['tables'][keyof DemoBook['tables']]['rows']>();
          sendBook(book, (reply) => {
            if (reply.type === 'rows') {
              const list = acc.get(reply.table) ?? [];
              list.push(...reply.rows);
              acc.set(reply.table, list);
              rowCount += reply.rows.length;
            } else if (reply.type === 'done') {
              const tables = { ...reply.book.tables };
              for (const [k, rows] of acc) {
                const key = k as keyof DemoBook['tables'];
                tables[key] = { columns: tables[key].columns, rows };
              }
              resolve({ ...reply.book, tables });
            }
          });
        });
        sendMs = performance.now() - tSend;
        buildDoneAt = performance.now();
        return reassembled;
      } finally {
        await scratch.driver.close();
      }
    };

    const userClock = new FixedClock(NOW);
    const userCuadra = createCuadra({
      driver: target.driver,
      clock: userClock,
      locale: 'es-DO',
      schemaVersion: target.schemaVersion,
      demoBuilder: builder,
    });
    const tTotal = performance.now();
    await userCuadra.demo.seed(profile, { anchor: ANCHOR });
    const endAt = performance.now();
    const installMs = endAt - buildDoneAt;
    const totalMs = endAt - tTotal;
    return { profile, openMs, buildMs, sendMs, installMs, totalMs, txCount, rowCount };
  } finally {
    await target.driver.close();
  }
}

export async function profileBookSql(engine: 'wasm' | 'node', profile: DemoProfileId): Promise<{
  timings: BookTimings;
  scratchStats: SqlStat[];
  scratchTrips: number;
  scratchSqlMs: number;
  installStats: SqlStat[];
  installTrips: number;
  installSqlMs: number;
}> {
  const rawTarget = await openEngine(engine);
  const targetProf = wrapProfiler(rawTarget.driver);
  let scratchProf: ProfiledDriver | null = null;
  try {
    let openMs = 0;
    let buildMs = 0;
    let sendMs = 0;
    let rowCount = 0;
    let txCount = 0;
    let buildDoneAt = 0;

    const builder: DemoBuilder = async (req, onProgress) => {
      const tOpen = performance.now();
      const scratch = await openEngine(engine);
      openMs = performance.now() - tOpen;
      scratchProf = wrapProfiler(scratch.driver);
      try {
        const clock = new FixedClock(req.now);
        const cuadra = createCuadra({ driver: scratchProf.driver, clock, locale: 'es-DO', schemaVersion: scratch.schemaVersion });
        const tBuild = performance.now();
        const book = await cuadra.demo.build(req.profile, {
          anchor: req.anchor,
          ...(engine === 'wasm' ? { image: true } : {}),
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          ...(req.months === undefined ? {} : { months: req.months }),
          onProgress,
        });
        buildMs = performance.now() - tBuild;
        txCount = book.result.value.transactions;
        const tSend = performance.now();
        for (const t of Object.values(book.tables)) rowCount += t.rows.length;
        sendMs = performance.now() - tSend;
        buildDoneAt = performance.now();
        return book;
      } finally {
        await scratch.driver.close();
      }
    };

    const userClock = new FixedClock(NOW);
    const userCuadra = createCuadra({
      driver: targetProf.driver,
      clock: userClock,
      locale: 'es-DO',
      schemaVersion: rawTarget.schemaVersion,
      demoBuilder: builder,
    });
    const tTotal = performance.now();
    await userCuadra.demo.seed(profile, { anchor: ANCHOR });
    const endAt = performance.now();
    const installMs = endAt - buildDoneAt;
    const totalMs = endAt - tTotal;

    const sortDesc = (m: Map<string, SqlStat>) => [...m.values()].sort((a, b) => b.ms - a.ms);
    return {
      timings: { profile, openMs, buildMs, sendMs, installMs, totalMs, txCount, rowCount },
      scratchStats: sortDesc(scratchProf!.stats),
      scratchTrips: scratchProf!.totalTrips,
      scratchSqlMs: scratchProf!.totalSqlMs,
      installStats: sortDesc(targetProf.stats),
      installTrips: targetProf.totalTrips,
      installSqlMs: targetProf.totalSqlMs,
    };
  } finally {
    await rawTarget.driver.close();
  }
}

/** Mide `demo.seedAll` real: los 4 libros construidos e instalados en la MISMA base destino (el 1.º adopta imagen, 2–4 con ATTACH). */
export async function measureSeedAll(engine: 'wasm' | 'node'): Promise<{
  totalMs: number;
  books: BookTimings[];
}> {
  const target = await openEngine(engine);
  try {
    const books: BookTimings[] = [];
    let currentStart = 0;
    let currentOpen = 0;
    let currentBuild = 0;
    let currentSend = 0;
    let currentBuildDone = 0;
    let currentTxCount = 0;
    let currentRowCount = 0;
    let currentProfile: DemoProfileId = 'colmado';

    const builder: DemoBuilder = async (req, onProgress) => {
      currentStart = performance.now();
      currentProfile = req.profile;
      currentRowCount = 0;
      const tOpen = performance.now();
      const scratch = await openEngine(engine);
      currentOpen = performance.now() - tOpen;
      try {
        const clock = new FixedClock(req.now);
        const cuadra = createCuadra({ driver: scratch.driver, clock, locale: 'es-DO', schemaVersion: scratch.schemaVersion });
        const tBuild = performance.now();
        const book = await cuadra.demo.build(req.profile, {
          anchor: req.anchor,
          ...(engine === 'wasm' ? { image: true } : {}),
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          ...(req.months === undefined ? {} : { months: req.months }),
          onProgress,
        });
        currentBuild = performance.now() - tBuild;
        currentTxCount = book.result.value.transactions;
        const tSend = performance.now();
        const reassembled: DemoBook = await new Promise((resolve) => {
          const acc = new Map<string, DemoBook['tables'][keyof DemoBook['tables']]['rows']>();
          sendBook(book, (reply) => {
            if (reply.type === 'rows') {
              const list = acc.get(reply.table) ?? [];
              list.push(...reply.rows);
              acc.set(reply.table, list);
              currentRowCount += reply.rows.length;
            } else if (reply.type === 'done') {
              const tables = { ...reply.book.tables };
              for (const [k, rows] of acc) {
                const key = k as keyof DemoBook['tables'];
                tables[key] = { columns: tables[key].columns, rows };
              }
              resolve({ ...reply.book, tables });
            }
          });
        });
        currentSend = performance.now() - tSend;
        currentBuildDone = performance.now();
        return reassembled;
      } finally {
        await scratch.driver.close();
      }
    };

    const userClock = new FixedClock(NOW);
    const userCuadra = createCuadra({
      driver: target.driver,
      clock: userClock,
      locale: 'es-DO',
      schemaVersion: target.schemaVersion,
      demoBuilder: builder,
    });
    const tTotal = performance.now();
    await userCuadra.demo.seedAll({
      anchor: ANCHOR,
      onBook: () => {
        const now = performance.now();
        books.push({
          profile: currentProfile,
          openMs: currentOpen,
          buildMs: currentBuild,
          sendMs: currentSend,
          installMs: now - currentBuildDone,
          totalMs: now - currentStart,
          txCount: currentTxCount,
          rowCount: currentRowCount,
        });
      },
    });
    return { totalMs: performance.now() - tTotal, books };
  } finally {
    await target.driver.close();
  }
}

export async function profileSeedAll(engine: 'wasm' | 'node'): Promise<{
  totalMs: number;
  books: BookTimings[];
  installStats: SqlStat[];
  installTrips: number;
  installSqlMs: number;
}> {
  const rawTarget = await openEngine(engine);
  const targetProf = wrapProfiler(rawTarget.driver);
  try {
    const books: BookTimings[] = [];
    let currentStart = 0;
    let currentOpen = 0;
    let currentBuild = 0;
    let currentSend = 0;
    let currentBuildDone = 0;
    let currentTxCount = 0;
    let currentProfile: DemoProfileId = 'colmado';

    const builder: DemoBuilder = async (req, onProgress) => {
      currentStart = performance.now();
      currentProfile = req.profile;
      const tOpen = performance.now();
      const scratch = await openEngine(engine);
      currentOpen = performance.now() - tOpen;
      try {
        const clock = new FixedClock(req.now);
        const cuadra = createCuadra({ driver: scratch.driver, clock, locale: 'es-DO', schemaVersion: scratch.schemaVersion });
        const tBuild = performance.now();
        const book = await cuadra.demo.build(req.profile, {
          anchor: req.anchor,
          ...(engine === 'wasm' ? { image: true } : {}),
          ...(req.seed === undefined ? {} : { seed: req.seed }),
          ...(req.months === undefined ? {} : { months: req.months }),
          onProgress,
        });
        currentBuild = performance.now() - tBuild;
        currentTxCount = book.result.value.transactions;
        currentSend = 0;
        currentBuildDone = performance.now();
        return book;
      } finally {
        await scratch.driver.close();
      }
    };

    const userClock = new FixedClock(NOW);
    const userCuadra = createCuadra({
      driver: targetProf.driver,
      clock: userClock,
      locale: 'es-DO',
      schemaVersion: rawTarget.schemaVersion,
      demoBuilder: builder,
    });
    const tTotal = performance.now();
    await userCuadra.demo.seedAll({
      anchor: ANCHOR,
      onBook: () => {
        const now = performance.now();
        books.push({
          profile: currentProfile,
          openMs: currentOpen,
          buildMs: currentBuild,
          sendMs: currentSend,
          installMs: now - currentBuildDone,
          totalMs: now - currentStart,
          txCount: currentTxCount,
          rowCount: 0,
        });
      },
    });
    const sortDesc = (m: Map<string, SqlStat>) => [...m.values()].sort((a, b) => b.ms - a.ms);
    return {
      totalMs: performance.now() - tTotal,
      books,
      installStats: sortDesc(targetProf.stats),
      installTrips: targetProf.totalTrips,
      installSqlMs: targetProf.totalSqlMs,
    };
  } finally {
    await rawTarget.driver.close();
  }
}

export async function warmupWasm(): Promise<void> {
  await loadSqlite();
}
