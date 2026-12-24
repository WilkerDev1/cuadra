// Que nada se quede suelto: cada tabla viaja en el respaldo y avisa al cambiar, y cada función del núcleo tiene pantalla.
// Las listas de excepciones son exactas: lo que se resuelve hay que quitarlo de aquí, y lo nuevo no entra sin motivo.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TABLE_NAMES, type Cuadra } from '../core';
import { FINGERPRINT_TABLES } from '../core/integrity/verify';
import { BACKUP_TABLES } from '../core/services/backup';
import { createTestCuadra, type TestCuadra } from './harness';

const SRC = resolve(import.meta.dirname, '..');
let h: TestCuadra;
beforeAll(async () => {
  h = await createTestCuadra();
});
afterAll(() => h.driver.close());

const sorted = (xs: Iterable<string>) => [...xs].sort();

describe('tablas', () => {
  let tables: string[];
  beforeAll(async () => {
    tables = (await h.driver.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")).map((r) => r.name);
  });
  /** Lo que lleva la cuenta del propio archivo de la base, no del libro. */
  const PLUMBING = ['schema_migrations', 'sys_unsealed'];
  /** Del aparato: no viajan en un respaldo ni los trae una restauración. */
  const LOCAL: Record<string, string> = {
    agent_proposals: 'lo que una IA dejó esperando se acepta donde se propuso, y sus conexiones tampoco viajan',
  };

  it('todas van en el respaldo, salvo las del aparato', () => {
    expect(sorted(tables.filter((t) => !PLUMBING.includes(t) && !(t in LOCAL)))).toEqual(sorted(BACKUP_TABLES));
  });

  it('todas avisan al cambiar, salvo las que cambian siempre con otra', () => {
    const silent = tables.filter((t) => !PLUMBING.includes(t) && !(TABLE_NAMES as readonly string[]).includes(t));
    // El historial entero cambia con `audit_log`; el contenido de una foto, con `attachments`.
    expect(sorted(silent)).toEqual(['attachment_blobs', 'audit_chain', 'audit_log_changes', 'audit_seals']);
  });

  it('la huella del libro dice por qué deja fuera lo que deja', () => {
    const covered = new Set<string>([...FINGERPRINT_TABLES, ...PLUMBING, 'transactions', 'transaction_field_values', 'transaction_taxes', 'workspaces']);
    const reason: Record<string, string> = {
      agent_proposals: 'lo que espera en una tarjeta no está anotado',
      attachment_blobs: 'cuenta por la huella de cada foto en attachments',
      audit_chain: 'el historial no es el estado', audit_log: 'el historial no es el estado', audit_log_changes: 'el historial no es el estado', audit_seals: 'el historial no es el estado',
      batches: 'cómo se anotó, no qué se anotó',
      question_items: 'habla del libro, no lo cambia', questions: 'habla del libro, no lo cambia', signal_reviews: 'habla del libro, no lo cambia',
      saved_views: 'de cada equipo', settings: 'de cada equipo', verification_codes: 'lo emitido, no lo anotado',
    };
    expect(sorted(tables.filter((t) => !covered.has(t)))).toEqual(sorted(Object.keys(reason)));
  });
});

describe('funciones', () => {
  /** Del núcleo y sin pantalla todavía. Al usarla, se quita. */
  const PENDING: Partial<Record<keyof Cuadra, readonly string[]>> = {
    accounts: ['get'],
    agentProposals: ['accept', 'discard', 'get', 'list', 'review'], // las tarjetas de lo propuesto
    attachments: ['counts'],
    attention: ['closing'],
    backup: ['copyBefore', 'read'],
    books: ['fiscalYear'],
    cards: ['list'],
    cash: ['last'],
    closings: ['preview'],
    connections: ['setGrant', 'setLimit', 'startEditing', 'stopEditing'], // permisos y «dejar editar»
    demo: ['plan'],
    fiscal: ['profileHistory'],
    goals: ['propose', 'putMany', 'reorder'],
    integrity: ['issueCode', 'verify', 'verifyCode'],
    invoices: ['aging', 'applyPayment'],
    notices: ['rings'],
    questions: ['counts', 'get', 'reopen'],
    reconciliation: ['status'],
    reports: ['issueCode'],
    reviews: ['copies'],
    sans: ['totals', 'update'],
    schedules: ['linkCandidates', 'skipMany'],
    signals: ['list', 'review', 'unreview'],
    taxes: ['changeRate', 'create', 'deactivate', 'defaults', 'documents', 'position', 'reactivate', 'setDefaults', 'suggest', 'update'],
    templates: ['applyWithKeys', 'get'],
    transactions: ['habits'],
    views: ['get'],
    workspaces: ['create', 'reorder'],
  };
  /** Nunca la tendrán: las usan otras funciones del núcleo o los guiones. */
  const INTERNAL: Partial<Record<keyof Cuadra, readonly string[]>> = {
    agentProposals: ['recent', 'recording', 'save', 'setReply', 'spent', 'usualLimit'], // lo que anota un asistente (core/agent/write.ts)
    audit: ['count'], // el asistente (core/agent)
    auth: ['decrypt', 'encrypt'],
    // La forma corta de `save` (una clase, una cuenta): la hoja manda filas de cualquier clase.
    batches: ['capture', 'previewCapture'],
    connections: ['contact', 'levelOf', 'record', 'resolve'], // la puerta de las IA de fuera (core/agent/gateway.ts)
    debts: ['restoreEntry'], // la usa deshacer
    fields: ['retireOption'],
    questions: ['restoreAnswer'], // la usa deshacer
    settings: ['all'],
    transactions: ['createMany'], // los datos de muestra (core/demo)
  };

  const read = (dir: string): string[] =>
    readdirSync(join(SRC, dir), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !/\.test(kit)?\.tsx?$/.test(f.name) && !/[\\/]features[\\/]_/.test(f.parentPath))
      .map((f) => join(f.parentPath, f.name))
      .filter((p) => !p.endsWith(join('data', 'queryDefs.ts')))
      .map((p) => readFileSync(p, 'utf8'));

  it('cada una se usa desde alguna pantalla', () => {
    const screens = [...read('app'), ...read('features'), readFileSync(join(SRC, 'main.tsx'), 'utf8')].join('\n');
    // Una consulta compartida cuenta si alguien la pide.
    const shared = readFileSync(join(SRC, 'app/data/queryDefs.ts'), 'utf8').split(/^(?= {2}\w+: )/m)
      .filter((block) => new RegExp(`queryDefs\\.${/^ {2}(\w+)/.exec(block)?.[1] ?? '-'}\\b`).test(screens));
    const text = [screens, ...shared].join('\n');
    const unused: Record<string, string[]> = {};
    for (const [service, api] of Object.entries(h.cuadra)) {
      if (typeof api !== 'object' || service === 'info') continue;
      const known = [...(PENDING[service as keyof Cuadra] ?? []), ...(INTERNAL[service as keyof Cuadra] ?? [])];
      const left = Object.entries(api).filter(([name, fn]) => typeof fn === 'function' && !new RegExp(`\\b${service}\\s*\\.${name}\\b`).test(text)).map(([name]) => name);
      if (sorted(left).join() !== sorted(known).join()) unused[service] = sorted(left);
    }
    expect(unused).toEqual({});
  });
});
