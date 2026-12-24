// La cáscara de escritorio, de mentira: lo que la app le pide a Tauri (la base y el puente con otras IA) lo contesta aquí
// Node, con un SQLite de verdad en memoria. Así se prueba en un navegador lo que solo existe en la app instalada.
import { expect, type Page } from '@playwright/test';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runnerImport } from 'vite';
import type { AgentProgram, AgentTerminal, AgentWritten } from '../src/core';
import type { SqlParams } from '../src/core/ports';
import { openNodeDriver } from '../src/data/node/nodeDriver';

const HOME = '/home/persona';
const COMMAND = '/opt/cuadra/cuadra';

const asJson = (key: string) => JSON.stringify({ mcpServers: { cuadra: { command: COMMAND, args: ['mcp'], env: { CUADRA_CLAVE: key } } } }, null, 2);
const asToml = (key: string) => `[mcp_servers.cuadra]\ncommand = "${COMMAND}"\nargs = ["mcp"]\n\n[mcp_servers.cuadra.env]\nCUADRA_CLAVE = "${key}"\n`;
const program = (id: string, file: string | null, lines: string, more: Partial<AgentProgram> = {}): AgentProgram => ({ id, installed: true, file: file === null ? null : `${HOME}/${file}`, state: 'free', lines, ...more });

export interface Desktop {
  /** Pregunta como lo haría el ayudante. */
  ask(key: string, ask: object, client?: string): Promise<{ code: number; text: string }>;
  /** Los comandos del puente que ha pedido la app, sin los de la base. */
  calls: { cmd: string; args: Record<string, unknown> }[];
  /** La clave de la última conexión. */
  key(): string;
  /** Lo que se encuentra en este equipo. */
  programs: Partial<Record<string, Partial<AgentProgram>>>;
  /** Cómo está la terminal de este equipo. */
  terminal: Partial<AgentTerminal>;
  /** Lo que contesta al escribir un archivo. */
  refuses: Partial<Record<string, Extract<AgentWritten, { refused: string }>['refused']>>;
  listening(): boolean;
}

const plain = (value: unknown): unknown => (value instanceof Uint8Array ? { $blob: Buffer.from(value).toString('base64') } : value);
const back = (value: unknown): unknown => (typeof value === 'object' && value !== null && '$blob' in value ? new Uint8Array(Buffer.from(String(value.$blob), 'base64')) : value);
function params(raw: unknown): SqlParams | undefined {
  if (raw === null || raw === undefined) return undefined;
  return (Array.isArray(raw) ? raw.map(back) : Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, back(v)]))) as SqlParams;
}

let opened = 0;
/** El ejemplo, cargado aquí una vez por proceso: por el navegador, cada consulta iría y vendría entre los dos. */
let example: Promise<{ file: string; ws: string }> | undefined;
async function loadExample(): Promise<{ file: string; ws: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'cuadra-e2e-cascara-'));
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ejemplo.db');
  process.env['CUADRA_EJEMPLO'] = file;
  const { module } = await runnerImport<typeof import('./ejemplo')>(join(import.meta.dirname, 'ejemplo.ts'), { configFile: false });
  return { file, ws: module.ws };
}

/** Abre la app de escritorio en el Inicio del ejemplo, con un libro para ella sola. */
export async function asDesktop(page: Page): Promise<Desktop> {
  const { file, ws } = await (example ??= loadExample());
  const own = `${file}.${opened++}`;
  copyFileSync(file, own);
  const db = await openNodeDriver({ path: own });
  const waiting = new Map<number, (answer: string) => void>();
  let channel: string | null = null;
  let sent = 0;
  let lastKey = '';
  const desktop: Desktop = {
    calls: [],
    programs: {},
    terminal: {},
    refuses: {},
    key: () => lastKey,
    listening: () => channel !== null,
    async ask(key, ask, client = 'claude-code 2.1.0') {
      // Con la primera conexión la app abre la puerta: un instante después de hacerla.
      await expect.poll(() => channel).not.toBeNull();
      const index = sent++;
      const answer = new Promise<string>((done) => waiting.set(index, done));
      const line = JSON.stringify({ v: 1, key, face: 'mcp', client, ask });
      await page.evaluate(([id, message]) => (window as unknown as Record<string, (m: unknown) => void>)[`_${id}`]!(message), [channel!.split(':')[1]!, { index, message: { id: index, line } }] as const);
      return JSON.parse(await answer) as { code: number; text: string };
    },
  };
  const look = (key: string): { programs: AgentProgram[]; terminal: AgentTerminal } => ({
    programs: [
      program('claude', '.config/Claude/claude_desktop_config.json', asJson(key)),
      program('chatgpt', '.codex/config.toml', asToml(key)),
      program('antigravity', '.gemini/config/mcp_config.json', asJson(key)),
      program('claude_code', null, `claude mcp add --env CUADRA_CLAVE=${key} --scope user --transport stdio cuadra -- ${COMMAND} mcp\n`),
      program('t3code', null, asJson(key)),
    ].map((p) => ({ ...p, ...desktop.programs[p.id] })),
    terminal: { state: 'missing', command: 'cuadra', files: [`${HOME}/.local/share/app.cuadra.desktop/puente/terminal.clave`, `${HOME}/.local/bin/cuadra`, `${HOME}/.claude/skills/cuadra/SKILL.md`], kept: [], ...desktop.terminal },
  });
  const written = (id: string): AgentWritten => {
    const refused = desktop.refuses[id];
    const file = look('').programs.find((p) => p.id === id)!.file!;
    return refused === undefined ? { file, backup: `${file}.antes-de-cuadra` } : { refused };
  };
  type Args = Record<string, unknown> & { sql: string };
  const answers: Record<string, (args: Args) => unknown> = {
    db_open: () => ({ sqlite_version: db.info.sqliteVersion, path: ':memory:' }),
    db_all: async ({ sql, params: p }) => (await db.all(sql, params(p))).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)]))),
    db_run: ({ sql, params: p }) => db.run(sql, params(p)),
    db_run_many: ({ sql, rows }) => db.runMany(sql, (rows as unknown[]).map((r) => params(r)!)),
    db_run_series: ({ steps }) => db.runSeries!((steps as { sql: string; params: unknown }[]).map((s) => ({ sql: s.sql, ...(s.params === null ? {} : { params: params(s.params)! }) }))),
    db_exec: ({ sql }) => db.exec(sql),
    db_export: async () => [...(await db.exportBytes())],
    db_close: () => undefined,
    bridge_listen: ({ page: id }) => void (channel = String(id)),
    bridge_reply: ({ id, answer }) => {
      if (typeof answer === 'string') waiting.get(Number(id))?.(answer);
      return waiting.has(Number(id));
    },
    bridge_programs: ({ key }) => look(String(key)),
    bridge_connect: ({ id }) => written(String(id)),
    bridge_disconnect: ({ id }) => written(String(id)),
    bridge_connect_terminal: () => look('').terminal,
    bridge_disconnect_terminal: () => undefined,
  };
  await page.exposeFunction('__cascara', async (cmd: string, raw: string) => {
    const args = JSON.parse(raw) as Args;
    if (cmd.startsWith('bridge_') && cmd !== 'bridge_reply') desktop.calls.push({ cmd, args });
    if (typeof args['key'] === 'string') lastKey = args['key'];
    // Lo demás (tema de la ventana…) se acepta y ya.
    return (await answers[cmd]?.(args)) ?? null;
  });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & { __cascara: (cmd: string, args: string) => Promise<unknown> };
    let next = 1;
    w['__TAURI_INTERNALS__'] = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      invoke: (cmd: string, args: unknown) => w.__cascara(cmd, JSON.stringify(args ?? {})),
      transformCallback: (fn: unknown) => {
        const id = next++;
        w[`_${id}`] = fn;
        return id;
      },
      unregisterCallback: (id: number) => void delete w[`_${id}`],
    };
  });
  await page.goto(`/#/e/${ws}`);
  await expect(page.getByRole('heading', { level: 1, name: /Colmado La Esquina/ })).toBeVisible();
  return desktop;
}
