// El contrato con la pantalla: lo que sale del núcleo, ya dicho y con su destino. Hoy es martes 22 de diciembre de 2026.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { forgetRecent, openedRef, recentOf, rememberOpened } from './recent';
import { marksOf, toFound, toHit, type FoundContext } from './search';
import { amountLabel, dateLabel } from './searchWords';

let t: TestCuadra;
let ctx: FoundContext;
beforeAll(async () => {
  t = await createTestCuadra({ today: '2026-12-22' });
  const { workspace } = (await t.cuadra.demo.seed('personal')).value;
  ctx = { wsId: workspace.id, currency: workspace.currency, today: '2026-12-22' };
}, 60_000);
afterAll(async () => {
  await t.driver.close();
});

const find = async (text: string) => toFound(await t.cuadra.search.find(ctx.wsId, { text }), ctx);
const path = (rest: string) => `/e/${ctx.wsId}/${rest}`;

describe('toFound', () => {
  it('una persona: la ficha primero, con desde cuándo debe y a dónde lleva', async () => {
    const found = await find('wilfredo');
    expect(found.best).toMatchObject({ kind: 'contact', title: 'Wilfredo', to: path(`personas/${found.best!.id}`), marks: [[0, 8]] });
    expect(found.best!.about).toMatch(/^Te debe desde el /);
    expect(found.best!.amount!.minor).toBeGreaterThan(0);
  });

  it('de qué lado está lo que falta sale del dato: de quien debe, de su deuda y de lo que ya se saldó', async () => {
    expect((await find('wilfredo')).best!.side).toBe('owed');
    const all = [...(await t.cuadra.debts.list(ctx.wsId, { side: 'owe' })), ...(await t.cuadra.debts.list(ctx.wsId, { side: 'owed' }))];
    const hits = (await t.cuadra.search.lookup(ctx.wsId, all.map((d) => ({ kind: 'debt' as const, id: d.id })))).map((h) => toHit(h, ctx, [])!);
    expect(hits.map((h) => [h.id, h.side])).toEqual(all.map((d) => [d.id, d.balanceMinor > 0 ? d.side : null]));
    expect((await find('almuerzo diciembre')).groups[0]!.hits[0]!.side).toBeNull();
    const debt = { kind: 'debt' as const, id: 'd', title: 'Nevera', date: null, state: 'archived' as const, side: 'owe' as const, overdueMinor: 0 };
    expect(toHit({ ...debt, amountMinor: 0, settled: true }, ctx, [])!.side).toBeNull();
  });

  it('una factura se cobra mientras falte algo; una cotización, no', () => {
    const invoice = { kind: 'invoice' as const, id: 'i', title: 'Rosa', date: null, amountMinor: 500_00, state: 'active' as const, docKind: 'invoice' as const, number: 7, contact: 'Rosa', invoiceState: 'open' as const, pendingMinor: 200_00 };
    expect(toHit(invoice, ctx, [])!.side).toBe('owed');
    expect(toHit({ ...invoice, pendingMinor: 0, invoiceState: 'paid' }, ctx, [])!.side).toBeNull();
    expect(toHit({ ...invoice, docKind: 'quote' }, ctx, [])!.side).toBeNull();
    expect(toHit({ ...invoice, state: 'voided' }, ctx, [])!.side).toBeNull();
  });

  it('un saldo inicial no entró ni salió: va sin color y con su signo', () => {
    const opening = { kind: 'transaction' as const, id: 'o', title: 'Saldo inicial', date: null, amountMinor: 850_00, state: 'active' as const, txKind: 'opening' as const, direction: 'out' as const, account: 'Tarjeta', counterAccount: null, category: null };
    expect(toHit(opening, ctx, [])).toMatchObject({ txKind: 'opening', amount: { minor: -850_00, tone: 'neutral' } });
  });

  it('un movimiento dice su día, su categoría y su cuenta, con signo, y la lista lleva el mismo filtro', async () => {
    const found = await find('almuerzo diciembre');
    const group = found.groups.find((g) => g.kind === 'transaction')!;
    const [hit] = group.hits;
    expect(hit).toMatchObject({ kind: 'transaction', title: 'Almuerzo', amount: { tone: 'out' }, state: 'active' });
    expect(hit!.about).toMatch(/dic, Restaurantes y salidas, /);
    expect(group.more).toContain('periodo=all');
    expect(found.pieces.map((p) => [p.type, p.label, p.without])).toEqual([['word', 'almuerzo', 'diciembre'], ['date', 'diciembre 2026', 'almuerzo']]);
    expect(found.query).toBe('almuerzo diciembre');
  });

  it('anotar lleva al formulario de texto ya leído, y sin nada ofrece quitar un trozo', async () => {
    const found = await find('350 de hielo');
    expect(found.capture).toEqual({ text: '350 de hielo', to: path('nuevo?modo=texto&texto=350%20de%20hielo') });
    const none = await find('almuerzo año 2019');
    expect(none.without).toMatchObject({ dropped: { type: 'date', label: '2019' }, query: 'almuerzo' });
  });

  it('las cuentas, categorías y vistas llevan a lo suyo', async () => {
    expect((await find('ahorros')).best).toMatchObject({ kind: 'account', about: 'Ahorro' });
    const category = (await find('salario')).best ?? (await find('salario')).groups[0]!.hits[0]!;
    expect(category.to).toContain('movimientos?periodo=all&f=');
    const view = (await find('comida fuera de casa')).best!;
    expect(view).toMatchObject({ kind: 'report', about: 'Vista guardada', to: path(`movimientos?vista=${view.id}`) });
  });
});

describe('marksOf', () => {
  it('marca lo que coincide sin tildes, y une lo que se pisa', () => {
    const word = (term: string) => ({ type: 'word' as const, raw: term, start: 0, end: 0, terms: [term] });
    expect(marksOf('Café Santo Domingo', [word('cafe'), word('domingo')])).toEqual([[0, 4], [11, 18]]);
    expect(marksOf('banana', [word('ana'), word('nan')])).toEqual([[1, 5]]);
    expect(marksOf('Luz', [])).toEqual([]);
  });
});

describe('las etiquetas de lo entendido', () => {
  it('meses, años, días y tramos', () => {
    expect(dateLabel('2026-01-01', '2026-01-31', '2026-12-22')).toBe('enero 2026');
    expect(dateLabel('2025-01-01', '2025-12-31', '2026-12-22')).toBe('2025');
    expect(dateLabel('2026-12-21', '2026-12-21', '2026-12-22')).toMatch(/21 dic/);
    // Un rango, como en el resto de la app.
    expect(dateLabel('2026-12-14', '2026-12-20', '2026-12-22')).toBe('14 dic 2026 – 20 dic 2026');
  });

  it('el monto como se entendió', () => {
    const piece = (whole: number, frac: string) => ({ type: 'amount' as const, raw: '', start: 0, end: 0, terms: [], whole, frac });
    const dop = { code: 'DOP', symbol: 'RD$', minorDigits: 2 as const };
    expect(amountLabel(piece(2150, ''), dop)).toBe('RD$2,150');
    expect(amountLabel(piece(2150, '5'), dop)).toBe('RD$2,150.50');
  });
});

describe('lo último abierto', () => {
  const WS = '0190-ws';

  it('reconoce las fichas por su ruta y nada más', () => {
    expect(openedRef(`/e/${WS}/personas/0190-a`)).toEqual({ wsId: WS, ref: { kind: 'contact', id: '0190-a' } });
    expect(openedRef(`/e/${WS}/personas/sanes/0190-s`)!.ref.kind).toBe('san');
    expect(openedRef(`/e/${WS}/movimientos/0190-m`)!.ref.kind).toBe('transaction');
    for (const other of ['personas/sanes', 'personas/nueva', 'cuentas/nueva', 'movimientos', 'movimientos/0190-m/dividir', 'ajustes/espacio']) expect(openedRef(`/e/${WS}/${other}`), other).toBeNull();
  });

  it('guarda hasta cuatro por espacio, la última primero y sin repetir', () => {
    forgetRecent();
    for (const id of ['1', '2', '3', '4', '5', '3']) rememberOpened(WS, { kind: 'contact', id });
    expect(recentOf(WS).map((r) => r.id)).toEqual(['3', '5', '4', '2']);
    expect(recentOf('otro')).toEqual([]);
  });
});
