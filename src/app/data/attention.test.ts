import { describe, expect, it } from 'vitest';
import type { AttentionItem, AttentionKind } from '../../core';
import { matchPath } from 'react-router';
import { hasKey } from '../../i18n';
import { features } from '../registry/collect';
import { attentionBadges, attentionLines, type Landing } from './attention';
import { movementsHref } from './txFilterUrl';

let n = 0;
const item = (kind: AttentionKind, patch: Partial<AttentionItem> = {}): AttentionItem => ({
  key: `${kind}:${(n += 1)}`, kind, destination: 'accounts', urgency: 'now', count: 1, amountMinor: null, date: null, ref: null, facts: {}, ...patch,
});
const everywhere: Landing = (d) => `/e/w/${d}`;
const lines = (items: AttentionItem[], landing = everywhere) => attentionLines('w', items, landing);

const paths = features.flatMap((f) => f.routes ?? []).filter((r) => r.scope === 'workspace').map((r) => `/e/:wsId/${r.path}`);
const registered = (href: string) => paths.some((path) => matchPath(path, href.split('?')[0]!) !== null);

describe('cada asunto, en una línea que se lee y se abre', () => {
  it('con una sola cosa abre esa cosa, o donde se resuelve: lo decide lo que es, no a qué apunta', () => {
    const account = { type: 'account', id: 'a' } as const;
    const cases = [
      [item('cash_uncounted', { ref: account, facts: { name: 'Caja' } }), '/e/w/cuentas/a/contar'],
      [item('account_unreconciled', { ref: account, facts: { name: 'Banco' } }), '/e/w/cuentas/a'],
      [item('card_due', { destination: 'upcoming', ref: account, facts: { name: 'Visa' } }), '/e/w/cuentas/a'],
      [item('goal_over_balance', { destination: 'upcoming', ref: account, facts: { name: 'Caja' } }), '/e/w/por-venir/apartados'],
      [item('invoice_overdue', { destination: 'people', ref: { type: 'invoice', id: 'i' }, facts: { name: 'Ana', number: 12 } }), '/e/w/facturas/i'],
      [item('debt_due', { destination: 'people', ref: { type: 'debt', id: 'd' }, facts: { side: 'owed', name: 'Juan' } }), '/e/w/deudas/d'],
      [item('batch_unbalanced', { destination: 'movements', ref: { type: 'batch', id: 'b' }, facts: { label: 'Ventas' } }), '/e/w/lotes/b'],
    ] as const;
    for (const [it, href] of cases) {
      expect(lines([it])[0]!.href, it.kind).toBe(href);
      expect(registered(href), href).toBe(true);
    }
  });

  it('con varias facturas, deudas o cuentas con apartados de más, la lista ya filtrada', () => {
    const three = (kind: AttentionKind, patch: Partial<AttentionItem>) => lines([1, 2, 3].map(() => item(kind, patch)))[0]!;
    const found = [
      three('invoice_overdue', { destination: 'people' }),
      three('debt_due', { destination: 'people', facts: { side: 'owed', name: 'x' } }),
      three('goal_over_balance', { destination: 'upcoming' }),
      three('card_due', { destination: 'upcoming' }),
    ];
    expect(found.map((l) => [l.text, l.href])).toEqual([
      ['3 facturas vencidas', '/e/w/facturas?ver=pendientes'],
      ['3 deudas por cobrar', '/e/w/deudas?lado=owed'],
      ['3 cuentas con más apartado que saldo', '/e/w/por-venir/apartados'],
      ['3 tarjetas por pagar', '/e/w/upcoming'],
    ]);
    for (const l of found.slice(0, 3)) expect(registered(l.href), l.href).toBe(true);
  });

  it('una cuenta en negativo va a sus movimientos, con su cifra', () => {
    const it = item('account_negative', { amountMinor: -500, ref: { type: 'account', id: 'a' }, facts: { name: 'Caja' } });
    expect(lines([it])).toEqual([{ id: it.key, kind: 'account_negative', text: 'Caja en negativo', href: movementsHref('w', { accountIds: ['a'] }), minor: -500, flow: null }]);
  });

  it('un lote dice por cuánto y hacia dónde; un duplicado abre los dos movimientos', () => {
    const batch = item('batch_unbalanced', { destination: 'movements', amountMinor: -500, ref: { type: 'batch', id: 'b' }, facts: { label: 'Ventas' } });
    const dup = item('duplicate', { destination: 'movements', amountMinor: 900, facts: { description: 'Luz', laterId: 'y', earlierId: 'x', kind: 'expense' } });
    expect(lines([batch, dup])).toMatchObject([
      { text: 'Lote descuadrado: Ventas', href: '/e/w/lotes/b', minor: 500, flow: 'expense' },
      { text: '¿Duplicado? Luz', href: movementsHref('w', { ids: ['x', 'y'], period: { preset: 'all' } }), minor: 900, flow: 'expense' },
    ]);
    expect(lines([{ ...dup, facts: { ...dup.facts, description: '' } }])[0]!.text).toBe('¿Duplicado? Salida');
  });

  it('una carga repetida abre su lote, que es lo que sobra, y no se mezcla con los duplicados sueltos', () => {
    const twice = item('duplicate', { destination: 'movements', count: 12, amountMinor: 900, facts: { description: 'Luz', laterId: 'y', earlierId: 'x', kind: 'expense', batchId: 'b2' } });
    const loose = ['1', '2', '3'].map((id) => item('duplicate', { destination: 'movements', facts: { description: 'Luz', laterId: `y${id}`, earlierId: `x${id}`, kind: 'expense' } }));
    expect(lines([loose[0]!, twice, loose[1]!, loose[2]!])).toMatchObject([
      { text: '3 posibles duplicados en 30 días' },
      { text: '¿Cargado dos veces? 12 movimientos', href: '/e/w/lotes/b2', minor: null },
    ]);
  });

  it('con más de dos del mismo tipo, una sola línea que los abre todos', () => {
    const batches = ['1', '2', '3'].map((id) => item('batch_unbalanced', { destination: 'movements', ref: { type: 'batch', id }, facts: { label: id } }));
    expect(lines(batches.slice(1))).toHaveLength(2);
    expect(lines(batches)).toMatchObject([{ text: '3 lotes descuadrados', href: '/e/w/lotes?ver=descuadrados', minor: null }]);
    const dups = ['1', '2', '3'].map((id) => item('duplicate', { destination: 'movements', facts: { description: 'Luz', laterId: `y${id}`, earlierId: `x${id}`, kind: 'expense' } }));
    expect(lines(dups)).toMatchObject([{ text: '3 posibles duplicados en 30 días', href: movementsHref('w', { ids: ['x1', 'x2', 'x3', 'y1', 'y2', 'y3'], period: { preset: 'all' } }) }]);
  });

  it('lo que debo y lo que me deben no se mezclan', () => {
    const debt = (side: 'owe' | 'owed', name: string) => item('debt_due', { destination: side === 'owe' ? 'upcoming' : 'people', amountMinor: 5, ref: { type: 'debt', id: name }, facts: { side, name } });
    expect(lines([debt('owe', 'Suplidor'), debt('owed', 'Juana'), debt('owe', 'Banco'), debt('owe', 'Tío')])).toMatchObject([
      { text: '3 deudas por pagar', href: '/e/w/deudas?lado=owe' },
      { text: 'Por cobrar: Juana', href: '/e/w/deudas/Juana', minor: 5, flow: 'income' },
    ]);
  });

  it('respaldo y fijos con varias fechas', () => {
    expect(lines([item('backup_overdue', { facts: { daysSince: 41, reminderDays: 30 } })])).toMatchObject([{ text: 'Último respaldo hace 5 semanas', href: '/respaldo' }]);
    expect(lines([item('backup_overdue', { facts: { reminderDays: 30 } })])[0]!.text).toBe('Aún no hay respaldo');
    const fixed = item('schedule_due', { destination: 'upcoming', count: 3, amountMinor: 30, facts: { description: 'Alquiler', kind: 'expense' } });
    expect(lines([fixed])).toMatchObject([{ text: 'Alquiler: 3 fechas por registrar', minor: 30, flow: 'expense', href: '/e/w/upcoming' }]);
  });

  it('al cerrar: las señales se cuentan, y lo sin clasificar abre justo esos movimientos', () => {
    const signals = ['a', 'b'].map((id) => item('signal', { destination: 'control', urgency: 'closing', ref: { type: 'signal', id } }));
    const loose = item('movement_unclassified', { destination: 'movements', urgency: 'closing', count: 4, facts: { from: '2026-05-01', to: '2026-05-31' } });
    expect(lines([loose, ...signals])).toMatchObject([
      { text: '4 movimientos sin categoría', href: movementsHref('w', { incomplete: true, period: { from: '2026-05-01', to: '2026-05-31' } }) },
      { text: '2 señales sin revisar', href: '/e/w/control' },
    ]);
  });

  it('un asunto sin pantalla en este espacio no se enseña: no habría dónde resolverlo', () => {
    expect(lines([item('schedule_due', { destination: 'upcoming' }), item('account_negative', { facts: { name: 'Caja' } })], (d) => (d === 'accounts' ? '/x' : undefined)).map((l) => l.kind)).toEqual(['account_negative']);
  });

  it('todos los tipos tienen texto', () => {
    // Un objeto y no una lista: si falta un tipo, no compila.
    const kinds: Record<AttentionKind, readonly string[]> = {
      schedule_due: ['', '.dates', '.many'], schedule_held: ['', '.many'], debt_due: ['.owe', '.owe.many', '.owed', '.owed.many'], card_due: ['', '.many'],
      invoice_overdue: ['', '.many'], account_negative: ['', '.many'], integrity_failed: [''], goal_over_balance: ['', '.many'], statement_open: ['', '.many'],
      batch_unbalanced: ['', '.many'], duplicate: ['', '.batch', '.many'], backup_overdue: ['', '.never'], account_unreconciled: ['', '.many'],
      cash_uncounted: ['', '.many'], receipt_missing: [''], movement_unclassified: [''], signal: [''], book_missing: [''], question_open: [''],
      filing_due: ['', '.month', '.many'],
    };
    for (const [kind, forms] of Object.entries(kinds)) for (const form of forms) expect(hasKey(`attention.${kind}${form}`), `${kind}${form}`).toBe(true);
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
