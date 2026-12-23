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

  it('todas van en el respaldo', () => {
    expect(sorted(tables.filter((t) => !PLUMBING.includes(t)))).toEqual(sorted(BACKUP_TABLES));
  });

  it('todas avisan al cambiar, salvo las que cambian siempre con otra', () => {
    const silent = tables.filter((t) => !PLUMBING.includes(t) && !(TABLE_NAMES as readonly string[]).includes(t));
    // El historial entero cambia con `audit_log`; el contenido de una foto, con `attachments`.
    expect(sorted(silent)).toEqual(['attachment_blobs', 'audit_chain', 'audit_log_changes', 'audit_seals']);
  });

  it('la huella del libro dice por qué deja fuera lo que deja', () => {
    const covered = new Set<string>([...FINGERPRINT_TABLES, ...PLUMBING, 'transactions', 'transaction_field_values', 'transaction_taxes', 'workspaces']);
    const reason: Record<string, string> = {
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
    attachments: ['counts', 'list', 'read', 'remove', 'restore', 'usage'],
    audit: ['forEntity'],
    auth: ['confirmPassword'],
    backup: ['copyBefore', 'read'],
    books: ['adjust', 'adjustment', 'adjustments', 'archiveAccount', 'balanceSheet', 'cashFlow', 'catalog', 'check', 'createAccount', 'draftFrom', 'fiscalYear', 'incomeStatement', 'journal', 'ledger', 'link', 'links', 'pack', 'suggestCode', 'trialBalance', 'unarchiveAccount', 'updateAccount', 'voidAdjustment'],
    budgets: ['month', 'propose', 'set', 'setMany'],
    bulk: ['reclassify', 'revert', 'similar'],
    cards: ['list'],
    cash: ['count', 'expected', 'last', 'list'],
    clients: ['portfolio'],
    closings: ['close', 'current', 'list', 'preview', 'reopen', 'suggest'],
    contacts: ['create', 'duplicates', 'get', 'list', 'statement', 'update'],
    debts: ['addCharge', 'addPayment', 'chargeContact', 'create', 'get', 'list', 'reopen', 'totals', 'update', 'voidEntry'],
    demo: ['plan'],
    forecast: ['get', 'monthly'],
    goals: ['close', 'create', 'get', 'list', 'propose', 'put', 'putMany', 'reopen', 'reorder', 'take', 'update'],
    importCsv: ['detectColumns'],
    integrity: ['issueCode', 'verify', 'verifyCode'],
    invoices: ['aging', 'applyPayment', 'collect', 'correct', 'create', 'creditNote', 'defaults', 'discard', 'document', 'duplicate', 'fromQuote', 'get', 'issue', 'list', 'suggestLines', 'update', 'void'],
    monthClose: ['review'],
    questions: ['answer', 'ask', 'close', 'counts', 'get', 'list', 'reopen'],
    reconciliation: ['current', 'discard', 'finish', 'get', 'history', 'ignore', 'mark', 'markBefore', 'match', 'record', 'reopen', 'start', 'status', 'unignore', 'unmark', 'unmatch', 'update'],
    relations: ['of'],
    reports: ['issueCode'],
    reviews: ['apply', 'checkBook', 'copies', 'copyOf', 'draft', 'export', 'kindOf', 'openBook', 'read'],
    sans: ['totals', 'update'],
    schedules: ['agenda', 'create', 'end', 'get', 'link', 'linkCandidates', 'list', 'post', 'postMany', 'skip', 'skipMany', 'suggest', 'unskip', 'update'],
    signals: ['list', 'review', 'unreview'],
    taxes: ['changeRate', 'create', 'deactivate', 'defaults', 'documents', 'enable', 'list', 'position', 'reactivate', 'setDefaults', 'suggest', 'update'],
    templates: ['applyWithKeys', 'get'],
    transactions: ['createSplit', 'fillContext', 'habits', 'moveToAccount', 'setVoidReason', 'split', 'splitOf', 'unsplit'],
    views: ['get'],
    vouchers: ['attach', 'get', 'link', 'list', 'unlink', 'update', 'void'],
    workspaces: ['create', 'reorder'],
  };
  /** Nunca la tendrán: las usan otras funciones del núcleo o los guiones. */
  const INTERNAL: Partial<Record<keyof Cuadra, readonly string[]>> = {
    auth: ['decrypt', 'encrypt'],
    settings: ['all'],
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
