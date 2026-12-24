import { beforeAll, describe, expect, it } from 'vitest';
import type { AgentProposalPreview, AuditEntry, BalanceChange } from '../../core';
import type { ChangeContext } from '../data/changes';
import { scoped } from '../../i18n';
import { editPath } from './edit';
import { OPERATIONS, prepare, type Operation, type Prepared } from './operations.testkit';
import { openBench, type Bench, type Seen } from './proposals.testkit';
import { moneyMoved, readProposal, sameDeed, unmark, type ProposedThing } from './read';
import { actWord } from './words';
import { clientName, programOf, whoIs } from './who';

const id = (n: number) => `01a2a9b0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ctx = { t: (k: string, p?: Record<string, unknown>) => (p === undefined ? k : `${k} ${JSON.stringify(p)}`), formatMoney: (m: number) => String(m), formatDate: (d: string) => d, fields: [], accounts: [], options: new Map() } as unknown as ChangeContext;
const entry = (o: Partial<AuditEntry>): AuditEntry => ({ id: id(900), workspaceId: id(1), at: '2026-12-24T10:00:00.000Z', action: 'create', entityType: 'transaction', entityId: id(2), accountId: null, message: 'audit.tx.create', params: {}, changes: [], ...o }) as AuditEntry;
const preview = (entries: AuditEntry[], o: Partial<AgentProposalPreview> = {}): AgentProposalPreview => ({ content: '', entries, balances: [], warnings: [], movements: [], unsure: [], notes: [], ...o });
const tx = (n: number, o: Record<string, unknown> = {}) => ({ entityId: id(n), path: '*', new: { accountId: id(50), seq: n, kind: 'expense', direction: 'out', amountMinor: 125000, date: '2026-12-24', description: 'Agua', notes: '', values: {}, ...o } });

describe('lo que propone una IA', () => {
  it('un gasto: qué es, cuánto y de dónde sale', () => {
    const { things } = readProposal(preview([entry({ params: { kind: 'expense', amountMinor: 125000, description: 'Agua', date: '2026-12-24' }, changes: [tx(2)] as AuditEntry['changes'] })]), ctx, []);
    expect(things).toHaveLength(1);
    expect(things[0]).toMatchObject({ deed: 'add', title: 'Agua', kind: 'expense', minor: 125000, wasMinor: null, accountId: id(50), parts: [] });
  });

  it('una corrección lleva el monto de antes, y no lo repite entre los demás datos', () => {
    const e = entry({ action: 'edit', message: 'audit.tx.edit', params: { kind: 'expense', amountMinor: 315000, description: 'Internet' }, changes: [{ entityId: id(2), path: 'amount_minor', old: 230000, new: 315000 }] as AuditEntry['changes'] });
    const [x] = readProposal(preview([e]), ctx, []).things;
    expect(x).toMatchObject({ deed: 'edit', minor: 315000, wasMinor: 230000 });
    expect(x!.lines.map((l) => l.path)).not.toContain('amount_minor');
  });

  it('las dudas del asistente y los avisos del libro van juntos, sin las marcas de lo de fuera', () => {
    const v = readProposal(preview([], { unsure: ['⟦Agua⟧ puede estar repetido'] }), ctx, ['Caja quedará en −5']);
    expect(v.doubts).toEqual(['Agua puede estar repetido', 'Caja quedará en −5']);
    expect(unmark('⟦a⟧ y ⟦b⟧')).toBe('a y b');
  });

  it('hace lo mismo aunque cambien los ids nuevos, el número y el saldo; no si cambia el dato', () => {
    const at = (n: number, o = {}) => preview([entry({ entityId: id(n), params: { seq: n }, changes: [tx(n, o)] as AuditEntry['changes'] })], { balances: [{ type: 'account', id: id(50), name: 'Caja', beforeMinor: n, afterMinor: n * 2 }] as BalanceChange[] });
    expect(sameDeed(at(7), at(8))).toBe(true);
    expect(sameDeed(at(7), at(8, { amountMinor: 1 }))).toBe(false);
  });

  it('el total solo cuenta las cuentas: pasar de una a otra no mueve nada', () => {
    const b = (type: string, before: number, after: number) => ({ type, id: id(1), name: '', beforeMinor: before, afterMinor: after }) as BalanceChange;
    expect(moneyMoved([b('account', 100, 50), b('account', 0, 50), b('debt', 900, 0)])).toBe(0);
  });
});

describe('quién fue', () => {
  const t = (k: string) => k;
  it('se reconoce por cómo se presenta, sin su versión', () => {
    expect([programOf('claude-ai 0.14'), programOf('claude-code/2.1'), programOf('nada')]).toEqual(['claude', 'claude_code', null]);
    expect(clientName('Zed 0.180.2', t)).toBe('Zed');
  });
  it('manda el nombre que le puso la persona, también si ya se quitó', () => {
    const c = { id: id(3), name: 'La de casa', program: 'claude' } as Parameters<typeof whoIs>[2][number];
    expect(whoIs(id(3), 'claude-ai 1', [c], t)).toEqual({ id: id(3), name: 'La de casa', program: 'claude' });
    expect(whoIs(null, '', [], t)).toMatchObject({ id: 'app', name: 'assistant.someone' });
  });
});

describe('dónde se cambia', () => {
  it('lo que no tiene formulario no ofrece cambiarse', () => {
    const { things } = readProposal(preview([entry({ action: 'void', message: 'audit.tx.void', params: { amountMinor: 1 } })]), ctx, []);
    expect(things[0]!.deed).toBe('void');
    expect(editPath(id(1), id(9), { things })).toBeNull();
    expect(editPath(id(1), id(9), { things: [] })).toBeNull();
  });
});

// Una propuesta de verdad por cada operación de las siete herramientas, sobre los libros de ejemplo: que la tarjeta diga de qué
// va, sin claves ni datos en crudo, y que su botón diga lo que hace.
describe('cada operación se lee en su tarjeta', () => {
  let bench: Bench;
  let prepared: Prepared;
  beforeAll(async () => {
    bench = await openBench();
    prepared = await prepare(bench);
  }, 120_000);

  const seen = async (o: Operation): Promise<Seen> => bench.propose(o.book, o.tool, typeof o.input === 'function' ? await o.input(bench, prepared) : o.input);
  const of = (tool: string, name: string) => seen(OPERATIONS.find((o) => o.tool === tool && o.name === name)!);
  /** Una clave sin traducir, un id, una fecha o una periodicidad como las guarda el núcleo. */
  const RAW = /⟦|\b(assistant|auditlog|upcoming|accounts|sans|settings|cash)\.[a-z]|[0-9a-f]{8}-[0-9a-f]{4}-|\d{4}-\d\d-\d\d|\b(null|undefined|NaN|month|week|fortnight|expense|income)\b|\{|\}/i;

  it.each(OPERATIONS.map((o) => [`${o.tool} · ${o.name}`, o] as const))('%s', async (_name, o) => {
    const { view, word } = await seen(o);
    expect(view.things.length).toBeGreaterThan(0);
    for (const x of view.things) {
      expect(x.title).not.toBe('');
      // «Se creó el fijo» no dice cuál.
      expect(x.title).not.toMatch(/^Se /);
      // Lo que no es un movimiento dice qué clase de cosa es.
      if (x.message !== 'audit.schedule.post') expect(x.what).not.toBeNull();
      const said = [x.title, x.what ?? '', ...x.extra, ...x.lines.flatMap((l) => [l.label, l.old ?? '', l.new ?? '']), ...x.items.map((i) => i.label)];
      expect(said.filter((s) => RAW.test(s))).toEqual([]);
    }
    expect(word).not.toMatch(/^(Aceptar|Crear)$|⟦|\{/);
  });

  it('ofrece «Cambiar» donde hay un formulario que llegue relleno, y solo ahí', async () => {
    const changeable: string[] = [];
    for (const o of OPERATIONS) if (editPath(bench.ws[o.book], 'p', (await seen(o)).view) !== null) changeable.push(`${o.tool.split('_')[0]} · ${o.name}`);
    expect(changeable).toEqual([
      'fijos · crear', 'fijos · crear (se anota solo, con fin)', 'fijos · crear (transferencia)', 'fijos · crear (suscripción con prueba)', 'fijos · cambiar',
      'planificar · tope', 'planificar · crear_meta',
      'organizar · crear_cuenta', 'organizar · crear_cuenta (tarjeta)', 'organizar · cambiar_cuenta', 'organizar · saldo_inicial', 'organizar · saldo_inicial (cambiar)',
      'sanes · crear',
      'facturar · crear', 'facturar · crear (cotización sin cliente)', 'facturar · cambiar', 'facturar · duplicar',
      'contar · cuadra', 'contar · dejar', 'contar · ajustar',
    ]);
  }, 60_000);

  const lines = (s: Seen) => s.view.things.flatMap((x) => x.lines.map((l) => `${l.label}: ${l.new ?? ''}`));

  it('un fijo nuevo dice cada cuánto, desde cuándo y si se anota solo', async () => {
    const s = await of('fijos_y_suscripciones', 'crear (se anota solo, con fin)');
    expect(s.word).toBe('Crear fijo');
    expect(lines(s)).toEqual(expect.arrayContaining(['Cuándo: Cada 2 semanas, el viernes', 'Se anota: Solo, cuando toca', 'En fin de semana: El viernes de antes']));
  });

  it('quitar un tope no enseña un cero: dice que se queda sin él', async () => {
    const s = await of('planificar', 'quitar_tope');
    expect(s.view.things[0]).toMatchObject({ minor: null, lines: [{ label: 'Tope', new: 'Sin tope' }] });
  });

  it('marcar que alguien pagó dice el día, no «No»', async () => {
    expect(lines(await of('sanes', 'marcar_pago'))).toEqual(['Ronda 5, número 2: Pagado el 15 jun 2026']);
  });

  it('dos nombres de un san son un solo cambio', async () => {
    const s = await of('sanes', 'participantes');
    expect(s.view.things).toHaveLength(1);
    expect([s.word, s.view.things[0]!.lines.length]).toEqual(['Guardar nombres', 2]);
  });

  it('un arqueo dice lo contado, lo que decía el libro y la diferencia', async () => {
    const s = await of('contar_caja', 'dejar');
    expect(s.view.things[0]!.minor).toBe(prepared.boxMinor - 45_000);
    expect(lines(s)).toEqual(expect.arrayContaining([`El libro decía: ${bench.money(prepared.boxMinor)}`, `Faltan: ${bench.money(45_000)}`]));
  });

  it('una factura lleva sus líneas y no se toma por un movimiento', async () => {
    const [x] = (await of('facturar', 'crear')).view.things;
    expect(x).toMatchObject({ kind: null, what: 'Factura en borrador', items: [{ minor: 288_000 }, { minor: 60_000 }] });
    expect(x!.items.reduce((n, i) => n + i.minor, 0)).toBe(x!.minor);
  });
});

// Los renglones de la pila, de la hoja y de la tinta no tienen botón: de lo que solo cambia de estado, lo dicen ellos.
describe('en un renglón, lo que solo cambia de estado dice qué pasa', () => {
  const thing = (message: string, did: string | null = null) => ({ message, did }) as ProposedThing;
  const say = (x: ProposedThing, done: boolean) => actWord(x, done, scoped('assistant'));

  it('antes de aceptar, el verbo; en tinta, lo que pasó', () => {
    expect([say(thing('audit.schedule.pause'), false), say(thing('audit.schedule.pause', 'Se puso en pausa el fijo'), true)]).toEqual(['Pausar fijo', 'Se puso en pausa el fijo']);
    expect([say(thing('audit.question.close'), false), say(thing('audit.question.close'), true)]).toEqual(['Cerrar pregunta', 'Pregunta cerrada']);
    expect(say(thing('audit.schedule.create'), false)).toBeNull();
  });

  it('ninguna se queda sin palabras', () => {
    const messages = ['schedule.skip', 'schedule.unskip', 'schedule.link', 'subscription.cancel', 'subscription.mark', 'subscription.unmark', 'question.close', 'question.reopen'];
    for (const m of messages) for (const done of [false, true]) expect(say(thing(`audit.${m}`), done)).not.toMatch(/⟦|^(do|done)\./);
  });
});
