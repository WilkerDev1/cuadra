import { describe, expect, it } from 'vitest';
import { matchPath } from 'react-router';
import { attentionTotals } from '../../core/services/attention';
import type { AttentionItem, AttentionKind } from '../../core';
import { hasKey } from '../../i18n';
import { features } from '../registry/collect';
import { attentionBadges, attentionLines, postable, waitingLines, type Landing } from './attention';
import { movementsHref } from './txFilterUrl';
import { toldIn } from './useAttentionLines';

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

const paths = features.flatMap((f) => f.routes ?? []).filter((r) => r.scope === 'workspace').map((r) => `/e/:wsId/${r.path}`);
const registered = (href: string) => paths.some((path) => matchPath(path, href.split('?')[0]!) !== null);

describe('cada asunto, en una línea que se lee y se abre', () => {
  it('con una sola cosa abre esa cosa, o donde se resuelve: lo decide lo que es, no a qué apunta', () => {
    const account = { type: 'account', id: 'a' } as const;
    const cases = [
      [item('cash_uncounted', { ref: account, facts: { name: 'Caja' } }), '/e/w/cuentas/a/contar'],
      [item('account_unreconciled', { ref: account, facts: { name: 'Banco' } }), '/e/w/cuentas/a/conciliar'],
      [item('statement_open', { ref: { type: 'statement', id: 's' }, facts: { name: 'Banco', accountId: 'a', since: '2026-12-13' } }), '/e/w/conciliaciones/s'],
      [item('card_due', { destination: 'upcoming', ref: account, date: TODAY, facts: { name: 'Visa' } }), '/e/w/cuentas/a'],
      [item('goal_over_balance', { destination: 'upcoming', ref: account, facts: { name: 'Caja' } }), '/e/w/por-venir/apartados'],
      [item('invoice_overdue', { destination: 'people', date: TODAY, ref: { type: 'invoice', id: 'i' }, facts: { name: 'Ana', number: 12 } }), '/e/w/facturas/i'],
      [debt('owed', 'd'), '/e/w/deudas/d'],
      [batch('b'), '/e/w/lotes/b'],
      [fixed('Luz', TODAY), `/e/w/por-venir/fijos/Luz?fecha=${TODAY}`],
    ] as const;
    for (const [it, href] of cases) {
      const found = lines([it])[0]!.href;
      expect(registered(found), found).toBe(true);
      if (it.kind !== 'schedule_due') expect(found, it.kind).toBe(href);
    }
  });

  it('lo comprado a crédito sin comprobante es su propio renglón, y lleva donde se pone', () => {
    const facts = { from: '2026-06-01', to: '2026-06-30' };
    const [movements, credit] = lines([
      item('receipt_missing', { key: 'receipt_missing:2026-06', destination: 'movements', count: 3, amountMinor: 900, facts }),
      item('receipt_missing', { key: 'receipt_missing:2026-06:credit', destination: 'movements', count: 2, amountMinor: 500, facts: { ...facts, credit: '2026-06' } }),
    ]);
    expect([movements!.title, credit!.title]).toEqual(['3 gastos sin comprobante', '2 compras a crédito sin comprobante']);
    expect(credit!.href).toBe('/e/w/impuestos/arreglar?periodo=2026-06-01..2026-06-30');
    expect(registered(credit!.href)).toBe(true);
    expect(movements!.href.startsWith('/e/w/movimientos?')).toBe(true);
  });

  it('con muchas facturas, deudas o cuentas con apartados de más, la lista ya filtrada', () => {
    const five = (kind: AttentionKind, patch: Partial<AttentionItem>) => lines([1, 2, 3, 4, 5].map(() => item(kind, patch)))[0]!;
    const found = [
      five('invoice_overdue', { destination: 'people', date: TODAY, facts: { number: 1, name: 'x' } }),
      five('debt_due', { destination: 'people', date: TODAY, facts: { side: 'owed', name: 'x' } }),
      five('goal_over_balance', { destination: 'upcoming' }),
      five('card_due', { destination: 'upcoming', date: TODAY }),
    ];
    expect(found.map((l) => [l.title, l.href])).toEqual([
      ['5 facturas vencidas', '/e/w/facturas?ver=pendientes'],
      ['5 cobros vencidos', '/e/w/deudas?lado=owed'],
      ['5 cuentas con más apartado que saldo', '/e/w/por-venir/apartados'],
      ['5 tarjetas por pagar', '/e/w/upcoming'],
    ]);
    for (const l of found.slice(0, 3)) expect(registered(l.href), l.href).toBe(true);
  });

  it('el corte de una tarjeta dice cuánto y para cuándo, y se abre en su cuenta', () => {
    const card = item('card_due', { destination: 'upcoming', urgency: 'soon', amountMinor: 700, date: '2026-12-24', ref: { type: 'account', id: 't' }, facts: { name: 'Visa' } });
    expect(lines([card])).toMatchObject([{ title: 'Visa', detail: 'Vence el 24 dic', group: 'soon', href: '/e/w/cuentas/t', minor: 700, flow: null, side: 'out', step: { does: 'form', word: 'Pagar', href: '/e/w/transferencia?hacia=t&monto=7.00' } }]);
    expect(postable(lines([card])[0]!)).toEqual([]);
  });

  it('un fijo dice cuándo vencía, o cuándo tocaba si es dinero que llega; varias fechas del mismo son una línea con su suma', () => {
    expect(lines([fixed('Luz', '2026-12-17'), fixed('Agua', TODAY), fixed('Sueldo', TODAY, { kind: 'income' })])).toMatchObject([
      { title: 'Luz', detail: 'Venció hace 4 días', group: 'late', href: '/e/w/fijos/Luz?fecha=2026-12-17', minor: 100, flow: 'expense', onlyToday: false },
      { title: 'Agua', detail: 'Vence hoy', group: 'today', onlyToday: true },
      { title: 'Sueldo', detail: 'Toca hoy', flow: 'income' },
    ]);
    expect(lines([fixed('Sueldo', '2026-12-20', { kind: 'income' })])[0]!.detail).toBe('Tocaba ayer');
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

  it('las fechas retenidas de un mismo fijo también son una línea, y «muchos» cuenta fijos, no fechas', () => {
    const held = (id: string, date: string) => ({ ...fixed(id, date, { reason: 'account_archived' }), kind: 'schedule_held' as const });
    const months = ['07', '08', '09', '10', '11'].map((m) => held('Alquiler', `2026-${m}-17`));
    expect(lines(months)).toMatchObject([{ title: 'Alquiler', detail: '5 fechas sin anotar solas: Esta cuenta está archivada. Desarchívala para anotar en ella.', minor: 500, href: '/e/w/fijos/Alquiler?fecha=2026-07-17' }]);
    expect(lines([...months, ...['a', 'b', 'c'].map((id) => held(id, TODAY))])).toHaveLength(4);
    expect(lines([...months, ...['a', 'b', 'c', 'd'].map((id) => held(id, TODAY))])).toMatchObject([{ title: '5 pagos fijos que no se pudieron anotar', href: '/e/w/upcoming' }]);
  });

  it('los fijos retenidos no suman en una cifra lo que entra con lo que sale, y un estimado se dice', () => {
    const held = (id: string, kind: string, estimate = 0) => ({ ...fixed(id, TODAY, { kind, estimate, reason: 'account_archived' }), kind: 'schedule_held' as const });
    const items = ['income', 'expense'].flatMap((kind) => [1, 2, 3, 4, 5].map((i) => held(`${kind}${i}`, kind, kind === 'income' && i === 3 ? 1 : 0)));
    const totals = attentionTotals(items);
    expect(lines(items)).toMatchObject([
      { title: '5 ingresos fijos que no se pudieron anotar', flow: 'income', minor: totals.inMinor, estimate: true },
      { title: '5 pagos fijos que no se pudieron anotar', flow: 'expense', minor: totals.outMinor, estimate: false },
    ]);
  });

  it('nada abre una pantalla que aún no existe: se va a donde sí se puede mirar', () => {
    const found = lines([
      item('statement_open', { urgency: 'soon', date: '2026-11-30', ref: { type: 'statement', id: 's' }, facts: { name: 'Banco', accountId: 'a', since: '2026-12-13' } }),
      filing('606'),
      item('integrity_failed', { destination: 'control', count: 1, date: TODAY }),
    ]);
    for (const l of found) expect(l.href === '/e/w/control' || l.href === '/e/w/analysis' || registered(l.href), `${l.kind} ${l.href}`).toBe(true);
  });

  it('lo que debo y lo que me deben dicen su fecha y abren su ficha', () => {
    expect(lines([debt('owed', 'Ana', '2026-12-17'), debt('owe', 'Suplidor', '2026-12-24', { urgency: 'soon' })])).toMatchObject([
      { title: 'Ana', detail: 'Venció hace 4 días', group: 'late', href: '/e/w/deudas/Ana', minor: 5, flow: 'income', side: 'in', step: { does: 'form', word: 'Cobrar', href: '/e/w/personas/cobrar?deuda=Ana' } },
      { title: 'Suplidor', detail: 'Vence el 24 dic', group: 'soon', href: '/e/w/deudas/Suplidor', flow: 'expense', side: 'out', step: { word: 'Pagar' } },
    ]);
    const invoice = item('invoice_overdue', { destination: 'people', amountMinor: 5, date: '2025-12-10', ref: { type: 'invoice', id: 'f' }, facts: { number: 43, name: 'Ana' } });
    expect(lines([invoice])).toMatchObject([{ title: 'Ana', detail: 'Venció el 10 dic 2025 · Factura n.º\u00a043', href: '/e/w/facturas/f', step: { word: 'Cobrar', href: '/e/w/personas/cobrar?factura=f' } }]);
  });

  it('una cuenta en negativo va a sus movimientos, con su cifra', () => {
    const it = item('account_negative', { amountMinor: -500, ref: { type: 'account', id: 'a' }, facts: { name: 'Caja' } });
    expect(lines([it])).toMatchObject([{ id: it.key, title: 'Caja', detail: 'En negativo', group: 'today', href: movementsHref('w', { accountIds: ['a'] }), minor: -500, flow: null, side: null, step: { does: 'open', word: 'Revisar' }, items: [it] }]);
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
    expect(lines(batches)).toMatchObject([{ title: '5 lotes descuadrados', detail: null, href: '/e/w/lotes?ver=descuadrados', minor: null, items: batches }]);
    const debts = [...['a', 'b', 'c', 'd', 'e'].map((x) => debt('owe', x)), debt('owed', 'Juana')];
    expect(lines(debts)).toMatchObject([{ title: '5 pagos vencidos o por vencer', href: '/e/w/deudas?lado=owe', minor: 25, side: 'out' }, { title: 'Juana' }]);
  });

  it('lo que se declara: las del mismo día van juntas y sin fecha confirmada no se da ninguna', () => {
    expect(lines([filing('606'), filing('607'), filing('it1', { date: '2027-01-20' })], everywhere, '2027-01-15')).toMatchObject([
      { title: 'ITBIS\u00a0· IT-1 de noviembre de 2026', group: 'soon', detail: 'Vence el 20 ene', href: '/e/w/impuestos?periodo=2026-12-01..2026-12-31' },
      { title: '606 y 607 de noviembre de 2026', group: 'whenever' },
    ]);
    expect(lines([filing('606')])).toMatchObject([{ title: 'Compras\u00a0· 606 de noviembre', detail: 'Vence el 28 dic', group: 'soon', href: '/e/w/impuestos?periodo=2026-11-01..2026-11-30' }]);
    expect(lines([filing('ir2', { facts: { obligation: 'ir2', period: '2025', confirmed: 0 } })])).toMatchObject([{ title: 'Declaración anual\u00a0· IR-2 de 2025', detail: 'Confirma el plazo en la DGII' }]);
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
      { title: 'Banco', detail: 'A medio conciliar desde hace 8 días', group: 'whenever', step: { word: 'Seguir' } },
      { title: 'Mes de noviembre', detail: 'Sin cerrar', href: '/e/w/cierres', step: { word: 'Cerrar' } },
      { title: 'Respaldo', detail: 'El último fue hace 5 semanas', href: '/respaldo', step: { does: 'open', word: 'Respaldar', href: '/respaldo' } },
      { title: 'Respaldo', detail: 'Aún no hay ninguno' },
    ]);
  });

  it('al cerrar: las señales se cuentan, y lo sin clasificar abre justo esos movimientos', () => {
    const signals = ['a', 'b'].map((id) => item('signal', { destination: 'control', urgency: 'closing', ref: { type: 'signal', id } }));
    const loose = item('movement_unclassified', { destination: 'movements', urgency: 'closing', count: 4, facts: { from: '2026-05-01', to: '2026-05-31' } });
    expect(lines([loose, ...signals])).toMatchObject([
      { title: '4 movimientos sin categoría', href: movementsHref('w', { incomplete: true, period: { from: '2026-05-01', to: '2026-05-31' } }) },
      { title: '2 señales sin revisar', href: '/e/w/senales' },
    ]);
  });

  it('un libro dañado va delante; después, lo atrasado, lo de hoy, lo que viene por fecha y lo demás', () => {
    const bad = item('integrity_failed', { destination: 'control', count: 2, date: '2026-12-20' });
    const all = [fixed('Agua', TODAY), bad, batch('b'), filing('606'), debt('owe', 'Tío', '2026-12-23', { urgency: 'soon' }), fixed('Luz', '2026-12-17')];
    expect(lines(all).map((l) => [l.group, l.title])).toEqual([
      ['first', 'La verificación encontró 2 problemas'],
      ['late', 'Luz'],
      ['today', 'Agua'],
      ['soon', 'Tío'],
      ['soon', 'Compras\u00a0· 606 de noviembre'],
      ['whenever', 'b'],
    ]);
  });

  it('un asunto sin pantalla en este espacio no se enseña ni se cuenta: no habría dónde resolverlo', () => {
    const items = [fixed('Luz', TODAY), item('account_negative', { facts: { name: 'Caja' } })];
    const landing: Landing = (d) => (d === 'accounts' ? '/x' : undefined);
    expect(lines(items, landing).map((l) => l.kind)).toEqual(['account_negative']);
    expect([waitingLines(items, landing), waitingLines(items, everywhere)]).toEqual([1, 2]);
  });

  it('cada fila lleva a su siguiente paso: anotar, abrir el cobro ya puesto o su propia ficha', () => {
    const step = (it: AttentionItem) => lines([it])[0]!.step;
    expect(step(fixed('Luz', TODAY))).toMatchObject({ does: 'post', word: 'Pagado' });
    expect(step(fixed('Sueldo', TODAY, { kind: 'income' }))).toMatchObject({ does: 'post', word: 'Llegó' });
    // Sin saber cuánto fue, se pregunta en su ficha.
    expect(step(fixed('Agua', TODAY, { estimate: 1 }))).toMatchObject({ does: 'form', word: 'Pagado', href: `/e/w/fijos/Agua?fecha=${TODAY}` });
    expect(lines([fixed('Luz', '2026-11-17'), fixed('Luz', '2026-12-17')])[0]!.step).toMatchObject({ does: 'open', word: 'Revisar' });
    expect(step(item('question_open', { destination: 'control' }))).toMatchObject({ does: 'open', word: 'Contestar' });
    expect(lines([batch('a'), batch('b')])[0]).toMatchObject({ title: '2 lotes descuadrados', step: { does: 'open', word: 'Ver', href: '/e/w/lotes?ver=descuadrados' } });
  });

  it('quien debe se reconoce como en Personas; sin ficha suya, por la deuda', () => {
    const ana = debt('owed', 'Ana', TODAY, { facts: { side: 'owed', name: 'Ana', contactId: 'c1' } });
    expect(lines([ana, debt('owed', 'Suelta'), fixed('Luz', TODAY)]).map((l) => l.who)).toEqual([{ id: 'c1', name: 'Ana' }, { id: 'Suelta', name: 'Suelta' }, null]);
  });

  it('todos los tipos tienen texto', () => {
    // Un objeto y no una lista: si falta un tipo, no compila.
    const kinds: Record<AttentionKind, readonly string[]> = {
      schedule_due: ['', '.dates'], schedule_held: ['', '.why', '.dates', '.expense.many', '.income.many', '.transfer.many'], debt_due: ['', '.owe.many', '.owed.many'], card_due: ['', '.many'],
      invoice_overdue: ['', '.many'], account_negative: ['', '.detail', '.many'], integrity_failed: ['', '.detail', '.open'], goal_over_balance: ['', '.detail', '.many'], statement_open: ['', '.since', '.many'],
      batch_unbalanced: ['', '.detail', '.many'], duplicate: ['', '.detail', '.batch', '.batch.detail', '.many'], backup_overdue: ['', '.last', '.never'],
      account_unreconciled: ['', '.many'], cash_uncounted: ['', '.many'], receipt_missing: [''], movement_unclassified: [''], signal: ['', '.many'], book_missing: [''],
      question_open: [''], proposal_waiting: ['', '.many'], filing_due: ['', '.confirm'], forecast_short: ['', '.detail'], period_open: ['', '.detail'],
    };
    for (const [kind, forms] of Object.entries(kinds)) for (const form of forms) expect(hasKey(`attention.${kind}${form}`), `${kind}${form}`).toBe(true);
  });
});

it('lo que Pendientes ya dice no lo repite otra tarjeta, y un negativo en la tarjeta no esconde su corte', () => {
  const row = { source: 'card', scheduleId: null, debtId: null, toAccountId: 't', dueDate: TODAY, date: TODAY } as const;
  const due = item('card_due', { ref: { type: 'account', id: 't' }, date: TODAY });
  expect(toldIn([due])(row)).toBe(true);
  expect(toldIn([item('account_negative', { ref: { type: 'account', id: 't' } })])(row)).toBe(false);
  const fixedRow = { ...row, source: 'schedule', scheduleId: 'Luz', toAccountId: null } as const;
  expect(toldIn([fixed('Luz', TODAY)])(fixedRow)).toBe(true);
  expect(toldIn([fixed('Agua', TODAY)])(fixedRow)).toBe(false);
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
