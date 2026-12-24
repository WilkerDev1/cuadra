// Conciliación: lo que dice el banco frente a lo anotado. Los estados de cuenta son inventados.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { createRng } from '../demo/prng';
import { isDomainError } from '../errors';
import type { FieldValues, Id, IsoDate, Minor, ViewRecipe } from '../types';
import { archiveAccount, balanceOf, codeOf, countRows, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import type { StatementInput, StatementLineView, StatementView } from './reconciliation';

let h: TestCuadra;
let ws: Id;
let bank: Id;
let cash: Id;
let card: Id;
let category: SeededField;
const R = () => h.cuadra.reconciliation;
const T = () => h.cuadra.transactions;

beforeEach(async () => {
  h = await createTestCuadra({ today: '2026-06-30' });
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  cash = await seedAccount(h, ws, { name: 'Caja' });
  card = await seedAccount(h, ws, { name: 'Tarjeta', type: 'card' });
  category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Luz', 'Comisiones', 'Ventas'] });
});
afterEach(() => h.driver.close());

const pick = (label: string): FieldValues => ({ [category.id]: { type: 'list', optionId: category.options[label]! } });
/** Con signo: + entra, − sale. */
async function add(date: IsoDate, amount: Minor, description: string, values: FieldValues = {}, accountId: Id = bank): Promise<Id> {
  return (await T().create({ accountId, kind: amount > 0 ? 'income' : 'expense', amountMinor: Math.abs(amount), date, description, values })).value.id;
}
const opening = (amount: Minor, date: IsoDate = '2026-06-01', accountId: Id = bank) =>
  T().setOpening(accountId, { amountMinor: Math.abs(amount), direction: amount < 0 ? 'out' : 'in', date }).then((m) => m.value.id);
type Line = readonly [date: IsoDate, amount: Minor, description: string, reference?: string];
const money = (v: Minor) => (v / 100).toFixed(2);
/** Un CSV de banco con saldo corrido. */
function csv(start: Minor, lines: readonly Line[]): NonNullable<StatementInput['source']> {
  let balance = start;
  const rows = lines.map(([date, amount, description, reference = '']) => {
    balance += amount;
    return [date, description, reference, amount < 0 ? money(-amount) : '', amount > 0 ? money(amount) : '', money(balance)].join(',');
  });
  return { kind: 'text', text: ['Fecha,Descripción,Referencia,Débito,Crédito,Balance', ...rows].join('\n') };
}
const start = async (input: Partial<StatementInput> = {}): Promise<StatementView> => (await R().start({ accountId: bank, ...input })).value;
const line = (v: StatementView, text: string): StatementLineView => {
  const found = v.lines.find((l) => l.description.includes(text));
  if (found === undefined) throw new Error(`Sin línea «${text}»`);
  return found;
};
const brief = (v: StatementView) => v.lines.map((l) => [l.description, l.state, l.proposal?.as ?? null]);
const close = (through: string) =>
  h.driver.run("INSERT INTO period_closings (id, workspace_id, through_date, snapshot, closed_at) VALUES (?, ?, ?, '{}', ?)", [h.ids.next(), ws, through, '2026-06-01T00:00:00.000Z']);

/** Un mes corriente: saldo inicial, venta y luz anotadas; la comisión no. */
async function month() {
  const open = await opening(1_000_000);
  const sale = await add('2026-06-05', 250_000, 'Venta a Juana Ejemplo', pick('Ventas'));
  const power = await add('2026-06-10', -87_350, 'Electricidad', pick('Luz'));
  const source = csv(1_000_000, [
    ['2026-06-05', 250_000, 'TRANSFERENCIA JUANA EJEMPLO'],
    ['2026-06-11', -87_350, 'PAGO ELECTRICIDAD'],
    ['2026-06-30', -17_500, 'COMISION MANEJO DE CUENTA', '00046110'],
  ]);
  return { open, sale, power, source };
}

describe('abrir', () => {
  it('mirar no guarda nada; abrir marca lo seguro, el saldo inicial y dice qué falta', async () => {
    const m = await month();
    const p = await R().preview({ accountId: bank, source: m.source });
    expect(p).toMatchObject({ openingMinor: 1_000_000, closingMinor: 1_145_150, throughDate: '2026-06-30', alreadyReconciled: 0, openStatementId: null, flipped: false, remembered: false });
    expect(p.lines).toHaveLength(3);
    expect(await countRows(h.driver, 'statements')).toBe(0);

    const before = await countRows(h.driver, 'audit_log');
    const v = await start({ source: m.source, fileName: 'junio.csv' });
    expect(brief(v)).toEqual([
      ['TRANSFERENCIA JUANA EJEMPLO', 'matched', null],
      ['PAGO ELECTRICIDAD', 'matched', null],
      ['COMISION MANEJO DE CUENTA', 'pending', 'movement'],
    ]);
    expect(v.lines.map((l) => l.auto)).toEqual([true, true, false]);
    expect(v.marked.map((t) => t.id)).toEqual([m.open]);
    expect(v).toMatchObject({ closingMinor: 1_145_150, reconciledMinor: 1_162_650, differenceMinor: -17_500, pendingLines: 1, ready: false, missing: [], earlier: null, accountName: 'Banco' });
    expect(v.parts).toMatchObject([{ code: 'lines_pending', count: 1, amountMinor: -17_500 }]);
    expect(v.statement).toMatchObject({ source: 'text', status: 'open', fileName: 'junio.csv', fromDate: '2026-06-05' });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect(await R().current(bank)).toEqual(v);
    expect(await R().current(cash)).toBeNull();
  });

  it('a mano: solo saldo y fecha, y se marca lo que aparece en el estado de cuenta', async () => {
    const open = await opening(1_000_000);
    const sale = await add('2026-06-05', 250_000, 'Venta');
    const later = await add('2026-06-29', -40_000, 'Cheque sin cobrar');
    const v = await start({ closingMinor: 1_250_000, throughDate: '2026-06-30' });
    expect(v.lines).toEqual([]);
    expect(v.missing.map((t) => t.id)).toEqual([later, sale, open]);
    expect(v).toMatchObject({ differenceMinor: 1_250_000, ready: false });
    const s = await R().mark(v.statement.id, [open, sale]);
    expect(s.value).toMatchObject({ differenceMinor: 0, ready: true });
    expect(s.auditActionId).toBeNull();
    // Marcar dos veces no hace nada; quitar devuelve la diferencia.
    expect((await R().mark(v.statement.id, [open])).value.differenceMinor).toBe(0);
    expect((await R().unmark(v.statement.id, [sale])).value.differenceMinor).toBe(250_000);
  });

  it('pide lo que no viene y rechaza lo que no vale, sin dejar nada a medias', async () => {
    await opening(1_000_000);
    const code = (input: Partial<StatementInput>) => codeOf(start(input));
    expect(await code({})).toBe('invalid_amount');
    expect(await code({ closingMinor: 10 })).toBe('invalid_date');
    expect(await code({ closingMinor: 1.5, throughDate: '2026-06-30' })).toBe('invalid_amount');
    expect(await code({ closingMinor: 10, throughDate: '2026-07-02' })).toBe('invalid_date');
    expect(await code({ accountId: 'no-existe', closingMinor: 10, throughDate: '2026-06-30' })).toBe('not_found');
    expect(await code({ source: { kind: 'text', text: 'hola\nqué tal' } })).toBe('statement_file_invalid');
    // La última línea manda sobre una fecha final anterior.
    expect(await code({ source: csv(0, [['2026-06-20', 100, 'X']]), throughDate: '2026-06-10' })).toBe('invalid_date');
    await archiveAccount(h, cash);
    expect(await code({ accountId: cash, closingMinor: 10, throughDate: '2026-06-30' })).toBe('account_archived');
    expect(await countRows(h.driver, 'statements')).toBe(0);
    await start({ closingMinor: 10, throughDate: '2026-06-30' });
    expect(await code({ closingMinor: 10, throughDate: '2026-06-30' })).toBe('statement_open');
  });

  it('una moneda que no es la del espacio se avisa, y se puede seguir', async () => {
    const ofx = (code: string) => `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${code}<BANKACCTFROM><ACCTID>77</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20260605<TRNAMT>10.00<FITID>1<NAME>X</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>10.00<DTASOF>20260630</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    await expect(start({ source: { kind: 'text', text: ofx('USD') } })).rejects.toMatchObject({ code: 'statement_file_invalid', details: { reason: 'currency', currency: 'USD', expected: 'DOP' } });
    expect((await start({ source: { kind: 'text', text: ofx('USD') }, ignoreCurrency: true })).lines).toHaveLength(1);
  });

  it('recuerda cómo se leyó el CSV de cada cuenta', async () => {
    const text = (n: number) => `a;b;c\n0${n}/06/2026;VENTA;10,00\n0${n + 1}/06/2026;COMPRA;20,00`;
    const guessed = await R().preview({ accountId: bank, source: { kind: 'text', text: text(3) } });
    const layout = { ...guessed.table!.layout, signs: 'inverted' as const };
    const v = await start({ source: { kind: 'text', text: text(3) }, layout, closingMinor: -3_000 });
    expect(v.lines.map((l) => l.amountMinor)).toEqual([-1_000, -2_000]);
    await R().discard(v.statement.id);
    const next = await R().preview({ accountId: bank, source: { kind: 'text', text: text(5) } });
    expect(next).toMatchObject({ remembered: true });
    expect(next.lines.map((l) => l.amountMinor)).toEqual([-1_000, -2_000]);
    // En otra cuenta no, y si el archivo cambia de columnas tampoco.
    expect((await R().preview({ accountId: cash, source: { kind: 'text', text: text(5) } })).remembered).toBe(false);
    expect((await R().preview({ accountId: bank, source: { kind: 'text', text: text(5).replace('a;b;c', 'x;y;z') } })).remembered).toBe(false);
  });

  it('una tarjeta que enseña lo que debes en positivo se lee al derecho', async () => {
    await opening(-100_000, '2026-06-01', card);
    await add('2026-06-05', -50_000, 'Restaurante', {}, card);
    const source = csv(100_000, [['2026-06-05', 50_000, 'RESTAURANTE LA MESA'], ['2026-06-20', -30_000, 'PAGO RECIBIDO']]);
    const v = await start({ accountId: card, source });
    expect(v.lines.map((l) => [l.amountMinor, l.state])).toEqual([[-50_000, 'matched'], [30_000, 'pending']]);
    expect(v).toMatchObject({ closingMinor: -120_000, differenceMinor: 30_000 });
    await R().discard(v.statement.id);
  });

  it('un OFX de tarjeta se lee igual después de corregir las columnas', async () => {
    await opening(-100_000, '2026-06-01', card);
    const tx = (day: string, amount: string, name: string) => `<STMTTRN><DTPOSTED>${day}<TRNAMT>${amount}<FITID>${day}<NAME>${name}</STMTTRN>`;
    const text = `<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>DOP<CCACCTFROM><ACCTID>77</CCACCTFROM><BANKTRANLIST>${tx('20260605', '500.00', 'RESTAURANTE')}${tx('20260620', '-300.00', 'PAGO')}</BANKTRANLIST><LEDGERBAL><BALAMT>1200.00<DTASOF>20260630</LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
    const read = async (layout?: StatementInput['layout']) => {
      const p = await R().preview({ accountId: card, source: { kind: 'text', text }, ...(layout === undefined ? {} : { layout }) });
      return [p.lines.map((l) => l.amountMinor), p.closingMinor];
    };
    const right = [[-50_000, 30_000], -120_000];
    expect(await read()).toEqual(right);
    // Aquí no hay columnas: los signos que se dicen son sobre lo que ya se enseñó.
    expect(await read({ signs: 'as_is' })).toEqual(right);
    expect(await read({ signs: 'inverted' })).toEqual([[50_000, -30_000], 120_000]);
  });

  it('a mano el saldo va con su signo: un sobregiro en el banco y una tarjeta a favor', async () => {
    await opening(-500_000);
    const v = await start({ closingMinor: -500_000, throughDate: '2026-06-30' });
    expect((await R().mark(v.statement.id, [v.missing[0]!.id])).value).toMatchObject({ closingMinor: -500_000, differenceMinor: 0 });
    // Con la tarjeta debiendo en el libro, un saldo a favor se queda a favor: quien lo escribe ya dice el sentido.
    await add('2026-06-05', -50_000, 'Restaurante', {}, card);
    expect((await R().preview({ accountId: card, closingMinor: 50_000, throughDate: '2026-06-30' })).closingMinor).toBe(50_000);
    expect((await start({ accountId: card, closingMinor: 50_000, throughDate: '2026-06-30' })).closingMinor).toBe(50_000);
  });
});

describe('la primera conciliación', () => {
  it('lo viejo que suma el saldo inicial del banco se da por conciliado', async () => {
    await opening(1_000_000, '2026-01-01');
    await add('2026-02-10', -300_000, 'Compra vieja');
    await add('2026-06-04', 50_000, 'Venta');
    const v = await start({ source: csv(700_000, [['2026-06-04', 50_000, 'DEPOSITO VENTA']]) });
    expect(v).toMatchObject({ differenceMinor: 0, ready: true });
    expect(v.marked).toHaveLength(2);
  });

  it('el libro nació a mitad del mes: lo que el banco trae de antes ya está en el saldo inicial', async () => {
    await opening(900_000, '2026-06-15');
    await add('2026-06-20', -20_000, 'Agua');
    const v = await start({ source: csv(1_000_000, [['2026-06-03', -150_000, 'PAGO ALQUILER'], ['2026-06-10', 50_000, 'DEPOSITO'], ['2026-06-20', -20_000, 'PAGO AGUA']]) });
    expect(v.lines.map((l) => [l.state, l.ignoredReason])).toEqual([['ignored', 'Ya está en el saldo inicial'], ['ignored', 'Ya está en el saldo inicial'], ['matched', null]]);
    expect(v).toMatchObject({ differenceMinor: 0, ready: true });
  });

  it('las marcas de la casilla «Conciliado» sirven de punto de partida', async () => {
    const tick = await seedField(h, ws, { key: 'conciliado', type: 'bool', role: 'reconciled' });
    await opening(1_000_000, '2026-01-01');
    const paid = await add('2026-02-10', -300_000, 'Compra vieja', { [tick.id]: { type: 'bool', value: true } });
    await add('2026-02-11', -99_900, 'Cheque que nunca se cobró');
    const opened = await h.driver.get<{ id: string }>("SELECT id FROM transactions WHERE kind = 'opening'");
    await h.driver.run('INSERT INTO transaction_field_values (transaction_id, field_id, value_bool) VALUES (?, ?, 1)', [opened!.id, tick.id]);
    const v = await start({ source: csv(700_000, [['2026-06-04', -100, 'COMISION']]) });
    expect(v.marked.map((t) => t.id).sort()).toEqual([opened!.id, paid].sort());
    expect(v.earlier).toMatchObject({ count: 1, amountMinor: -99_900 });
  });

  it('si no cuadra no se toca nada, se explica, y se puede dar por bueno lo viejo de una vez', async () => {
    await opening(1_000_000, '2026-01-01');
    await add('2026-02-10', -300_000, 'Compra vieja');
    const v = await start({ source: csv(650_000, [['2026-06-04', -5_000, 'COMISION']]) });
    expect(v.marked).toEqual([]);
    expect(v.earlier).toMatchObject({ count: 2, amountMinor: 700_000 });
    expect(v.parts.map((p) => p.code)).toEqual(expect.arrayContaining(['opening_gap', 'lines_pending']));
    const s = await R().markBefore(v.statement.id);
    // Queda lo que de verdad falta: 50 000 de más en el libro y la comisión.
    expect(s.value.differenceMinor).toBe(-55_000);
    expect(await codeOf(R().markBefore(v.statement.id, '2026-12-01'))).toBe('invalid_date');
  });

  it('si no caben todos y el corte cae a mitad de un día, «marcar» lo de antes no toca lo que sigue en la lista', async () => {
    await opening(1_000_000, '2026-01-01');
    await T().createMany({
      workspaceId: ws,
      batch: { source: 'import', accountId: bank, label: 'banco.csv' },
      drafts: Array.from({ length: 2_100 }, (_, i) => ({ accountId: bank, kind: 'expense' as const, amountMinor: 100 + i, date: '2026-06-10', description: `Venta ${i}` })),
      audit: { action: 'import', message: 'audit.batch.import' },
    });
    const v = await start({ closingMinor: 0, throughDate: '2026-06-30' });
    expect(v.missing).toHaveLength(2_000);
    expect(v.earlier).toMatchObject({ throughDate: '2026-06-10', beforeSeq: expect.any(Number) });
    await R().markBefore(v.statement.id, v.earlier!.throughDate, v.earlier!.beforeSeq);
    const after = await R().get(v.statement.id);
    expect(after.earlier).toBeNull();
    expect(after.marked.length - v.marked.length).toBe(v.earlier!.count);
    expect(after.missing.map((m) => m.id)).toEqual(v.missing.map((m) => m.id));
  });
});

describe('emparejar', () => {
  it('uno a uno, y deshacer deja todo como estaba', async () => {
    await opening(100_000);
    const a = await add('2026-06-12', 40_000, 'Cobro');
    const v = await start({ source: csv(100_000, [['2026-06-25', 40_000, 'ABONO VARIOS']]) });
    const id = v.statement.id;
    const one = line(v, 'ABONO');
    expect(one.state).toBe('pending');
    const s = await R().match(id, [{ lineIds: [one.id], transactionIds: [a] }]);
    expect(s.value).toMatchObject({ differenceMinor: 0, ready: true });
    expect(s.auditActionId).toBeNull();
    expect((await R().unmatch(id, [one.id])).value).toMatchObject({ differenceMinor: v.differenceMinor, reconciledMinor: v.reconciledMinor, ready: false });
    expect(await R().get(id)).toEqual(v);
  });

  it('a mano se llega a cualquier movimiento libre de la cuenta, por viejo que sea', async () => {
    await opening(1_000_000, '2025-01-01');
    const old = await add('2025-02-10', -80_000, 'Cheque del taller', {});
    await add('2026-06-08', -79_000, 'Café y jabón');
    await add('2026-06-12', 80_000, 'Reembolso');
    await add('2026-06-12', -4_200, 'Luz');
    await add('2026-06-12', -80_000, 'De otra cuenta', {}, cash);
    const v = await start({ source: csv(1_000_000, [['2026-06-12', -80_000, 'CHEQUE 0042'], ['2026-06-12', -4_200, 'PAGO LUZ']]) });
    const id = v.statement.id;
    const cheque = line(v, 'CHEQUE');
    expect(v.missing.map((m) => m.id)).not.toContain(old);
    const ids = async (opts: { text?: string; limit?: number } = {}) => (await R().candidates(id, cheque.id, { limit: 40, ...opts })).list.map((m) => m.description);

    // Justo ese monto, luego el mismo sentido y al final lo contrario. Lo ya conciliado y lo de otra cuenta, no.
    expect(await ids()).toEqual(['Cheque del taller', 'Café y jabón', 'Reembolso']);
    expect(await R().candidates(id, cheque.id, { limit: 1 })).toMatchObject({ list: [{ id: old }], total: 3 });
    expect(await ids({ text: 'CAFE jab' })).toEqual(['Café y jabón']);
    expect(await ids({ text: '790.0' })).toEqual(['Café y jabón']);
    expect(await ids({ text: '100%' })).toEqual([]);
    // Lo escrito se lee como en Movimientos y en Buscar: también por la cuenta, el mes y el monto.
    expect(await ids({ text: 'banco junio' })).toEqual(['Café y jabón', 'Reembolso']);
    expect(await ids({ text: '12/6' })).toEqual(['Reembolso']);
    expect(await codeOf(R().candidates(id, 'no-existe', { limit: 1 }))).toBe('not_found');

    await R().match(id, [{ lineIds: [cheque.id], transactionIds: [old] }]);
    expect(line(await R().get(id), 'CHEQUE')).toMatchObject({ state: 'matched', movements: [{ id: old }] });
  });

  it('a mano también se llega a lo que se anotó mucho después porque el mes estaba cerrado', async () => {
    await opening(1_000_000, '2026-05-01');
    await close('2026-06-15');
    const parts = [await add('2026-06-16', -30_000, 'Compra uno'), await add('2026-06-16', -20_000, 'Compra dos')];
    const v = await start({ source: csv(1_000_000, [['2026-05-31', -50_000, 'COMPRAS']]) });
    const compras = line(v, 'COMPRAS');
    const { list } = await R().candidates(v.statement.id, compras.id, { limit: 40 });
    expect(list.map((m) => m.id).sort()).toEqual([...parts].sort());
    await R().match(v.statement.id, [{ lineIds: [compras.id], transactionIds: parts }]);
    expect(line(await R().get(v.statement.id), 'COMPRAS').state).toBe('matched');
  });

  it('un depósito que junta varias ventas', async () => {
    await opening(100_000);
    const sales = [await add('2026-06-10', 12_345, 'Venta mostrador'), await add('2026-06-10', 23_456, 'Venta mostrador'), await add('2026-06-11', 34_567, 'Venta mostrador')];
    const v = await start({ source: csv(100_000, [['2026-06-12', 70_368, 'DEPOSITO EN EFECTIVO']]) });
    const dep = line(v, 'DEPOSITO');
    expect(dep.proposal).toMatchObject({ as: 'match', sure: false });
    expect((dep.proposal as { transactionIds: Id[] }).transactionIds.slice().sort()).toEqual(sales.slice().sort());
    const r = await R().record(v.statement.id, [{ lineId: dep.id }]);
    expect(r.value.done).toMatchObject([{ lineId: dep.id, as: 'match' }]);
    expect(r.value.summary).toMatchObject({ differenceMinor: 0, ready: true });
    expect(r.auditActionId).toBeNull(); // no creó nada
    expect(await countRows(h.driver, 'transactions')).toBe(4);
  });

  it('varias líneas para un movimiento: van juntas y se sueltan juntas', async () => {
    await opening(100_000);
    const rent = await add('2026-06-10', -30_000, 'Alquiler');
    const v = await start({ source: csv(100_000, [['2026-06-10', -20_000, 'TRANSF 1 DE 2 LOCAL'], ['2026-06-10', -10_000, 'TRANSF 2 DE 2 LOCAL']]) });
    const ids = v.lines.map((l) => l.id);
    const m = await R().match(v.statement.id, [{ lineIds: ids, transactionIds: [rent] }]);
    expect(m.value).toMatchObject({ differenceMinor: 0, ready: true });
    expect(m.auditActionId).not.toBeNull();
    const after = await R().get(v.statement.id);
    expect(after.lines.map((l) => [l.state, l.groupLineIds, l.movements.map((t) => t.id)])).toEqual([['matched', [ids[1]], [rent]], ['matched', [ids[0]], [rent]]]);
    await R().unmatch(v.statement.id, [ids[1]!]);
    const back = await R().get(v.statement.id);
    expect(back.lines).toEqual(v.lines);
    expect(back.differenceMinor).toBe(v.differenceMinor);
  });

  it('a una pareja de varias líneas que dejó de cuadrar se le suma otra sin soltarla antes', async () => {
    await opening(100_000);
    const rent = await add('2026-06-10', -10_000, 'Alquiler');
    const v = await start({ source: csv(100_000, [['2026-06-10', -6_000, 'TRANSF 1'], ['2026-06-10', -4_000, 'TRANSF 2'], ['2026-06-11', -1_000, 'TRANSF 3']]) });
    const [one, two, three] = v.lines.map((l) => l.id) as [Id, Id, Id];
    await R().match(v.statement.id, [{ lineIds: [one, two], transactionIds: [rent] }]);
    await T().update(rent, { amountMinor: 11_000 });
    expect((await R().get(v.statement.id)).lines.map((l) => [l.state, l.groupLineIds])).toEqual([['differs', [two]], ['differs', [one]], ['pending', []]]);
    await R().match(v.statement.id, [{ lineIds: [one, two, three], transactionIds: [rent] }]);
    expect((await R().get(v.statement.id)).lines.map((l) => [l.state, l.groupLineIds.length])).toEqual([['matched', 2], ['matched', 2], ['matched', 2]]);
  });

  it('solo se une lo que suma igual, y nada se empareja dos veces', async () => {
    await opening(100_000);
    const a = await add('2026-06-10', 5_000, 'A');
    const b = await add('2026-06-10', 5_000, 'B');
    const other = await add('2026-06-10', 5_000, 'En caja', {}, cash);
    const v = await start({ source: csv(100_000, [['2026-06-20', 5_000, 'UNO'], ['2026-06-21', 5_000, 'DOS'], ['2026-06-22', 7_000, 'TRES']]) });
    const [one, two, three] = v.lines.map((l) => l.id) as [Id, Id, Id];
    const match = (...pairs: Array<{ lineIds: Id[]; transactionIds: Id[] }>) => R().match(v.statement.id, pairs);
    await expect(match({ lineIds: [three], transactionIds: [a] })).rejects.toMatchObject({ code: 'statement_unbalanced', details: { reason: 'pair', differenceMinor: 2_000 } });
    await expect(match({ lineIds: [one, two], transactionIds: [a, b] })).rejects.toMatchObject({ details: { reason: 'many_to_many' } });
    await expect(match({ lineIds: [one], transactionIds: [a] }, { lineIds: [two], transactionIds: [a] })).rejects.toMatchObject({ details: { reason: 'repeated' } });
    expect(await codeOf(match({ lineIds: [one], transactionIds: [other] }))).toBe('not_found');
    expect(await codeOf(match({ lineIds: [], transactionIds: [a] }))).toBe('not_found');
    expect(await codeOf(match({ lineIds: ['nada'], transactionIds: [a] }))).toBe('not_found');
    await match({ lineIds: [one], transactionIds: [a] });
    // Cambiar de línea un movimiento suelta la de antes.
    await match({ lineIds: [two], transactionIds: [a] });
    const after = await R().get(v.statement.id);
    expect(after.lines.map((l) => l.movements.map((t) => t.id))).toEqual([[], [a], []]);
    expect(await countRows(h.driver, 'statement_items')).toBe(2); // con el saldo inicial
  });

  it('quitar la marca de un movimiento emparejado deshace su pareja', async () => {
    const m = await month();
    const v = await start({ source: m.source });
    await R().unmark(v.statement.id, [m.sale]);
    expect(line(await R().get(v.statement.id), 'JUANA').state).toBe('pending');
  });

  it('ignorar una línea pide un motivo y se puede devolver', async () => {
    const m = await month();
    const v = await start({ source: m.source });
    const fee = line(v, 'COMISION').id;
    expect(await codeOf(R().ignore(v.statement.id, [fee], '  '))).toBe('reason_required');
    expect(await codeOf(R().ignore(v.statement.id, [fee], 'x'.repeat(201)))).toBe('text_too_long');
    const s = await R().ignore(v.statement.id, [fee], ' El banco la devolvió ');
    // Ignorar no hace cuadrar: la diferencia sigue y dice por qué.
    expect(s.value).toMatchObject({ differenceMinor: -17_500, pendingLines: 0, ready: false });
    expect(s.value.parts).toMatchObject([{ code: 'lines_ignored', amountMinor: -17_500 }]);
    expect(line(await R().get(v.statement.id), 'COMISION')).toMatchObject({ state: 'ignored', ignoredReason: 'El banco la devolvió', proposal: null });
    await R().unignore(v.statement.id, [fee]);
    expect(await R().get(v.statement.id)).toEqual(v);
  });
});

describe('dato y filtro', () => {
  it('cada movimiento dice en qué conciliación está, y «sin conciliar» lo filtra', async () => {
    const m = await month();
    const extra = await add('2026-06-30', -1_000, 'Cheque sin cobrar');
    const ids = async (reconciled: boolean) => (await h.cuadra.queries.listTransactions(ws, { filter: { accountIds: [bank], reconciled } })).items.map((r) => r.id).sort();
    const v = await start({ source: m.source });
    const row = async (id: Id) => (await h.cuadra.queries.listTransactions(ws, { filter: { accountIds: [bank] } })).items.find((r) => r.id === id)!;
    // Abierta: se ve la marca, pero todavía no cuenta como conciliado.
    expect((await row(m.sale)).statement).toEqual({ id: v.statement.id, done: false, throughDate: '2026-06-30' });
    expect((await row(extra)).statement).toBeNull();
    expect(await ids(true)).toEqual([]);
    await R().record(v.statement.id, [{ lineId: line(v, 'COMISION').id }]);
    await R().finish(v.statement.id);
    expect((await T().get(m.sale)).statement).toEqual({ id: v.statement.id, done: true, throughDate: '2026-06-30' });
    expect(await ids(false)).toEqual([extra]);
    expect(await ids(true)).toHaveLength(4);
    expect(await h.cuadra.queries.totals(ws, { accountIds: [bank], reconciled: false })).toMatchObject({ count: 1 });
  });

  it('una compra dividida es una sola línea del banco', async () => {
    await opening(100_000);
    const buy = await add('2026-06-10', -30_000, 'Supermercado El Sol');
    await T().split(buy, { parts: [{ amountMinor: 10_000, values: pick('Luz') }, { amountMinor: 20_000, values: pick('Ventas') }] });
    const v = await start({ source: csv(100_000, [['2026-06-11', -30_000, 'COMPRA SUPERMERCADO EL SOL']]) });
    expect(v.lines[0]).toMatchObject({ state: 'matched', auto: true });
    expect(v.lines[0]!.movements).toHaveLength(2);
    expect(v).toMatchObject({ differenceMinor: 0, ready: true });
  });
});

describe('anotar lo que falta', () => {
  it('en bloque y en una sola acción: fijo, abono, transferencia y movimiento, cada uno por su puerta', async () => {
    await opening(5_000_000);
    const rent = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 1_800_000, description: 'Alquiler del local', rule: { freq: 'month', startDate: '2026-06-28' } })).value.id;
    const owed = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Pedro Ejemplo', initial: { amountMinor: 200_000, date: '2026-05-01' } })).value.id;
    const v = await start({
      source: csv(5_000_000, [
        ['2026-06-25', 80_000, 'TRANSFERENCIA PEDRO EJEMPLO'],
        ['2026-06-26', -300_000, 'RETIRO CAJERO CENTRO'],
        ['2026-06-29', -1_800_000, 'PAGO ALQUILER LOCAL'],
        ['2026-06-30', -17_500, 'COMISION MANEJO DE CUENTA', '00046110'],
      ]),
    });
    expect(line(v, 'PEDRO').proposal).toMatchObject({ as: 'debt', debtId: owed, name: 'Pedro Ejemplo' });
    expect(line(v, 'ALQUILER').proposal).toMatchObject({ as: 'schedule', scheduleId: rent, dueDate: '2026-06-28', sameAmount: true });
    expect(line(v, 'COMISION').proposal).toEqual({ as: 'movement', description: 'Comision manejo de cuenta', values: pick('Comisiones'), taxIds: [], from: 'habit', why: 'name' });

    const audits = await countRows(h.driver, 'audit_log');
    const r = await R().record(v.statement.id, v.lines.map((l) => (l.description.startsWith('RETIRO') ? { lineId: l.id, as: 'transfer' as const, otherAccountId: cash, description: 'Retiro para caja' } : { lineId: l.id })));
    expect(await countRows(h.driver, 'audit_log')).toBe(audits + 1);
    expect(r.value.failed).toEqual([]);
    expect(r.value.done.map((d) => d.as)).toEqual(['debt', 'transfer', 'schedule', 'movement']);
    expect(r.value.summary).toMatchObject({ differenceMinor: 0, ready: true });

    expect(await balanceOf(h.driver, bank)).toBe(5_000_000 + 80_000 - 300_000 - 1_800_000 - 17_500);
    expect(await balanceOf(h.driver, cash)).toBe(300_000);
    expect((await h.cuadra.debts.get(owed)).balanceMinor).toBe(120_000);
    // El fijo quedó registrado: no vuelve a pedirse ni se duplica.
    expect(await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' })).toEqual([]);
    expect(await h.driver.all('SELECT due_date, status, transaction_id FROM schedule_occurrences')).toMatchObject([{ due_date: '2026-06-28', status: 'posted', transaction_id: r.value.done[2]!.transactionIds[0] }]);
    const fee = await T().get(r.value.done[3]!.transactionIds[0]!);
    expect(fee).toMatchObject({ kind: 'expense', amountMinor: 17_500, date: '2026-06-30', description: 'Comision manejo de cuenta', notes: 'Ref. 00046110' });
    // Cada movimiento sabe de qué acción salió.
    for (const d of r.value.done) expect((await T().history(d.transactionIds[0]!)).map((a) => a.message)).toEqual(['audit.statement.record']);
  });

  it('lo ya anotado va primero: ni otro movimiento ni otro fijo', async () => {
    await opening(1_000_000);
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 50_000, description: 'Internet', rule: { freq: 'month', startDate: '2026-06-20' } });
    const out = (await T().createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50_000, date: '2026-06-20', description: 'Retiro' })).value.out.id;
    const v = await start({ source: csv(1_000_000, [['2026-06-21', -50_000, 'RETIRO CAJERO']]) });
    expect(v.lines[0]).toMatchObject({ state: 'matched', auto: true, movements: [{ id: out }] });
    // Aunque se suelte, sigue proponiendo la pata que existe antes que el fijo del mismo monto.
    await R().unmatch(v.statement.id, [v.lines[0]!.id]);
    const again = await R().get(v.statement.id);
    expect(again.lines[0]!.proposal).toMatchObject({ as: 'match', transactionIds: [out] });
    await R().record(v.statement.id, [{ lineId: again.lines[0]!.id }]);
    expect(await countRows(h.driver, 'transactions')).toBe(3);
  });

  it('propone lo que se hizo la última vez con esa descripción, también desde el banco', async () => {
    await opening(1_000_000, '2026-05-01');
    const may = await start({ source: csv(1_000_000, [['2026-05-31', -17_500, 'COMISION MANEJO CTA 0531']]), throughDate: '2026-05-31' });
    const done = await R().record(may.statement.id, [{ lineId: may.lines[0]!.id, description: 'Comisión del banco', values: pick('Comisiones') }]);
    await R().finish(may.statement.id);
    const june = await start({ source: csv(982_500, [['2026-06-30', -18_000, 'COMISION MANEJO CTA 0630']]) });
    // Con otras cifras solo se aprende el concepto y la categoría, y esa además la nombra la línea del banco.
    expect(june.lines[0]!.proposal).toEqual({ as: 'movement', description: 'Comisión del banco', values: pick('Comisiones'), taxIds: [], from: 'habit', why: 'name' });
    // Si la categoría se fusionó, propone la que quedó.
    await h.cuadra.fields.mergeOptions(category.options['Comisiones']!, category.options['Luz']!);
    expect((await R().get(june.statement.id)).lines[0]!.proposal).toMatchObject({ values: pick('Luz') });
    expect((await T().get(done.value.done[0]!.transactionIds[0]!)).values).toEqual(pick('Luz'));
  });

  it('lo que no se puede vuelve con su motivo y lo demás entra', async () => {
    await opening(1_000_000);
    await close('2026-05-31');
    const v = await start({ source: csv(1_000_000, [['2026-05-30', -1_000, 'VIEJA'], ['2026-06-10', -2_000, 'BUENA'], ['2026-06-11', -3_000, 'MALA'], ['2026-06-12', 4_000, 'ENTRA']]) });
    const id = (text: string) => line(v, text).id;
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Banco', initial: { amountMinor: 100_000, date: '2026-06-01' } })).value.id;
    const r = await R().record(v.statement.id, [
      { lineId: id('VIEJA') },
      { lineId: id('BUENA') },
      { lineId: id('MALA'), values: { nada: { type: 'text', value: 'x' } } },
      { lineId: id('ENTRA'), as: 'debt', debtId: debt },
      { lineId: 'no-existe' },
    ]);
    expect(r.value.done.map((d) => d.lineId)).toEqual([id('BUENA')]);
    expect(r.value.failed.map((f) => [f.lineId, f.code])).toEqual(expect.arrayContaining([[id('VIEJA'), 'period_closed'], [id('ENTRA'), 'debt_side_mismatch'], ['no-existe', 'not_found']]));
    expect(r.value.failed).toHaveLength(4);
    // Con otra fecha, la vieja entra en el periodo abierto y sigue siendo pareja de su línea.
    const again = await R().record(v.statement.id, [{ lineId: id('VIEJA'), date: '2026-06-01' }]);
    expect(again.value.failed).toEqual([]);
    expect(line(await R().get(v.statement.id), 'VIEJA')).toMatchObject({ state: 'matched', movements: [{ date: '2026-06-01' }] });
    expect((await R().record(v.statement.id, [{ lineId: id('VIEJA') }])).value.failed).toMatchObject([{ code: 'statement_unbalanced', details: { reason: 'line_resolved' } }]);
  });

  it('deshacer lo aceptado lo quita todo junto: anula lo creado, suelta parejas y el fijo vuelve a pedirse', async () => {
    await opening(5_000_000);
    const rent = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 1_800_000, description: 'Alquiler del local', rule: { freq: 'month', startDate: '2026-06-28' } })).value.id;
    const owed = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Pedro Ejemplo', initial: { amountMinor: 200_000, date: '2026-05-01' } })).value.id;
    const sales = [await add('2026-06-20', 30_000, 'Venta uno'), await add('2026-06-20', 12_000, 'Venta dos')];
    const v = await start({
      source: csv(5_000_000, [
        ['2026-06-21', 42_000, 'DEPOSITO'],
        ['2026-06-25', 80_000, 'TRANSFERENCIA PEDRO EJEMPLO'],
        ['2026-06-26', -300_000, 'RETIRO CAJERO CENTRO'],
        ['2026-06-29', -1_800_000, 'PAGO ALQUILER LOCAL'],
        ['2026-06-30', -17_500, 'COMISION MANEJO DE CUENTA'],
      ]),
    });
    const id = v.statement.id;
    await R().unmatch(id, v.lines.filter((l) => l.state === 'matched').map((l) => l.id));
    const before = await R().get(id);
    const items = before.lines.filter((l) => l.state === 'pending').map((l) => (l.description.startsWith('RETIRO') ? { lineId: l.id, as: 'transfer' as const, otherAccountId: cash } : { lineId: l.id }));
    const { done } = (await R().record(id, items)).value;
    expect(done.map((d) => d.as).sort()).toEqual(['debt', 'match', 'movement', 'schedule', 'transfer']);
    const audits = await countRows(h.driver, 'audit_log');

    const back = await R().takeBack(id, done);
    expect(await countRows(h.driver, 'audit_log')).toBe(audits + 1);
    const { statement: _, ...summary } = back.value;
    expect(summary).toEqual({ closingMinor: before.closingMinor, reconciledMinor: before.reconciledMinor, differenceMinor: before.differenceMinor, parts: before.parts, hints: before.hints, lineCount: 5, pendingLines: 5, ready: false });
    expect(brief(await R().get(id))).toEqual(brief(before));
    expect(await balanceOf(h.driver, bank)).toBe(5_000_000 + 42_000);
    expect(await balanceOf(h.driver, cash)).toBe(0);
    expect((await h.cuadra.debts.get(owed)).balanceMinor).toBe(200_000);
    expect(await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' })).toMatchObject([{ scheduleId: rent, dueDate: '2026-06-28' }]);
    // Lo que ya estaba anotado se suelta, no se anula.
    for (const s of sales) expect(await T().get(s)).toMatchObject({ status: 'active', statement: null });
    // Dos veces no hace nada más.
    expect((await R().takeBack(id, done)).value.pendingLines).toBe(5);
  });

  it('lo anotado con el día cerrado se reconoce después: ni soltando ni volviendo a traer se anota dos veces', async () => {
    await opening(1_000_000, '2026-05-01');
    await close('2026-06-15');
    const source = csv(1_000_000, [['2026-05-29', -2_000, 'COMISION', '00046110']]);
    const v = await start({ source, throughDate: '2026-05-31' });
    const [done] = (await R().record(v.statement.id, [{ lineId: v.lines[0]!.id, date: '2026-06-16' }])).value.done;
    const [made] = done!.transactionIds;
    await R().unmatch(v.statement.id, [v.lines[0]!.id]);
    const loose = await R().get(v.statement.id);
    // Se ofrece, no se marca sola: va fechado después que la línea.
    expect(loose.lines[0]!.proposal).toMatchObject({ as: 'match', transactionIds: [made], sure: false });
    await R().discard(v.statement.id);
    const again = await start({ source, throughDate: '2026-05-31' });
    expect(again.lines[0]).toMatchObject({ state: 'pending', proposal: { as: 'match', transactionIds: [made] } });
    await R().record(again.statement.id, [{ lineId: again.lines[0]!.id }]);
    expect(await countRows(h.driver, 'transactions')).toBe(2);
    expect(line(await R().get(again.statement.id), 'COMISION')).toMatchObject({ state: 'matched', movements: [{ id: made }] });
  });

  it('deshacer en bloque aguanta lo que cambió después: anula lo creado y respeta lo que se emparejó a mano', async () => {
    await opening(1_000_000);
    const v = await start({ source: csv(1_000_000, [['2026-06-10', -1_000, 'CARGO UNO'], ['2026-06-11', -2_000, 'CARGO DOS'], ['2026-06-12', -3_000, 'CARGO TRES']]) });
    const id = v.statement.id;
    const [one, two] = v.lines.map((l) => l.id);
    const { done } = (await R().record(id, v.lines.map((l) => ({ lineId: l.id })))).value;
    const other = await add('2026-06-11', -2_000, 'Otro');
    await R().unmatch(id, [one!, two!]);
    await R().match(id, [{ lineIds: [two!], transactionIds: [other] }]);
    await R().takeBack(id, done);
    for (const d of done) expect((await T().get(d.transactionIds[0]!)).status).toBe('voided');
    expect((await T().get(other)).status).toBe('active');
    expect((await R().get(id)).lines.map((l) => [l.state, l.movements.map((m) => m.id)])).toEqual([['pending', []], ['matched', [other]], ['pending', []]]);
  });

  it('deshacer una transferencia que el otro banco ya confirmó la suelta de aquí y no la anula', async () => {
    const savings = await seedAccount(h, ws, { name: 'Ahorro', type: 'bank' });
    await opening(1_000_000);
    await opening(0, '2026-06-01', savings);
    const from = await start({ source: csv(1_000_000, [['2026-06-10', -40_000, 'TRANSFERENCIA PROPIA'], ['2026-06-11', -2_000, 'COMISION']]) });
    const [moved, fee] = from.lines.map((l) => l.id) as [Id, Id];
    const { done } = (await R().record(from.statement.id, [{ lineId: moved, as: 'transfer', otherAccountId: savings }, { lineId: fee }])).value;
    const into = await start({ accountId: savings, source: csv(0, [['2026-06-10', 40_000, 'DEPOSITO']]) });
    expect(into.lines[0]!.state).toBe('matched');

    await R().takeBack(from.statement.id, done);
    expect((await R().get(into.statement.id)).lines[0]!).toMatchObject({ state: 'matched' });
    expect(await balanceOf(h.driver, savings)).toBe(40_000);
    const after = await R().get(from.statement.id);
    const own = done.find((d) => d.lineId === moved)!.transactionIds;
    expect(after.lines.find((l) => l.id === moved)).toMatchObject({ state: 'pending', proposal: { as: 'match', transactionIds: own } });
    expect((await T().get(done.find((d) => d.lineId === fee)!.transactionIds[0]!)).status).toBe('voided');
  });

  it('aceptar una pareja que ya no vale lo dice y no anota otra cosa', async () => {
    await opening(1_000_000);
    const fee = await add('2026-06-10', -2_000, 'Cargo');
    const v = await start({ source: csv(1_000_000, [['2026-06-10', -2_000, 'CARGO XYZ']]) });
    const id = v.statement.id;
    const lineId = v.lines[0]!.id;
    await R().unmatch(id, [lineId]);
    await T().void(fee);
    const r = await R().record(id, [{ lineId, as: 'match', transactionIds: [fee] }]);
    expect(r.value.done).toEqual([]);
    expect(r.value.failed).toMatchObject([{ lineId, code: 'statement_unbalanced', details: { reason: 'changed' } }]);
    expect(await countRows(h.driver, 'transactions')).toBe(2);
  });

  it('deshacer no toca lo que no salió de esas líneas', async () => {
    await opening(1_000_000);
    const other = await add('2026-06-05', -5_000, 'Otra cosa');
    const v = await start({ source: csv(1_000_000, [['2026-06-10', -2_000, 'BUENA']]) });
    const { done } = (await R().record(v.statement.id, [{ lineId: v.lines[0]!.id }])).value;
    expect(await codeOf(R().takeBack(v.statement.id, [{ ...done[0]!, transactionIds: [other] }]))).toBe('not_found');
    expect((await T().get(other)).status).toBe('active');
  });

  it('un pago con interés baja la deuda solo por el capital', async () => {
    await opening(1_000_000);
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Cooperativa Norte', initial: { amountMinor: 500_000, date: '2026-05-01' } })).value.id;
    const v = await start({ source: csv(1_000_000, [['2026-06-10', -100_000, 'PAGO COOPERATIVA NORTE']]) });
    const r = await R().record(v.statement.id, [{ lineId: v.lines[0]!.id, principalMinor: 80_000 }]);
    expect(r.value.summary.ready).toBe(true);
    expect((await h.cuadra.debts.get(debt)).balanceMinor).toBe(420_000);
  });

  it('una transferencia fija que entra en esta cuenta empareja su pata', async () => {
    await opening(1_000_000);
    await opening(1_000_000, '2026-06-01', cash);
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'transfer', accountId: cash, toAccountId: bank, amountMinor: 70_000, description: 'Depósito semanal', rule: { freq: 'month', startDate: '2026-06-15' } });
    const v = await start({ source: csv(1_000_000, [['2026-06-16', 70_000, 'DEPOSITO EN EFECTIVO']]) });
    expect(v.lines[0]!.proposal).toMatchObject({ as: 'schedule' });
    const r = await R().record(v.statement.id, [{ lineId: v.lines[0]!.id }]);
    expect((await T().get(r.value.done[0]!.transactionIds[0]!))).toMatchObject({ accountId: bank, direction: 'in', counterpart: { accountId: cash } });
    expect(r.value.summary.ready).toBe(true);
  });
});

/** Junio terminado: el movimiento de luz, la venta y la comisión. */
async function finished() {
  const m = await month();
  const v = await start({ source: m.source });
  const r = await R().record(v.statement.id, [{ lineId: line(v, 'COMISION').id }]);
  const done = await R().finish(v.statement.id);
  return { ...m, id: v.statement.id, fee: r.value.done[0]!.transactionIds[0]!, done };
}

describe('lo conciliado queda fijo', () => {
  // La guarda por movimiento y por lote vive en su propio módulo; debajo está el trigger de la 005. Aquí se comprueba
  // lo que ve quien usa el servicio, venga de donde venga.
  it('monto, fecha, tipo y anular se rechazan hasta reabrir; lo demás se puede corregir', async () => {
    const f = await finished();
    const code = (patch: Parameters<ReturnType<typeof T>['update']>[1]) => codeOf(T().update(f.sale, patch));
    expect(await code({ amountMinor: 1 })).toBe('movement_reconciled');
    expect(await code({ date: '2026-06-06' })).toBe('movement_reconciled');
    expect(await code({ kind: 'expense' })).toBe('movement_reconciled');
    expect(await codeOf(T().void(f.sale))).toBe('movement_reconciled');
    expect(await codeOf(T().setOpening(bank, { amountMinor: 5, direction: 'in', date: '2026-06-01' }))).toBe('movement_reconciled');
    const ok = await T().update(f.sale, { description: 'Venta de mayo', notes: 'pagó por transferencia', values: pick('Luz') });
    expect(ok.value).toMatchObject({ description: 'Venta de mayo', values: pick('Luz') });
    // Fusionar una categoría toca lo conciliado y no cambia lo que dice el banco.
    await h.cuadra.fields.mergeOptions(category.options['Luz']!, category.options['Comisiones']!);
    expect((await T().get(f.sale)).values).toEqual(pick('Comisiones'));
    expect(await R().get(f.id)).toMatchObject({ differenceMinor: 0 });
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);

    await R().reopen(f.id);
    await T().void(f.sale, 'Se anotó dos veces');
    const v = await R().get(f.id);
    // Su marca deja de contar y la línea vuelve a pedir pareja.
    expect(v).toMatchObject({ differenceMinor: 250_000, pendingLines: 1, ready: false });
    expect(line(v, 'JUANA')).toMatchObject({ state: 'pending', movements: [{ id: f.sale, voided: true }] });
    await T().restore(f.sale);
    expect(await R().get(f.id)).toMatchObject({ differenceMinor: 0, ready: true });
    // Cambiar el monto en una abierta se ve en su línea.
    await T().update(f.sale, { amountMinor: 200_000 });
    expect(line(await R().get(f.id), 'JUANA').state).toBe('differs');
    expect(await codeOf(R().finish(f.id))).toBe('statement_unbalanced');

    // Corregir la pareja es de una vez: si la nueva no vale se queda la de antes; si vale, la sustituye entera.
    const juana = line(await R().get(f.id), 'JUANA');
    const gone = await add('2026-06-07', 50_000, 'Propina');
    await T().void(gone);
    expect(await codeOf(R().match(f.id, [{ lineIds: [juana.id], transactionIds: [f.sale, gone] }]))).toBe('already_voided');
    expect(line(await R().get(f.id), 'JUANA')).toEqual(juana);
    const whole = await add('2026-06-05', 250_000, 'Venta entera');
    await R().match(f.id, [{ lineIds: [juana.id], transactionIds: [whole] }]);
    const fixed = await R().get(f.id);
    expect(line(fixed, 'JUANA')).toMatchObject({ state: 'matched', movements: [{ id: whole }] });
    expect(fixed.missing.map((m) => m.id)).toContain(f.sale);
  });

  it('en una transferencia basta con que un lado esté conciliado', async () => {
    await opening(1_000_000);
    const t = (await T().createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50_000, date: '2026-06-20', description: 'Retiro' })).value;
    const v = await start({ source: csv(1_000_000, [['2026-06-20', -50_000, 'RETIRO CAJERO']]) });
    await R().finish(v.statement.id);
    for (const id of [t.out.id, t.in.id]) {
      expect(await codeOf(T().void(id))).toBe('movement_reconciled');
      expect(await codeOf(T().update(id, { amountMinor: 60_000 }))).toBe('movement_reconciled');
    }
    // Nada a medias: los dos lados siguen como estaban.
    expect(await balanceOf(h.driver, bank)).toBe(950_000);
    expect(await balanceOf(h.driver, cash)).toBe(50_000);
    expect((await T().update(t.in.id, { description: 'Retiro para cambio' })).value.description).toBe('Retiro para cambio');
  });

  it('un lote con algo conciliado no se anula a medias', async () => {
    await opening(1_000_000);
    const { batchId } = (await T().createMany({
      workspaceId: ws,
      batch: { source: 'capture', accountId: bank, label: 'Hoja' },
      drafts: [
        { accountId: bank, kind: 'expense', amountMinor: 1_000, date: '2026-06-10', description: 'Compra uno' },
        { accountId: bank, kind: 'expense', amountMinor: 2_000, date: '2026-06-11', description: 'Compra dos' },
      ],
      audit: { action: 'batch_create', message: 'audit.batch.create' },
    })).value;
    const v = await start({ source: csv(1_000_000, [['2026-06-10', -1_000, 'COMPRA UNO']]) });
    await R().finish(v.statement.id);
    expect(await codeOf(h.cuadra.batches.void(batchId, 'x'))).toBe('movement_reconciled');
    expect(await balanceOf(h.driver, bank)).toBe(997_000);
    await R().reopen(v.statement.id);
    await h.cuadra.batches.void(batchId, 'x');
    expect(await balanceOf(h.driver, bank)).toBe(1_000_000);
  });

  it('un periodo cerrado se concilia igual: conciliar no cambia el libro', async () => {
    const m = await month();
    await add('2026-06-30', -17_500, 'Comisión del banco');
    await close('2026-06-30');
    const v = await start({ source: m.source });
    expect(v.ready).toBe(true);
    expect((await R().finish(v.statement.id)).value.statement.status).toBe('done');
  });
});

describe('terminar, reabrir y descartar', () => {
  it('termina solo con diferencia cero y sin líneas pendientes', async () => {
    const m = await month();
    const v = await start({ source: m.source });
    await expect(R().finish(v.statement.id)).rejects.toMatchObject({ code: 'statement_unbalanced', details: { differenceMinor: -17_500, pendingLines: 1 } });
    // Cuadrar el total quitando la línea de en medio no vale: la línea sigue sin resolver.
    await R().update(v.statement.id, { closingMinor: 1_162_650 });
    await expect(R().finish(v.statement.id)).rejects.toMatchObject({ details: { differenceMinor: 0, pendingLines: 1 } });
  });

  it('terminada: queda en el historial de la cuenta, «conciliada hasta» y cerrada a cambios', async () => {
    const f = await finished();
    expect(f.done.value).toMatchObject({ statement: { status: 'done', closingMinor: 1_145_150, throughDate: '2026-06-30' }, retiredFieldId: null });
    expect(f.done.value.statement.doneAt).not.toBeNull();
    expect(await R().current(bank)).toBeNull();
    expect(await R().history(bank)).toMatchObject([{ statement: { id: f.id, status: 'done' }, lineCount: 3, movementCount: 4 }]);
    expect((await R().status(ws)).find((a) => a.accountId === bank)).toEqual({ accountId: bank, throughDate: '2026-06-30', closingMinor: 1_145_150, statementId: f.id, openStatementId: null });
    expect((await R().status(ws)).find((a) => a.accountId === cash)).toMatchObject({ throughDate: null, statementId: null });
    const view = await R().get(f.id);
    expect(view).toMatchObject({ differenceMinor: 0, pendingLines: 0, missing: [], parts: [] });
    for (const go of [
      () => R().mark(f.id, [f.sale]), () => R().unmark(f.id, [f.sale]), () => R().unmatch(f.id, [view.lines[0]!.id]), () => R().ignore(f.id, [view.lines[0]!.id], 'x'),
      () => R().record(f.id, []), () => R().update(f.id, { closingMinor: 1 }), () => R().finish(f.id), () => R().discard(f.id), () => R().markBefore(f.id),
    ]) expect(await codeOf(go())).toBe('statement_done');
  });

  it('el siguiente mes sigue desde el saldo del anterior, y un archivo solapado no repite líneas', async () => {
    const f = await finished();
    h.clock.setToday('2026-07-31');
    const water = await add('2026-07-10', -30_000, 'Agua');
    // El banco descarga desde el 11 de junio: dos líneas ya están.
    const overlap = csv(1_250_000, [['2026-06-11', -87_350, 'PAGO ELECTRICIDAD'], ['2026-06-30', -17_500, 'COMISION MANEJO DE CUENTA', '00046110'], ['2026-07-10', -30_000, 'PAGO AGUA']]);
    const p = await R().preview({ accountId: bank, source: overlap });
    expect(p).toMatchObject({ alreadyReconciled: 2, openingMinor: 1_145_150, closingMinor: 1_115_150, fromDate: '2026-07-10' });
    const v = await start({ source: overlap });
    expect(v.lines.map((l) => l.movements.map((t) => t.id))).toEqual([[water]]);
    expect(v).toMatchObject({ differenceMinor: 0, ready: true });
    await R().discard(v.statement.id);
    // El mismo archivo entero otra vez.
    await expect(start({ source: f.source })).rejects.toMatchObject({ code: 'statement_file_invalid', details: { reason: 'already_imported', statementId: f.id } });
    // A mano, el inicio sale solo.
    expect((await R().preview({ accountId: bank, closingMinor: 1_115_150, throughDate: '2026-07-31' })).openingMinor).toBe(1_145_150);
    // Y no se puede conciliar hacia atrás.
    expect(await codeOf(start({ closingMinor: 1, throughDate: '2026-06-15' }))).toBe('invalid_date');
  });

  it('se reabre la última y nada más', async () => {
    const f = await finished();
    h.clock.setToday('2026-07-31');
    await add('2026-07-10', -30_000, 'Agua');
    const july = await start({ source: csv(1_145_150, [['2026-07-10', -30_000, 'PAGO AGUA']]) });
    await expect(R().reopen(f.id)).rejects.toMatchObject({ code: 'statement_open', details: { statementId: july.statement.id } });
    await R().finish(july.statement.id);
    await expect(R().reopen(f.id)).rejects.toMatchObject({ code: 'statement_done', details: { reason: 'not_latest', latestStatementId: july.statement.id } });
    const back = await R().reopen(july.statement.id);
    expect(back.value).toMatchObject({ differenceMinor: 0, ready: true, statement: { status: 'open', doneAt: null } });
    expect(back.value.lines[0]!.state).toBe('matched');
    expect((await R().finish(july.statement.id)).value.statement.status).toBe('done');
    expect((await h.cuadra.audit.forEntity('statement', july.statement.id)).map((a) => a.message)).toEqual(['audit.statement.done', 'audit.statement.reopen', 'audit.statement.done', 'audit.statement.start']);
  });

  it('descartar suelta las marcas y deja en el libro lo que se anotó', async () => {
    const m = await month();
    const v = await start({ source: m.source });
    await R().record(v.statement.id, [{ lineId: line(v, 'COMISION').id }]);
    const balance = await balanceOf(h.driver, bank);
    expect((await R().discard(v.statement.id)).value.status).toBe('discarded');
    expect(await balanceOf(h.driver, bank)).toBe(balance);
    expect(await countRows(h.driver, 'statement_items')).toBe(0);
    expect(await R().history(bank)).toEqual([]);
    expect(await codeOf(R().reopen(v.statement.id))).toBe('statement_done');
    // Volver a traerlo encuentra lo anotado: no hace falta anotarlo otra vez.
    const again = await start({ source: m.source });
    expect(again).toMatchObject({ differenceMinor: 0, ready: true });
  });

  it('corregir lo que dice el banco', async () => {
    await opening(100_000);
    const v = await start({ closingMinor: 1, throughDate: '2026-06-29' });
    const s = await R().update(v.statement.id, { closingMinor: 100_000, throughDate: '2026-06-30', openingMinor: null });
    expect(s.value).toMatchObject({ closingMinor: 100_000, statement: { throughDate: '2026-06-30' } });
    expect(await codeOf(R().update(v.statement.id, { closingMinor: 0.5 }))).toBe('invalid_amount');
    expect(await codeOf(R().update(v.statement.id, { throughDate: '2027-01-01' }))).toBe('invalid_date');
    expect((await R().markBefore(v.statement.id)).value.ready).toBe(true);
  });

  it('acortar la fecha suelta lo marcado que queda después', async () => {
    const first = await opening(100_000);
    const sale = await add('2026-06-28', 5_000, 'Venta');
    const v = await start({ closingMinor: 105_000, throughDate: '2026-06-30' });
    await R().mark(v.statement.id, [first, sale]);
    const s = await R().update(v.statement.id, { throughDate: '2026-06-15' });
    expect(s.value).toMatchObject({ reconciledMinor: 100_000, differenceMinor: 5_000, ready: false });
    expect((await R().get(v.statement.id)).marked.map((t) => t.id)).toEqual([first]);
  });
});

describe('la casilla «Conciliado» de antes', () => {
  it('se retira con la primera terminada: marcas intactas, vistas traducidas y se puede volver a activar', async () => {
    const tick = await seedField(h, ws, { key: 'conciliado', label: 'Conciliado', type: 'bool', role: 'reconciled' });
    const save = (name: string, recipe: ViewRecipe) => h.cuadra.views.save({ workspaceId: ws, name, recipe }).then((m) => m.value.id);
    const old = await save('Sin conciliar', { v: 1, kind: 'filter', filter: { accountIds: [bank], fields: [{ fieldId: tick.id, op: 'is', value: false }] }, columns: ['date', tick.id, 'amount'] });
    const mixed = await save('Luz conciliada', { v: 1, kind: 'filter', filter: { fields: [{ fieldId: category.id, op: 'any_of', optionIds: [category.options['Luz']!] }, { fieldId: tick.id, op: 'is', value: true }] } });
    const other = await save('Otra', { v: 1, kind: 'filter', filter: { kinds: ['expense'] } });
    await opening(1_000);
    const ticked = await add('2026-06-02', 500, 'Venta', { [tick.id]: { type: 'bool', value: true } });
    const v = await start({ closingMinor: 1_500, throughDate: '2026-06-30' });
    await R().markBefore(v.statement.id);
    // Mientras está abierta, nada cambia.
    expect((await h.cuadra.fields.list(ws)).some((f) => f.id === tick.id)).toBe(true);
    const done = await R().finish(v.statement.id);
    expect(done.value.retiredFieldId).toBe(tick.id);
    expect((await h.cuadra.fields.list(ws)).some((f) => f.id === tick.id)).toBe(false);
    expect((await T().get(ticked)).values[tick.id]).toEqual({ type: 'bool', value: true });
    const views = new Map((await h.cuadra.views.list(ws, 'filter')).map((x) => [x.id, x.recipe]));
    expect(views.get(old)).toEqual({ v: 1, kind: 'filter', filter: { accountIds: [bank], reconciled: false }, columns: ['date', 'amount'] });
    expect(views.get(mixed)!.filter).toEqual({ fields: [{ fieldId: category.id, op: 'any_of', optionIds: [category.options['Luz']!] }], reconciled: true });
    expect(views.get(other)!.filter).toEqual({ kinds: ['expense'] });
    // Todo va en la acción de terminar, con lo que había.
    const [entry] = await h.cuadra.audit.forEntity('statement', v.statement.id);
    expect(entry!.changes.map((c) => c.path).sort()).toEqual(['*', 'deactivated_at', 'recipe', 'recipe']);
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
    // Quien la quiera de vuelta la tiene, y la siguiente conciliación no se la quita.
    await h.cuadra.fields.reactivate(tick.id);
    const next = await start({ accountId: cash, closingMinor: 0, throughDate: '2026-06-30' });
    expect((await R().finish(next.statement.id)).value.retiredFieldId).toBeNull();
    expect((await h.cuadra.fields.list(ws)).some((f) => f.id === tick.id)).toBe(true);
  });
});

describe('respaldos', () => {
  it('restaurar e importar el espacio conservan parejas, grupos, motivos y lo que queda fijo', async () => {
    await opening(100_000);
    const rent = await add('2026-06-10', -30_000, 'Alquiler');
    const v = await start({ source: csv(100_000, [['2026-06-10', -20_000, 'TRANSF 1 DE 2 LOCAL'], ['2026-06-10', -10_000, 'TRANSF 2 DE 2 LOCAL'], ['2026-06-20', -500, 'RARO']]) });
    await R().match(v.statement.id, [{ lineIds: v.lines.slice(0, 2).map((l) => l.id), transactionIds: [rent] }]);
    await R().ignore(v.statement.id, [v.lines[2]!.id], 'El banco la quitó');
    await R().update(v.statement.id, { closingMinor: 70_000 });
    const before = await R().get(v.statement.id);
    await R().finish(v.statement.id);
    const { blob } = await h.cuadra.backup.export({ scope: 'all' });
    await h.cuadra.backup.restoreAll(blob, { confirm: true });
    const shape = (x: StatementView) => [x.differenceMinor, x.lines.map((l) => [l.state, l.groupLineIds.length, l.movements.map((t) => t.description), l.ignoredReason])];
    expect(shape(await R().get(v.statement.id))).toEqual(shape(before));
    expect(await codeOf(T().void(rent))).toBe('movement_reconciled');

    const copy = (await h.cuadra.backup.importWorkspace(blob, ws)).value.id;
    const account = (await h.cuadra.accounts.list(copy)).find((a) => a.name === 'Banco')!.id;
    const [own] = await R().history(account);
    expect(own!.statement.id).not.toBe(v.statement.id);
    const view = await R().get(own!.statement.id);
    expect(shape(view)).toEqual(shape(before));
    expect(await codeOf(T().void(view.lines[0]!.movements[0]!.id))).toBe('movement_reconciled');
    expect((await R().reopen(own!.statement.id)).value.ready).toBe(true);
  });
});

describe('propiedades', () => {
  it('nunca se marca dos veces, la diferencia es banco menos conciliado y deshacer deja todo igual', async () => {
    for (const seed of [3, 17, 90]) {
      const rng = createRng(seed);
      const account = await seedAccount(h, ws, { name: `Banco ${seed}`, type: 'bank' });
      await opening(1_000_000, '2026-05-01', account);
      const movements: Id[] = [];
      const lines: Line[] = [];
      const day = (n: number) => `2026-06-${String(n).padStart(2, '0')}`;
      for (let i = 0; i < 25; i++) {
        const amount = (rng.chance(0.5) ? 1 : -1) * rng.int(1, 12) * 500;
        const d = rng.int(1, 25);
        if (rng.chance(0.75)) movements.push(await add(day(d), amount, rng.pick(['Venta', 'Compra', 'Agua', 'Pago a Juana']), {}, account));
        if (rng.chance(0.75)) lines.push([day(d + rng.int(0, 4)), amount, rng.pick(['DEPOSITO', 'COMPRA', 'PAGO AGUA', 'TRANSF JUANA'])]);
      }
      lines.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const first = (await R().start({ accountId: account, source: csv(1_000_000, lines) })).value;
      const { id } = first.statement;
      const bare = async () => {
        const v = await R().get(id);
        await R().unignore(id, v.lines.filter((l) => l.state === 'ignored').map((l) => l.id));
        await R().unmatch(id, v.lines.filter((l) => l.state !== 'ignored').map((l) => l.id));
        await R().unmark(id, v.marked.map((t) => t.id));
        return R().get(id);
      };
      const clean = await bare();
      expect(clean.reconciledMinor).toBe(0);
      expect(clean.lines.every((l) => l.state === 'pending')).toBe(true);
      const check = async () => {
        const v = await R().get(id);
        const paired = [...new Map(v.lines.flatMap((l) => (l.groupLineIds.length > 0 ? [[[l.id, ...l.groupLineIds].sort()[0]!, l] as const] : [[l.id, l] as const]))).values()].flatMap((l) => l.movements);
        const all = [...paired, ...v.marked];
        expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
        const counted = all.filter((t) => !t.voided).reduce((n, t) => n + t.amountMinor, 0);
        expect(v.reconciledMinor).toBe(counted);
        expect(v.differenceMinor).toBe(v.closingMinor - counted);
        expect(v.parts.reduce((n, p) => n + p.amountMinor, 0)).toBe(v.differenceMinor);
        expect(v.ready).toBe(v.differenceMinor === 0 && v.lines.every((l) => l.state === 'matched' || l.state === 'ignored'));
        return v;
      };
      const EXPECTED = ['statement_unbalanced', 'already_voided', 'not_voided'];
      for (let i = 0; i < 60; i++) {
        const v = await check();
        const l = rng.pick(v.lines);
        const some = () => [rng.pick(movements)];
        try {
          const op = rng.int(0, 7);
          if (op === 0) await R().match(id, [{ lineIds: [l.id], transactionIds: some() }]);
          else if (op === 1) await R().unmatch(id, [l.id]);
          else if (op === 2) await R().mark(id, some());
          else if (op === 3) await R().unmark(id, some());
          else if (op === 4) await R().ignore(id, [l.id], 'azar');
          else if (op === 5) await R().unignore(id, [l.id]);
          else if (op === 6) await (rng.chance(0.5) ? T().void(rng.pick(movements)) : T().restore(rng.pick(movements)));
          else for (const p of v.lines.filter((x) => x.proposal?.as === 'match').slice(0, 2)) await R().record(id, [{ lineId: p.id }]);
        } catch (e) {
          if (!EXPECTED.some((c) => isDomainError(e) && e.code === c)) throw e;
        }
      }
      await check();
      for (const t of movements) if ((await T().get(t)).status === 'voided') await T().restore(t);
      expect(await bare()).toEqual(clean);
    }
  });
});

describe('una cuenta archivada con la conciliación a medias', () => {
  it('se queda en pausa: se lee, no se cambia, y al recuperar la cuenta sigue donde estaba', async () => {
    const { sale } = await month().then((m) => ({ sale: m.sale }));
    const v = await start({ closingMinor: 1_250_000, throughDate: '2026-06-30' });
    const id = v.statement.id;
    await R().mark(id, [sale]);
    const before = await R().get(id);
    await h.cuadra.accounts.archive(bank);

    expect(await R().get(id)).toEqual(before);
    const refused = [
      R().mark(id, [sale]), R().unmark(id, [sale]), R().markBefore(id), R().match(id, []), R().unmatch(id, []), R().ignore(id, [], 'x'), R().unignore(id, []),
      R().record(id, []), R().update(id, { closingMinor: 1 }), R().finish(id), R().discard(id),
    ];
    for (const r of await Promise.allSettled(refused)) expect(r).toMatchObject({ status: 'rejected', reason: { code: 'account_archived' } });

    await h.cuadra.accounts.unarchive(bank);
    expect(await R().get(id)).toEqual(before);
    expect((await R().unmark(id, [sale])).value.differenceMinor).not.toBe(before.differenceMinor);
  });
});

describe('lo que se cruza', () => {
  it('avisa al llegar a cero sin nada pendiente, y no otra vez al seguir en cero', async () => {
    const facts: unknown[] = [];
    h.cuadra.subscribe((e) => facts.push(...e.facts));
    await opening(1_000_000);
    const a = await add('2026-06-05', 5_000, 'Uno');
    const b = await add('2026-06-06', -5_000, 'Dos');
    const v = await start({ closingMinor: 1_000_000, throughDate: '2026-06-30' });
    const id = v.statement.id;
    await R().mark(id, [a]);
    expect(facts).toEqual([]);
    await R().markBefore(id, '2026-06-30');
    expect(facts).toEqual([{ fact: 'statement_balanced', statementId: id, accountId: bank }]);
    await R().unmark(id, [a, b]);
    expect(facts).toHaveLength(1);
  });

  it('una línea del banco sin resolver no es haber cuadrado', async () => {
    const facts: unknown[] = [];
    h.cuadra.subscribe((e) => facts.push(...e.facts));
    await opening(1_000_000);
    const v = await start({ source: csv(1_000_000, [['2026-06-03', 5_000, 'ALGO RARO'], ['2026-06-04', -5_000, 'SU DEVOLUCION'], ['2026-06-05', -700, 'COMISION']]) });
    expect(v.differenceMinor).toBe(-700);
    const [one, two, three] = v.lines.map((l) => l.id);
    expect((await R().record(v.statement.id, [{ lineId: three!, as: 'movement' }])).value.summary).toMatchObject({ differenceMinor: 0, pendingLines: 2 });
    expect(facts).toEqual([]);
    await R().record(v.statement.id, [{ lineId: one!, as: 'movement' }, { lineId: two!, as: 'movement' }]);
    expect(facts).toEqual([{ fact: 'statement_balanced', statementId: v.statement.id, accountId: bank }]);
  });
});
