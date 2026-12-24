// Ayudas de PRUEBA: propuestas de verdad, como las que deja un programa conectado en los libros de ejemplo, leídas como las
// lee la tarjeta (las mismas palabras, los mismos campos, el mismo botón). No lo importa ningún módulo de la app.
import { Money, type AgentProposal, type Id, type Minor } from '../../core';
import { t, scoped } from '../../i18n';
import { formatDate, typographicMinus } from '../../i18n/format';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { agentGate } from '../data/agent';
import type { ChangeContext } from '../data/changes';
import { warningText } from '../data/warningText';
import { readProposal, type ProposalView } from './read';
import { actionWord } from './words';

export const BOOKS = ['colmado', 'personal'] as const;
export type BookName = (typeof BOOKS)[number];
const MODULES = ['invoices', 'taxes', 'books', 'budget', 'goals', 'subscriptions', 'small_spend', 'san'] as const;

export interface Seen {
  proposal: AgentProposal;
  view: ProposalView;
  /** Lo que dice el botón. */
  word: string;
  /** Lo que contestó la herramienta. */
  said: string;
}

export interface Bench extends TestCuadra {
  ws: Record<BookName, Id>;
  money: (minor: Minor) => string;
  /** Propone con esa herramienta y lee la tarjeta que saldría. Falla si no quedó esperando. */
  propose(book: BookName, tool: string, operation: Record<string, unknown>, extra?: Record<string, unknown>): Promise<Seen>;
  /** La referencia con la que esa conexión conoce un movimiento. */
  movementRef(book: BookName, text: string): Promise<string>;
  /** La de una factura, cuando hay varias de la misma persona: la que empieza así. */
  invoiceRef(book: BookName, client: string, starts: string): Promise<string>;
}

export async function openBench(today = '2026-06-15'): Promise<Bench> {
  const bench = await createTestCuadra({ today });
  const ws = {} as Record<BookName, Id>;
  for (const name of BOOKS) {
    ws[name] = (await bench.cuadra.demo.seed(name)).value.workspace.id;
    await bench.cuadra.settings.setWs(ws[name], 'modules', Object.fromEntries(MODULES.map((m) => [m, true])));
  }
  const added = await bench.cuadra.connections.add({ program: 'claude', name: 'Claude', spaces: BOOKS.map((b) => ws[b]), grant: 'propose' });
  const faults: unknown[] = [];
  const gate = agentGate({ cuadra: bench.cuadra, clock: bench.clock, openScreen: async () => ({ ok: true, name: '' }), onFault: (e) => faults.push(e) });
  const call = async (tool: string, input: object) => {
    const out = await gate.answer({ key: added.key, face: 'mcp', client: 'claude-ai 1', ask: { do: 'call', tool, input, mode: 'do' } });
    if (faults.length > 0) throw faults[0];
    return out;
  };
  const currency = (await bench.cuadra.workspaces.get(ws.colmado)).currency;
  const money = (minor: Minor): string => typographicMinus(Money.format(minor, { locale: 'es-DO', currency }));

  const context = async (space: Id): Promise<ChangeContext & { accounts: Awaited<ReturnType<typeof bench.cuadra.accounts.list>> }> => {
    const [fields, accounts, taxes] = await Promise.all([
      bench.cuadra.fields.list(space, { includeInactive: true }),
      bench.cuadra.accounts.list(space, { includeArchived: true }),
      bench.cuadra.taxes.list(space, { includeInactive: true }),
    ]);
    const names = { account: new Map(accounts.map((a) => [a.id, a.name])), tax: new Map(taxes.map((x) => [x.id, x.name])) };
    return { t, formatMoney: money, formatDate, fields, nameOf: (type, id) => names[type].get(id) ?? null, accounts };
  };

  return {
    ...bench,
    ws,
    money,
    async propose(book, tool, operation, extra = {}) {
      const list = tool === 'contar_caja' ? operation : { operaciones: [operation] };
      const before = new Set((await bench.cuadra.agentProposals.list(ws[book])).map((p) => p.id));
      const out = await call(tool, { espacio: (await bench.cuadra.workspaces.get(ws[book])).name, ...list, ...extra, repetir: true });
      const proposal = (await bench.cuadra.agentProposals.list(ws[book])).find((p) => !before.has(p.id));
      if (proposal === undefined) throw new Error(`${tool} ${JSON.stringify(operation)} no quedó en propuesta (${out.code}): ${out.text}`);
      const ctx = await context(ws[book]);
      const tw = scoped('capture');
      const view = readProposal(proposal.preview, ctx, proposal.preview.warnings.flatMap((w) => warningText(w, tw, { accounts: ctx.accounts, money }) ?? []));
      // Se descarta: la siguiente se propone sobre el mismo libro. `repetir` porque una prueba vuelve a pedir lo mismo.
      await bench.cuadra.agentProposals.discard([proposal.id]);
      return { proposal, view, word: actionWord(view, scoped('assistant'), money), said: out.text };
    },
    async movementRef(book, text) {
      const out = await call('buscar_movimientos', { espacio: (await bench.cuadra.workspaces.get(ws[book])).name, texto: text });
      const ref = /mov_[a-z2-9]{4}_\d+/.exec(out.text)?.[0];
      if (ref === undefined) throw new Error(`sin movimiento «${text}»: ${out.text}`);
      return ref;
    },
    async invoiceRef(book, client, starts) {
      // Con varias, la herramienta las enumera: de ahí sale la referencia.
      const out = await call('facturar', { espacio: (await bench.cuadra.workspaces.get(ws[book])).name, operaciones: [{ que: 'duplicar', factura: client }] });
      const ref = new RegExp(`"${starts} de [^"]*\\((fac_[a-z2-9_]+)\\)"`).exec(out.text)?.[1];
      if (ref === undefined) throw new Error(`sin factura «${starts}»: ${out.text}`);
      return ref;
    },
  };
}
