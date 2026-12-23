import { describe, expect, it } from 'vitest';
import type { AttentionItem, AttentionKind } from '../../core';
import { hasKey } from '../../i18n';
import { attentionBadges, attentionLines, postable, waitingLines, type Landing } from './attention';
import { movementsHref } from './txFilterUrl';

const TODAY = '2026-12-21';
let n = 0;
const item = (kind: AttentionKind, patch: Partial<AttentionItem> = {}): AttentionItem => ({
  key: `${kind}:${(n += 1)}`, kind, destination: 'accounts', urgency: 'now', count: 1, amountMinor: null, date: null, ref: null, facts: {}, ...patch,
});
const everywhere: Landing = (d) => `/e/w/${d}`;
const lines = (items: AttentionItem[], landing = everywhere, today = TODAY) => attentionLines('w', items, landing, today);
const fixed = (id: string, date: string, facts: AttentionItem['facts'] = {}) =>
  item('schedule_due', { destination: 'upcoming', amountMinor: 100, date, ref: { type: 'schedule', id, dueDate: date }, facts: { description: id, kind: 'expense', estimate: 0, reason: 'confirm', ...facts } });
const debt = (side: 'owe' | 'owed', name: string, date = TODAY, patch: Partial<AttentionItem> = {}) =>
  item('debt_due', { destination: side === 'owe' ? 'upcoming' : 'people', amountMinor: 5, date, ref: { type: 'debt', id: name }, facts: { side, name }, ...patch });
const batch = (id: string) => item('batch_unbalanced', { destination: 'movements', urgency: 'soon', amountMinor: -500, ref: { type: 'batch', id }, facts: { label: id } });
const duplicate = (id: string, patch: Partial<AttentionItem> = {}) =>
  item('duplicate', { destination: 'movements', urgency: 'soon', amountMinor: 900, facts: { description: 'Luz', laterId: `y${id}`, earlierId: `x${id}`, kind: 'expense' }, ...patch });
const filing = (obligation: string, patch: Partial<AttentionItem> = {}) =>
  item('filing_due', { destination: 'analysis', urgency: 'soon', date: '2026-12-28', facts: { obligation, period: '2026-11', confirmed: 1 }, ...patch });

describe('cada asunto, en una línea que se lee y se abre', () => {
  it('un fijo dice desde cuándo espera; varias fechas del mismo son una línea con su suma', () => {
    expect(lines([fixed('Luz', '2026-12-17'), fixed('Agua', TODAY), fixed('Sueldo', TODAY, { kind: 'income' })])).toMatchObject([
      { title: 'Luz', detail: 'Sin anotar desde el 17 dic', group: 'late', href: '/e/w/fijos/Luz?fecha=2026-12-17', minor: 100, flow: 'expense', onlyToday: false },
      { title: 'Agua', detail: 'Vence hoy', group: 'today', onlyToday: true },
      { title: 'Sueldo', detail: 'Toca hoy', flow: 'income' },
    ]);
    expect(lines([fixed('Luz', '2026-11-17'), fixed('Luz', '2026-12-17')])).toMatchObject([{ title: 'Luz', detail: '2 fechas sin anotar desde el 17 nov', minor: 200, href: '/e/w/fijos/Luz?fecha=2026-11-17' }]);
  });

  it('los fijos nunca se juntan entre sí: el monto tiene que verse antes de anotarlo', () => {
    expect(lines(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => fixed(id, TODAY)))).toHaveLength(6);
  });

  it('se anota tal cual lo que tiene monto fijo; lo estimado se pregunta en su ficha', () => {
    const [known, about, other] = lines([fixed('Luz', TODAY), fixed('Agua', TODAY, { estimate: 1, reason: 'estimate' }), debt('owed', 'Ana')]);
    expect(postable(known!)).toEqual([{ scheduleId: 'Luz', dueDate: TODAY }]);
    expect([postable(about!), about!.estimate, postable(other!)]).toEqual([[], true, []]);
  });

  it('uno que no se pudo anotar dice por qué', () => {
    const held = fixed('Alquiler', TODAY, { reason: 'debt_overpaid' });
    expect(lines([{ ...held, kind: 'schedule_held' }])).toMatchObject([{ title: 'Alquiler', detail: 'No se anotó solo: Pasa de lo que queda de la deuda' }]);
  });

  it('lo que debo y lo que me deben dicen su fecha y abren su ficha', () => {
    expect(lines([debt('owed', 'Ana', '2026-12-17'), debt('owe', 'Suplidor', '2026-12-24', { urgency: 'soon' })])).toMatchObject([
      { title: 'Cobrar a Ana', detail: 'Venció el 17 dic', group: 'late', href: '/e/w/deudas/Ana', minor: 5, flow: 'income' },
      { title: 'Pagar a Suplidor', detail: 'Vence el 24 dic', group: 'soon', href: '/e/w/deudas/Suplidor', flow: 'expense' },
    ]);
    const invoice = item('invoice_overdue', { destination: 'people', amountMinor: 5, date: '2025-12-10', ref: { type: 'invoice', id: 'f' }, facts: { number: 43, name: 'Ana' } });
    expect(lines([invoice])).toMatchObject([{ title: 'Factura 43 sin cobrar', detail: 'Venció el 10 dic 2025 · Ana', href: '/e/w/facturas/f' }]);
  });

  it('una cuenta en negativo va a sus movimientos, con su cifra', () => {
    const it = item('account_negative', { amountMinor: -500, ref: { type: 'account', id: 'a' }, facts: { name: 'Caja' } });
    expect(lines([it])).toMatchObject([{ id: it.key, title: 'Caja en negativo', detail: null, group: 'today', href: movementsHref('w', { accountIds: ['a'] }), minor: -500, flow: null, items: [it] }]);
  });

  it('un lote dice por cuánto y hacia dónde; un duplicado abre los dos movimientos', () => {
    const dup = duplicate('1');
    expect(lines([batch('Ventas'), dup])).toMatchObject([
      { title: 'Ventas', detail: 'Lote descuadrado', group: 'whenever', href: '/e/w/lotes/Ventas', minor: 500, flow: 'expense' },
      { title: 'Luz', detail: '¿Duplicado?', href: movementsHref('w', { ids: ['x1', 'y1'], period: { preset: 'all' } }), minor: 900, flow: 'expense' },
    ]);
    expect(lines([{ ...dup, facts: { ...dup.facts, description: '' } }])[0]!.title).toBe('Salida');
  });

  it('una carga repetida abre su lote, que es lo que sobra, y no se mezcla con los duplicados sueltos', () => {
    const twice = duplicate('b', { count: 12, facts: { description: 'Luz', laterId: 'y', earlierId: 'x', kind: 'expense', batchId: 'b2' } });
    expect(lines([duplicate('1'), twice, ...['2', '3', '4', '5'].map((id) => duplicate(id))])).toMatchObject([
      { title: '5 posibles duplicados en 30 días' },
      { title: '12 movimientos', detail: '¿Cargados dos veces?', href: '/e/w/lotes/b2', minor: null },
    ]);
  });

  it('con más de cuatro del mismo tipo, una sola línea que los abre todos y los pospone todos', () => {
    const batches = ['1', '2', '3', '4', '5'].map(batch);
    expect(lines(batches.slice(1))).toHaveLength(4);
    expect(lines(batches)).toMatchObject([{ title: '5 lotes descuadrados', detail: null, href: '/e/w/lotes?ver=descuadrados', minor: null, items: batches }]);
    const debts = [...['a', 'b', 'c', 'd', 'e'].map((x) => debt('owe', x)), debt('owed', 'Juana')];
    expect(lines(debts)).toMatchObject([{ title: '5 pagos vencidos o por vencer', href: '/e/w/upcoming' }, { title: 'Cobrar a Juana' }]);
  });

  it('lo que se declara: las del mismo día van juntas y sin fecha confirmada no se da ninguna', () => {
    expect(lines([filing('606'), filing('607'), filing('it1', { date: '2027-01-20' })], everywhere, '2027-01-15')).toMatchObject([
      { title: 'IT-1 de noviembre de 2026', group: 'soon', detail: 'Vence el 20 ene', href: '/e/w/impuestos' },
      { title: '606 y 607 de noviembre de 2026', group: 'whenever' },
    ]);
    expect(lines([filing('606')])).toMatchObject([{ title: '606 de noviembre', detail: 'Vence el 28 dic', group: 'soon' }]);
    expect(lines([filing('ir2', { facts: { obligation: 'ir2', period: '2025', confirmed: 0 } })])).toMatchObject([{ title: 'IR-2 de 2025', detail: 'Confirma el plazo en la DGII' }]);
  });

  it('el respaldo, el mes, el dinero que no alcanza y la conciliación a medias', () => {
    expect(
      lines([
        item('forecast_short', { urgency: 'soon', date: '2026-12-28', ref: null }),
        item('statement_open', { urgency: 'soon', date: '2026-11-30', facts: { name: 'Banco', since: '2026-12-13' } }),
        item('period_open', { urgency: 'soon', date: '2026-12-01', facts: { month: '2026-11' } }),
        item('backup_overdue', { urgency: 'soon', date: '2026-12-01', facts: { daysSince: 41, reminderDays: 30 } }),
        item('backup_overdue', { urgency: 'soon', date: '2026-12-01', facts: { reminderDays: 30 } }),
      ]),
    ).toMatchObject([
      { title: 'El dinero no alcanza el 28 dic', detail: 'Con lo anotado y lo que viene', group: 'soon', href: '/e/w/por-venir/proyeccion' },
      { title: 'Banco a medio conciliar', detail: 'Abierta hace 8 días', group: 'whenever' },
      { title: 'Cerrar noviembre', detail: null, href: '/e/w/cierres' },
      { title: 'Haz un respaldo', detail: 'El último fue hace 5 semanas', href: '/respaldo' },
      { title: 'Haz un respaldo', detail: 'Aún no hay ninguno' },
    ]);
  });

  it('al cerrar: las señales se cuentan, y lo sin clasificar abre justo esos movimientos', () => {
    const signals = ['a', 'b'].map((id) => item('signal', { destination: 'control', urgency: 'closing', ref: { type: 'signal', id } }));
    const loose = item('movement_unclassified', { destination: 'movements', urgency: 'closing', count: 4, facts: { from: '2026-05-01', to: '2026-05-31' } });
    expect(lines([loose, ...signals])).toMatchObject([
      { title: '4 movimientos sin categoría', href: movementsHref('w', { incomplete: true, period: { from: '2026-05-01', to: '2026-05-31' } }) },
      { title: '2 señales sin revisar', href: '/e/w/control' },
    ]);
  });

  it('un libro dañado va delante; después, lo atrasado, lo de hoy, lo que viene por fecha y lo demás', () => {
    const bad = item('integrity_failed', { destination: 'control', count: 2, date: '2026-12-20' });
    const all = [fixed('Agua', TODAY), bad, batch('b'), filing('606'), debt('owe', 'Tío', '2026-12-23', { urgency: 'soon' }), fixed('Luz', '2026-12-17')];
    expect(lines(all).map((l) => [l.group, l.title])).toEqual([
      ['first', 'La verificación encontró 2 problemas'],
      ['late', 'Luz'],
      ['today', 'Agua'],
      ['soon', 'Pagar a Tío'],
      ['soon', '606 de noviembre'],
      ['whenever', 'b'],
    ]);
  });

  it('un asunto sin pantalla en este espacio no se enseña ni se cuenta: no habría dónde resolverlo', () => {
    const items = [fixed('Luz', TODAY), item('account_negative', { facts: { name: 'Caja' } })];
    const landing: Landing = (d) => (d === 'accounts' ? '/x' : undefined);
    expect(lines(items, landing).map((l) => l.kind)).toEqual(['account_negative']);
    expect([waitingLines(items, landing), waitingLines(items, everywhere)]).toEqual([1, 2]);
  });

  it('todos los tipos tienen texto', () => {
    // Un objeto y no una lista: si falta un tipo, no compila.
    const kinds: Record<AttentionKind, true> = {
      schedule_due: true, schedule_held: true, debt_due: true, invoice_overdue: true, account_negative: true, integrity_failed: true, goal_over_balance: true, statement_open: true,
      batch_unbalanced: true, duplicate: true, backup_overdue: true, account_unreconciled: true, cash_uncounted: true, receipt_missing: true, movement_unclassified: true,
      signal: true, book_missing: true, question_open: true, filing_due: true, forecast_short: true, period_open: true,
    };
    for (const kind of Object.keys(kinds)) expect(hasKey(kind === 'debt_due' ? 'attention.debt_due.owe' : `attention.${kind}`), kind).toBe(true);
  });
});

it('la insignia cuenta solo lo de ahora, por destino', () => {
  expect(attentionBadges([
    item('schedule_due', { destination: 'upcoming', count: 3 }),
    item('debt_due', { destination: 'upcoming' }),
    item('account_negative'),
    item('duplicate', { destination: 'movements', urgency: 'soon' }),
    item('signal', { destination: 'control', urgency: 'closing' }),
  ])).toEqual({ upcoming: 4, accounts: 1 });
  expect(attentionBadges([])).toEqual({});
});
