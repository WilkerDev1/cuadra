#!/usr/bin/env node
// Repite la medición del motor de ejemplo (WASM y node:sqlite) en un solo proceso limpio.
// Uso:
//   node scripts/bench-demo.mjs                      # 5 vueltas en wasm + node, los 4 libros
//   node scripts/bench-demo.mjs --motor wasm         # solo wasm (o node)
//   node scripts/bench-demo.mjs --libro colmado      # solo un libro
//   node scripts/bench-demo.mjs --vueltas 5          # número de vueltas
//   node scripts/bench-demo.mjs --perfil             # conteo y tiempo por sentencia SQL en colmado (wasm)
//   node scripts/bench-demo.mjs --solo-cpu           # ejecuta colmado (wasm) sin compilar en este proceso (para node --cpu-prof)
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const args = process.argv.slice(2);
const one = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const has = (name) => args.includes(`--${name}`);

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'node_modules', '.cache', 'cuadra-bench-demo');

async function loadBundle() {
  if (!has('sin-compilar')) {
    mkdirSync(outDir, { recursive: true });
    await build({
      configFile: false,
      logLevel: 'error',
      root,
      build: { ssr: 'scripts/bench/demo.ts', outDir, emptyOutDir: true, target: 'node22' },
    });
  }
  const file = readdirSync(outDir).find((f) => /^demo\.m?js$/.test(f));
  return import(pathToFileURL(join(outDir, file)).href);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const best = (xs) => Math.min(...xs);
const fmt = (n) => `${Math.round(n)} ms`;

const mod = await loadBundle();
await mod.warmupWasm();

const engineArg = one('motor', 'ambos');
const engines = engineArg === 'ambos' ? ['wasm', 'node'] : [engineArg];
const bookArg = one('libro', 'todos');
const profiles = bookArg === 'todos' ? mod.PROFILES : [bookArg];
const laps = Number(one('vueltas', '5'));

if (has('solo-cpu')) {
  const engine = engineArg === 'ambos' ? 'wasm' : engineArg;
  const profile = bookArg === 'todos' ? 'colmado' : bookArg;
  // Una vuelta de calentamiento si se pide --calentar
  if (has('calentar')) await mod.measureFullBook(engine, profile);
  const t = await mod.measureFullBook(engine, profile);
  console.log(JSON.stringify(t));
  process.exit(0);
}

if (has('perfil')) {
  const engine = engineArg === 'ambos' ? 'wasm' : engineArg;
  if (has('seed-all')) {
    const p = await mod.profileSeedAll(engine);
    console.log(`\n=== PERFIL SQL seedAll (${engine}) ===`);
    console.log(`Total: ${fmt(p.totalMs)} | Install SQL: ${p.installTrips} idas, ${fmt(p.installSqlMs)}`);
    for (const b of p.books) {
      console.log(`  ${b.profile.padEnd(9)} open ${fmt(b.openMs)}, build ${fmt(b.buildMs)}, install ${fmt(b.installMs)}, total ${fmt(b.totalMs)}`);
    }
    console.log('\nTop 20 sentencias en INSTALL (seedAll):');
    for (const s of p.installStats.slice(0, 20)) {
      const pct = ((s.ms / p.installSqlMs) * 100).toFixed(1).padStart(5);
      console.log(`  ${pct}% | ${s.ms.toFixed(1).padStart(7)} ms | ${String(s.calls).padStart(5)}x | ${String(s.rows).padStart(6)} rows | ${s.op.padEnd(9)} ${s.sql.slice(0, 100)}`);
    }
    process.exit(0);
  }
  const profile = bookArg === 'todos' ? 'colmado' : bookArg;
  const p = await mod.profileBookSql(engine, profile);
  const t = p.timings;
  console.log(`\n=== PERFIL SQL (${engine}, ${profile}) ===`);
  console.log(`Total: ${fmt(t.totalMs)} | open+migrate: ${fmt(t.openMs)} | build: ${fmt(t.buildMs)} | send: ${fmt(t.sendMs)} | install: ${fmt(t.installMs)}`);
  console.log(`Movimientos: ${t.txCount} | Filas totales: ${t.rowCount}`);
  console.log(`Scratch SQL: ${p.scratchTrips} idas, ${fmt(p.scratchSqlMs)} en SQL (${((p.scratchSqlMs / t.buildMs) * 100).toFixed(1)}% de build)`);
  console.log(`Install SQL: ${p.installTrips} idas, ${fmt(p.installSqlMs)} en SQL (${((p.installSqlMs / t.installMs) * 100).toFixed(1)}% de install)`);

  console.log('\nTop 25 sentencias en SCRATCH (por tiempo total):');
  for (const s of p.scratchStats.slice(0, 25)) {
    const pct = ((s.ms / t.buildMs) * 100).toFixed(1).padStart(5);
    console.log(`  ${pct}% | ${s.ms.toFixed(1).padStart(7)} ms | ${String(s.calls).padStart(5)}x | ${String(s.rows).padStart(6)} rows | ${s.op.padEnd(9)} ${s.sql.slice(0, 100)}`);
  }

  console.log('\nTop 15 sentencias en INSTALL (por tiempo total):');
  for (const s of p.installStats.slice(0, 15)) {
    const pct = ((s.ms / t.installMs) * 100).toFixed(1).padStart(5);
    console.log(`  ${pct}% | ${s.ms.toFixed(1).padStart(7)} ms | ${String(s.calls).padStart(5)}x | ${String(s.rows).padStart(6)} rows | ${s.op.padEnd(9)} ${s.sql.slice(0, 100)}`);
  }
  process.exit(0);
}

for (const engine of engines) {
  console.log(`\n=== ${engine.toUpperCase()} (${laps} vueltas, de pedirlo a tenerlo dentro) ===`);
  const totalsPerLap = Array.from({ length: laps }, () => 0);
  for (const profile of profiles) {
    const runs = [];
    for (let i = 0; i < laps; i++) {
      const r = await mod.measureFullBook(engine, profile);
      runs.push(r);
      totalsPerLap[i] += r.totalMs;
    }
    const tot = runs.map((r) => r.totalMs);
    const op = runs.map((r) => r.openMs);
    const bd = runs.map((r) => r.buildMs);
    const sn = runs.map((r) => r.sendMs);
    const ins = runs.map((r) => r.installMs);
    console.log(
      `${profile.padEnd(9)} | mediana ${fmt(median(tot)).padStart(7)} | mejor ${fmt(best(tot)).padStart(7)} ` +
      `(open ${fmt(median(op))}, build ${fmt(median(bd))}, send ${fmt(median(sn))}, install ${fmt(median(ins))}) ` +
      `| vueltas: ${tot.map((x) => Math.round(x)).join(' · ')}`,
    );
  }
  if (profiles.length === 4) {
    console.log(
      `${'LOS 4'.padEnd(9)} | mediana ${fmt(median(totalsPerLap)).padStart(7)} | mejor ${fmt(best(totalsPerLap)).padStart(7)} ` +
      `| vueltas: ${totalsPerLap.map((x) => Math.round(x)).join(' · ')}`,
    );
    const seedAllRuns = [];
    for (let i = 0; i < laps; i++) seedAllRuns.push(await mod.measureSeedAll(engine));
    const saTot = seedAllRuns.map((r) => r.totalMs);
    const byIns = (idx) => median(seedAllRuns.map((r) => r.books[idx]?.installMs ?? 0));
    console.log(
      `${'seedAll'.padEnd(9)} | mediana ${fmt(median(saTot)).padStart(7)} | mejor ${fmt(best(saTot)).padStart(7)} ` +
      `(instalar: ${[0, 1, 2, 3].map((i) => fmt(byIns(i))).join(' / ')}) ` +
      `| vueltas: ${saTot.map((x) => Math.round(x)).join(' · ')}`,
    );
  }
}
