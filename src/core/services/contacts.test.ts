import { beforeEach, describe, expect, it } from 'vitest';
import { t as translate } from '../../i18n';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { afterCharge, statementText } from '../contacts';
import { isDomainError } from '../errors';
import type { FieldValues, Id } from '../types';
import { prng } from './ledger.fixture';
import { seedAccount, seedField, seedWorkspace } from './movements.testkit';

let t: TestCuadra;
let ws: Id;
let caja: Id;
const C = () => t.cuadra.contacts;

const failure = async (p: Promise<unknown>): Promise<{ code: string; [k: string]: unknown } | null> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return { code: e.code, ...e.details };
    throw e;
  }
  return null;
};
const reasonOf = async (p: Promise<unknown>) => (await failure(p))?.['reason'];
const add = async (name: string, more: Parameters<ReturnType<typeof C>['update']>[1] = {}) => (await C().create({ workspaceId: ws, name, ...more })).value;
const fiar = (contactId: Id, amountMinor: number, date = '2026-06-10', side: 'owed' | 'owe' = 'owed') => t.cuadra.debts.chargeContact({ workspaceId: ws, side, contactId, amountMinor, date });
const invoice = async (contactId: Id, unitPriceMinor: number, more: { issueDate?: string; dueDate?: string | null } = {}) => {
  const { id } = (await t.cuadra.invoices.create({ workspaceId: ws, contactId, lines: [{ description: 'Trabajo', unitPriceMinor }], ...more })).value;
  return (await t.cuadra.invoices.issue(id)).value;
};

beforeEach(async () => {
  t = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
});

describe('alta y ficha', () => {
  it('con el nombre basta: el campo nace con el primero, en la misma acción', async () => {
    const ana = await add(' Ana ');
    const luis = await add('Luis', { kind: 'supplier', phone: ' 809 ' });
    expect(ana).toMatchObject({ name: 'Ana', kind: 'other', taxId: null, active: true, phone: '', creditDays: null });
    expect(luis).toMatchObject({ kind: 'supplier', phone: '809' });
    const [field, ...rest] = await t.cuadra.fields.list(ws);
    expect(rest).toEqual([]);
    expect(field).toMatchObject({ key: 'contacto', label: 'Persona', role: 'contact', type: 'list' });
    expect(field!.options.map((o) => o.id)).toEqual([ana.id, luis.id]);
    expect((await t.cuadra.audit.list(ws, { limit: 50 })).items.map((a) => a.message)).toEqual(['audit.contact.create', 'audit.contact.create']);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('usa el campo que ya hay, y si estaba apagado lo enciende', async () => {
    const field = await seedField(t, ws, { key: 'cliente', type: 'list', role: 'contact', options: ['Rosa'] });
    await t.cuadra.fields.deactivate(field.id);
    const ana = await add('Ana');
    expect((await t.cuadra.fields.list(ws)).map((f) => [f.id, f.options.length])).toEqual([[field.id, 2]]);
    // Rosa nunca tuvo ficha y sale igual.
    expect((await C().list(ws)).items.map((c) => c.name).sort()).toEqual(['Ana', 'Rosa']);
    expect(await C().get(field.options['Rosa']!)).toMatchObject({ name: 'Rosa', kind: 'other', movementCount: 0 });
    expect(await failure(C().create({ workspaceId: ws, name: 'ANA' }))).toMatchObject({ code: 'contact_exists', reason: 'name', contactId: ana.id });
    expect((await failure(C().create({ workspaceId: ws, name: ' ' })))?.code).toBe('name_required');
  });

  it('el documento se reconoce, se revisa y es de uno solo', async () => {
    const a = await add('Ana', { taxId: '1-01-01063-2' });
    expect(a.taxId).toEqual({ kind: 'rnc', value: '101010632' });
    expect(await failure(C().create({ workspaceId: ws, name: 'Otra', taxId: '101010632' }))).toMatchObject({ code: 'contact_exists', reason: 'same_tax_id', contactId: a.id });
    expect(await reasonOf(add('B', { taxId: '10101063' }))).toBe('length');
    expect(await reasonOf(add('B', { taxId: { kind: 'cedula', value: '4021234567A' } }))).toBe('characters');
    expect(await reasonOf(add('B', { taxId: '101010633' }))).toBe('digit');
    // Los hay reales que no cuadran: si insiste, se guarda, y después no se vuelve a discutir.
    const b = (await C().create({ workspaceId: ws, name: 'B', taxId: '101010633' }, { acceptTaxId: true })).value;
    expect((await C().update(b.id, { taxId: b.taxId, phone: '1' })).value).toMatchObject({ phone: '1', taxId: { value: '101010633' } });
    expect((await add('Eva', { taxId: 'xa 123456' })).taxId).toEqual({ kind: 'passport', value: 'XA 123456' });
    expect((await C().update(a.id, { taxId: '' })).value.taxId).toBeNull();
  });

  it('editar guarda solo lo que cambia, y el nombre nuevo pasa a su libreta', async () => {
    const ana = await add('Ana', { creditDays: 15 });
    await fiar(ana.id, 500);
    const m = await C().update(ana.id, { name: 'Ana Pérez', creditDays: 30, creditLimitMinor: 100_000, notes: '' });
    expect(m.value).toMatchObject({ name: 'Ana Pérez', creditDays: 30, creditLimitMinor: 100_000 });
    const [entry] = await t.cuadra.audit.forEntity('option', ana.id);
    expect(entry).toMatchObject({ message: 'audit.contact.edit', params: { name: 'Ana Pérez', oldName: 'Ana' } });
    expect(entry!.changes.map((c) => [c.path, c.old, c.new])).toEqual([['label', 'Ana', 'Ana Pérez'], ['name', 'Ana', 'Ana Pérez'], ['contact:credit_days', 15, 30], ['contact:credit_limit_minor', null, 100_000]]);
    expect((await t.cuadra.debts.list(ws)).map((d) => d.name)).toEqual(['Ana Pérez']);
    expect((await C().update(ana.id, { name: 'Ana Pérez', creditDays: 30 })).auditActionId).toBeNull();
    expect(await reasonOf(C().update(ana.id, { creditDays: 4_000 }))).toBe('credit_days');
    expect((await failure(C().update(ana.id, { name: '' })))?.code).toBe('name_required');
    expect((await failure(C().update('x', { name: 'y' })))?.code).toBe('not_found');
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });
});

describe('lo suyo', () => {
  it('la lista: lo vencido primero, luego lo que falta y al final sin deuda; suma lo de arriba', async () => {
    const [ana, luis, eva, sol, leo] = [await add('Ana'), await add('Luis'), await add('Eva'), await add('Sol'), await add('Leo')];
    const field = (await t.cuadra.fields.list(ws))[0]!.id;
    const move = (kind: 'income' | 'expense', amountMinor: number, date: string, contact: Id) =>
      t.cuadra.transactions.create({ accountId: caja, kind, amountMinor, date, description: 'x', values: { [field]: { type: 'list', optionId: contact } } });
    await fiar(ana.id, 9_000);
    await invoice(luis.id, 2_000, { issueDate: '2026-05-01', dueDate: '2026-05-31' });
    await fiar(eva.id, 700, '2026-06-01', 'owe');
    await move('income', 5_000, '2026-06-12', sol.id);
    await move('expense', 1_200, '2026-01-02', sol.id);
    await move('income', 99, '2025-12-31', sol.id);
    await move('expense', 40, '2026-07-01', sol.id);
    await t.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Sin nombre de quién', initial: { amountMinor: 300 } });
    const { items, totals, unnamed } = await C().list(ws);
    expect(items.map((c) => c.name)).toEqual(['Luis', 'Ana', 'Eva', 'Sol', 'Leo']);
    expect(items[0]).toMatchObject({ owedMinor: 2_000, owedOverdueMinor: 2_000, nextDueDate: '2026-05-31', lastDate: '2026-05-01' });
    expect(items[2]).toMatchObject({ owedMinor: 0, oweMinor: 700, lastDate: '2026-06-01' });
    expect(items[3]).toMatchObject({ lastDate: '2026-06-12', movementCount: 4, yearInMinor: 5_000, yearOutMinor: 1_200 }); // el gasto del 1 de julio aún no ha pasado
    expect(items[4]).toMatchObject({ id: leo.id, lastDate: null, movementCount: 0 });
    expect(totals).toMatchObject({ owedMinor: 11_300, oweMinor: 700, owedOverdueMinor: 2_000 });
    expect(unnamed).toMatchObject({ owedMinor: 300, oweMinor: 0 });
    expect(await t.cuadra.debts.totals(ws)).toMatchObject({ owedMinor: totals.owedMinor, oweMinor: totals.oweMinor });
    expect((await C().list(ws, { side: 'owe' })).items.map((c) => c.name)).toEqual(['Eva']);
    expect((await C().list(ws, { text: 'lu' })).items.map((c) => c.name)).toEqual(['Luis']);
    await C().update(ana.id, { kind: 'both' });
    await C().update(luis.id, { kind: 'supplier' });
    expect((await C().list(ws, { kind: 'supplier' })).items.map((c) => c.name)).toEqual(['Luis', 'Ana']);
    expect((await C().list(ws, { kind: 'customer' })).items.map((c) => c.name)).toEqual(['Ana']);
  });

  it('la ficha trae deudas, facturas, fijos y los últimos movimientos', async () => {
    const ana = await add('Ana');
    const field = (await t.cuadra.fields.list(ws))[0]!.id;
    const inv = await invoice(ana.id, 1_000);
    await t.cuadra.invoices.collect(inv.id, { accountId: caja, amountMinor: 400 });
    for (let i = 1; i <= 6; i += 1) {
      await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: i, date: '2026-06-01', description: `m${i}`, values: { [field]: { type: 'list', optionId: ana.id } } });
    }
    const fixed = (values: FieldValues) =>
      t.cuadra.schedules.create({ workspaceId: ws, kind: 'income', accountId: caja, amountMinor: 50, description: 'Iguala', rule: { freq: 'month', startDate: '2026-07-01' }, mode: 'confirm', values });
    const own = (await fixed({ [field]: { type: 'list', optionId: ana.id } })).value;
    await fixed({});
    const d = await C().get(ana.id);
    expect(d).toMatchObject({ owedMinor: 600, movementCount: 7, debts: [{ id: inv.debtId, balanceMinor: 600 }], invoices: { count: 1, totals: { pendingMinor: 600 } }, schedules: [{ id: own.id }] });
    expect(d.schedules).toHaveLength(1);
    expect(d.movements.latest).toHaveLength(5);
    expect(d.movements.latest[0]).toMatchObject({ amountMinor: 400 });
    expect((await t.cuadra.queries.listTransactions(ws, { filter: d.movements.filter, limit: 50 })).items).toHaveLength(7);
    expect((await failure(C().get('x')))?.code).toBe('not_found');
  });

  it('retirar a quien se acaba de crear: ni se ofrece ni guarda su RNC, y se puede crear otra vez', async () => {
    const ana = await add('Ana', { taxId: '131-24679-6', phone: '809' });
    await t.cuadra.fields.retireOption(ana.id);
    await t.cuadra.fields.retireOption(ana.id);
    expect(await C().get(ana.id)).toMatchObject({ active: false, taxId: null, phone: '809' });
    const [last, ...before] = (await t.cuadra.audit.list(ws, {})).items;
    expect(last).toMatchObject({ message: 'audit.contact.retire', params: { name: 'Ana' } });
    expect(last!.changes.map((c) => c.path)).toEqual(['active', 'contact:tax_id', 'contact:tax_id_kind']);
    expect(before).toHaveLength(1);
    const again = await add('Ana', { taxId: '131-24679-6' });
    expect(again.id).not.toBe(ana.id);
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('retirar a quien ya se usa no se puede hasta que lo suyo se anule', async () => {
    const ana = await add('Ana');
    const field = (await t.cuadra.fields.list(ws))[0]!.id;
    const uses: Array<() => Promise<() => Promise<unknown>>> = [
      async () => {
        const { id } = (await t.cuadra.transactions.create({ accountId: caja, kind: 'expense', amountMinor: 100, date: '2026-06-10', description: 'x', values: { [field]: { type: 'list', optionId: ana.id } } })).value;
        return () => t.cuadra.transactions.void(id);
      },
      async () => {
        const { debt, entry } = (await fiar(ana.id, 500)).value;
        return async () => {
          await t.cuadra.debts.voidEntry(entry.id);
          await t.cuadra.debts.settle(debt.id, 'paid');
        };
      },
      async () => {
        const { id } = (await t.cuadra.invoices.create({ workspaceId: ws, contactId: ana.id, lines: [{ description: 'Trabajo', unitPriceMinor: 100 }] })).value;
        return () => t.cuadra.invoices.discard(id);
      },
    ];
    for (const use of uses) {
      const undo = await use();
      expect(await failure(t.cuadra.fields.retireOption(ana.id))).toEqual({ code: 'option_in_use', optionId: ana.id, count: 1 });
      await undo();
    }
    await t.cuadra.fields.retireOption(ana.id);
    expect((await C().list(ws)).items).toEqual([]);
  });

  it('desactivar a quien debe avisa, y sigue en la lista hasta que pague', async () => {
    const [ana, luis] = [await add('Ana'), await add('Luis')];
    await fiar(ana.id, 500);
    expect((await t.cuadra.fields.deactivateOption(ana.id)).warnings).toContainEqual({ code: 'contact_has_balance', contactId: ana.id, owedMinor: 500, oweMinor: 0 });
    expect((await t.cuadra.fields.deactivateOption(luis.id)).warnings).toEqual([]);
    expect((await C().list(ws)).items.map((c) => [c.name, c.active])).toEqual([['Ana', false]]);
    expect((await C().list(ws, { includeInactive: true })).items).toHaveLength(2);
  });

  it('los posibles repetidos proponen quedarse con la que más se usa, y juntados cuentan como uno', async () => {
    const [a, b] = [await add('Ferretería Americana'), await add('Ferreteria Amercana')];
    await add('Luis');
    const field = (await t.cuadra.fields.list(ws))[0]!.id;
    await t.cuadra.transactions.create({ accountId: caja, kind: 'expense', amountMinor: 10, date: '2026-06-01', description: 'x', values: { [field]: { type: 'list', optionId: b.id } } });
    await fiar(a.id, 500);
    expect(await C().duplicates(ws)).toMatchObject([{ reason: 'name', keep: { id: b.id }, drop: { id: a.id } }]);
    await t.cuadra.fields.mergeOptions(a.id, b.id);
    expect(await C().duplicates(ws)).toEqual([]);
    expect((await C().list(ws, { text: 'ferre' })).items).toMatchObject([{ id: b.id, owedMinor: 500, movementCount: 1 }]);
    expect(await C().get(a.id)).toMatchObject({ id: b.id, debts: [{ balanceMinor: 500 }] });
    expect(await C().statement(a.id)).toMatchObject({ closingMinor: 500, contact: { id: b.id } });
  });
});

describe('buscar por el nombre de antes', () => {
  it('quien se juntó con otra ficha aparece por su nombre de antes y lo dice', async () => {
    const [a, b] = [await add('Julito del taller'), await add('Julio Peralta')];
    await t.cuadra.fields.mergeOptions(a.id, b.id);
    expect((await C().list(ws, { text: 'julito' })).items).toMatchObject([{ id: b.id, name: 'Julio Peralta', formerName: 'Julito del taller' }]);
    // Si ya se la encuentra por lo que es ahora, no hay nada que aclarar.
    expect((await C().list(ws, { text: 'julio' })).items[0]).not.toHaveProperty('formerName');
    expect((await C().list(ws)).items[0]).not.toHaveProperty('formerName');
    await C().unmerge(a.id);
    expect((await C().list(ws, { text: 'julito' })).items).toMatchObject([{ id: a.id }]);
  });
});

describe('deshacer haberlas juntado', () => {
  const field = async () => (await t.cuadra.fields.list(ws))[0]!.id;
  const paid = async (who: Id, date = '2026-06-01') => (await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 10, date, description: 'x', values: { [await field()]: { type: 'list', optionId: who } } })).value.id;
  const whoOf = async (id: Id) => {
    const v = (await t.cuadra.transactions.get(id)).values[await field()];
    return v?.type === 'list' ? v.optionId : null;
  };

  it('cada una vuelve con lo suyo: movimientos, deudas y ficha', async () => {
    const a = await add('Carmen', { taxId: '131246796', phone: '809-555-0101' });
    const b = await add('Carmen Luisa', { creditDays: 15 });
    const [one, two] = [await paid(a.id), await paid(b.id)];
    await fiar(a.id, 500);
    await fiar(b.id, 80);
    await t.cuadra.fields.mergeOptions(a.id, b.id);
    expect(await C().get(b.id)).toMatchObject({ owedMinor: 580, phone: '809-555-0101', taxId: { value: '131246796' } });
    const back = await C().unmerge(a.id);
    expect(back.value).toMatchObject({ id: a.id, name: 'Carmen', active: true, taxId: { kind: 'rnc', value: '131246796' }, phone: '809-555-0101' });
    expect(await C().get(a.id)).toMatchObject({ id: a.id, owedMinor: 500, movementCount: 1 });
    expect(await C().get(b.id)).toMatchObject({ id: b.id, owedMinor: 80, taxId: null, phone: '', creditDays: 15, movementCount: 1 });
    expect([await whoOf(one), await whoOf(two)]).toEqual([a.id, b.id]);
    expect((await t.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('lo que se cambió después se queda, y no vuelve dos veces', async () => {
    const [a, b, c] = [await add('Ana'), await add('Anita'), await add('Luis')];
    const [one, two] = [await paid(a.id), await paid(a.id)];
    await t.cuadra.fields.mergeOptions(a.id, b.id);
    await t.cuadra.transactions.update(two, { values: { [await field()]: { type: 'list', optionId: c.id } } });
    await C().unmerge(a.id);
    expect([await whoOf(one), await whoOf(two)]).toEqual([a.id, c.id]);
    expect((await failure(C().unmerge(a.id)))?.code).toBe('not_found');
    // Y se pueden volver a juntar y a separar.
    await t.cuadra.fields.mergeOptions(a.id, b.id);
    await C().unmerge(a.id);
    expect(await whoOf(one)).toBe(a.id);
  });
});

describe('en cuánto quedará al fiarle', () => {
  /** Lo que dice la ficha antes de fiar, y lo que da el libro después. */
  const check = async (who: Id, side: 'owed' | 'owe', minor: number) => {
    const c = await C().get(who);
    const at = async () => {
      const m = await t.cuadra.debts.totals(ws, { contactId: who });
      return side === 'owed' ? { pendingMinor: m.owedMinor, creditMinor: m.owedCreditMinor } : { pendingMinor: m.oweMinor, creditMinor: m.oweCreditMinor };
    };
    const told = afterCharge(await at(), c.debts.find((d) => d.id === c.chargeTo[side])?.balanceMinor ?? 0, minor);
    const { debt } = (await fiar(who, minor, '2026-06-14', side)).value;
    if (c.chargeTo[side] !== null) expect(debt.id).toBe(c.chargeTo[side]);
    expect(told).toEqual(await at());
    return told;
  };

  it('con varias libretas, lo pagado de más en otra no lo descuenta', async () => {
    const ana = await add('Ana');
    expect((await C().get(ana.id)).chargeTo).toEqual({ owed: null, owe: null });
    const first = (await t.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Fiado', contactId: ana.id })).value.id;
    t.clock.advance(1_000);
    const loan = (await t.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Préstamo', contactId: ana.id })).value.id;
    await t.cuadra.debts.addPayment(loan, { accountId: caja, amountMinor: 100, date: '2026-06-10' });
    expect((await C().get(ana.id)).chargeTo).toEqual({ owed: first, owe: null });
    expect(await check(ana.id, 'owed', 50)).toEqual({ pendingMinor: 50, creditMinor: 100 });
    // Cerrada la primera, lo siguiente va a la otra y ahí sí lo gasta.
    await t.cuadra.debts.settle(first, 'forgiven');
    expect(await check(ana.id, 'owed', 30)).toEqual({ pendingMinor: 0, creditMinor: 70 });
    expect(await check(ana.id, 'owed', 100)).toEqual({ pendingMinor: 30, creditMinor: 0 });
    expect(await check(ana.id, 'owe', 20)).toEqual({ pendingMinor: 20, creditMinor: 0 });
  });

  it('propiedad: con cualquier mezcla de libretas acierta', async () => {
    const next = prng(11);
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    const who = (await add('Luis')).id;
    for (let i = 0; i < 40; i += 1) {
      const side = int(0, 2) === 0 ? ('owe' as const) : ('owed' as const);
      const open = (await t.cuadra.debts.list(ws, { side })).filter((d) => d.contactId === who);
      const some = open[int(0, Math.max(open.length - 1, 0))];
      if (open.length < 3 && int(0, 3) === 0) await t.cuadra.debts.create({ workspaceId: ws, side, name: `Libreta ${i}`, contactId: who });
      else if (some !== undefined && int(0, 1) === 0) await t.cuadra.debts.addPayment(some.id, { accountId: caja, amountMinor: int(1, 900), date: '2026-06-12' });
      else await check(who, side, int(1, 500));
    }
  }, 30_000);
});

describe('estado de cuenta', () => {
  it('sale listo para mandar', async () => {
    await t.cuadra.settings.setWs(ws, 'invoices.issuer', { legalName: 'Mi Negocio SRL', taxId: '', address: '', phone: '', email: '', footer: 'Gracias' });
    const ana = await add('Ana');
    const inv = await invoice(ana.id, 10_000, { issueDate: '2026-06-01', dueDate: '2026-06-10' });
    await t.cuadra.invoices.collect(inv.id, { accountId: caja, amountMinor: 4_000, date: '2026-06-05' });
    await fiar(ana.id, 500, '2026-06-12');
    await fiar(ana.id, 70, '2026-06-12', 'owe');
    const s = await C().statement(ana.id);
    expect(s).toMatchObject({ side: 'owed', closingMinor: 6_500, to: '2026-06-15', issuer: { legalName: 'Mi Negocio SRL' }, currency: { code: 'DOP' }, contact: { name: 'Ana' } });
    const text = statementText(s, { contact: s.contact.name, issuer: s.issuer.legalName, footer: s.issuer.footer }, { t: translate, money: (m) => `$${m / 100}`, date: (d) => d });
    expect(text).toBe(`Estado de cuenta de Ana
Mi Negocio SRL

Pendiente al 2026-06-15: $65

Lo que falta:
• Factura n.º 1: $60 (venció el 2026-06-10)
• Cargo: $5

Movimientos de la cuenta:
2026-06-01 · Factura n.º 1 · +$100 · queda $100
2026-06-05 · Pago · −$40 · queda $60
2026-06-12 · Cargo · +$5 · queda $65

Gracias`);
    expect(await C().statement(ana.id, { side: 'owe' })).toMatchObject({ closingMinor: 70 });
    expect((await failure(C().statement(ana.id, { from: '2026-13-01' })))?.code).toBe('invalid_date');
  });

  it('propiedad: la lista, la ficha, el estado de cuenta y las deudas dicen lo mismo', async () => {
    const next = prng(7);
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    const people = [await add('Ana'), await add('Luis'), await add('Eva')];
    for (let i = 0; i < 70; i += 1) {
      const who = people[int(0, 2)]!.id;
      const side = int(0, 3) === 0 ? ('owe' as const) : ('owed' as const);
      const debt = (await t.cuadra.debts.list(ws, { side })).find((d) => d.contactId === who);
      const date = `2026-06-${String(int(1, 15)).padStart(2, '0')}`;
      const step = int(0, 9);
      if (step <= 3 || debt === undefined) await fiar(who, int(1, 5_000), date, side);
      else if (step <= 5) await t.cuadra.debts.addPayment(debt.id, { accountId: caja, amountMinor: int(1, 6_000), date });
      else if (step === 6) await invoice(who, int(1, 9_000), { issueDate: date, dueDate: `2026-06-${String(int(Number(date.slice(8)), 30)).padStart(2, '0')}` });
      else if (step === 7) await t.cuadra.debts.settle(debt.id, debt.balanceMinor > 0 ? 'forgiven' : 'paid');
      else {
        const { entries } = await t.cuadra.debts.get(debt.id);
        const paid = entries.filter((e) => e.kind === 'payment' && e.movement?.status === 'active').at(-1);
        if (paid?.movement) await t.cuadra.transactions.void(paid.movement.id);
      }
    }
    const { items, totals } = await C().list(ws);
    const all = await t.cuadra.debts.totals(ws);
    expect(totals).toMatchObject(all);
    const debts = await t.cuadra.debts.list(ws);
    for (const c of items) {
      const own = await t.cuadra.debts.totals(ws, { contactId: c.id });
      expect(c).toMatchObject(own);
      // Lo vencido y lo próximo que vence, igual en la persona que en cada una de sus deudas y en sus fichas.
      const hers = debts.filter((d) => d.contactId === c.id);
      const late = (side: string) => hers.filter((d) => d.side === side).reduce((sum, d) => sum + d.overdueMinor, 0);
      expect([late('owed'), late('owe')]).toEqual([c.owedOverdueMinor, c.oweOverdueMinor]);
      expect(hers.map((d) => d.nextDueDate).filter((x) => x !== null).sort()[0] ?? null).toBe(c.nextDueDate);
      const card = (await C().get(c.id)).debts.filter((d) => d.settledAt === null);
      for (const d of hers) {
        expect(card.find((x) => x.id === d.id)).toEqual(d);
        expect(await t.cuadra.debts.get(d.id)).toMatchObject(d);
      }
      for (const side of ['owed', 'owe'] as const) {
        const net = side === 'owed' ? own.owedMinor - own.owedCreditMinor : own.oweMinor - own.oweCreditMinor;
        for (const from of [undefined, null, '2026-06-08']) {
          const s = await C().statement(c.id, { side, ...(from === undefined ? {} : { from }) });
          expect(s.closingMinor).toBe(net);
          expect(s.openingMinor + s.chargesMinor - s.paymentsMinor).toBe(s.closingMinor);
          expect(s.pending.reduce((sum, p) => sum + p.pendingMinor, 0)).toBe(side === 'owed' ? own.owedMinor : own.oweMinor);
          expect(Object.values(s.aging).reduce((sum, x) => sum + x, 0)).toBe(side === 'owed' ? own.owedMinor : own.oweMinor);
        }
      }
    }
    expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
  }, 30_000);
});

describe('qué falta, cuándo y de quién', () => {
  it('suma lo mismo que la lista y que las deudas, y dice de quién es cada parte', async () => {
    const ana = await add('Ana');
    const luis = await add('Luis');
    await invoice(ana.id, 10_000, { issueDate: '2026-05-01', dueDate: '2026-06-01' });
    await invoice(ana.id, 4_000, { issueDate: '2026-06-01', dueDate: '2026-06-20' });
    await fiar(luis.id, 2_500);
    await fiar(luis.id, 9_000, '2026-06-10', 'owe');
    const o = await C().outlook(ws);
    expect(o.owed.parts.map((p) => [p.name, p.when, p.amountMinor])).toEqual([['Ana', 'overdue', 10_000], ['Ana', 'soon', 4_000], ['Luis', 'undated', 2_500]]);
    const { totals } = await C().list(ws);
    expect([o.owed.totalMinor, o.owed.when.overdue, o.owe.totalMinor]).toEqual([totals.owedMinor, totals.owedOverdueMinor, totals.oweMinor]);
  });

  it('una deuda de nadie sale con su nombre y su próxima cuota', async () => {
    const debt = (await t.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Nevera', initial: { amountMinor: 50_000, date: '2026-06-01' } })).value;
    await t.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 5_000, description: 'Cuota', debtId: debt.id, rule: { freq: 'month', every: 1, days: null, startDate: '2026-07-01', endDate: null, maxTimes: null, weekend: 'keep' } });
    expect((await C().outlook(ws)).owe.parts).toMatchObject([{ who: debt.id, contactId: null, name: 'Nevera', when: 'later', amountMinor: 5_000, dueDate: '2026-07-01', installment: { amountMinor: 5_000 } }, { who: debt.id, when: 'quotas', amountMinor: 45_000, dueDate: null }]);
  });

  it('la cuota ya anotada no vuelve a salir: se espera la siguiente, aquí y en su ficha', async () => {
    const ana = await add('Ana');
    const today = t.clock.today();
    const debtId = (await fiar(ana.id, 50_000, undefined, 'owe')).value.debt.id;
    const plan = (await t.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 5_000, description: 'Cuota', debtId, rule: { freq: 'month', every: 1, days: null, startDate: today, endDate: null, maxTimes: null, weekend: 'keep' } })).value;
    const next = async () => [(await C().outlook(ws)).owe.parts[0]!.dueDate, (await C().get(ana.id)).schedules[0]!.nextDate];
    expect(await next()).toEqual([today, today]);
    await t.cuadra.schedules.post(plan.id, today);
    const [soon, card] = await next();
    expect(soon! > today).toBe(true);
    expect(card).toBe(soon);
  });
});

describe('la costumbre de una persona', () => {
  it('lo fiado es una compra, cobrarlo no es otra, y lo vendido de contado se suma', async () => {
    const ana = await add('Ana');
    const field = (await t.cuadra.fields.list(ws)).find((f) => f.role === 'contact')!;
    const debtId = (await fiar(ana.id, 3_000, '2026-05-01')).value.debt.id;
    await t.cuadra.debts.addPayment(debtId, { amountMinor: 3_000, date: '2026-05-20', accountId: caja });
    await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 700, date: '2026-06-01', description: 'Pan', values: { [field.id]: { type: 'list', optionId: ana.id } } });
    const h = await C().habits(ana.id);
    expect(h).toMatchObject({ way: 'in', yearMinor: 3_700, rhythm: null });
    expect(h.months.slice(-2).map((m) => m.amountMinor)).toEqual([3_000, 700]);
  });

  it('dice con cuántos días de atraso paga sus facturas', async () => {
    const ana = await add('Ana');
    for (const [dueDate, paid] of [['2026-03-01', '2026-03-11'], ['2026-04-01', '2026-04-13'], ['2026-05-01', '2026-05-11']] as const) {
      const { id } = await invoice(ana.id, 1_000, { issueDate: '2026-02-01', dueDate });
      await t.cuadra.invoices.collect(id, { accountId: caja, date: paid });
    }
    expect((await C().habits(ana.id)).delay).toEqual({ way: 'in', days: 10, times: 3 });
  });

  it('de quien no hay nada, nada; de quien no existe, un error', async () => {
    const ana = await add('Ana');
    expect(await C().habits(ana.id)).toMatchObject({ way: null, rhythm: null, usual: [] });
    expect((await failure(C().habits('no')))?.code).toBe('not_found');
  });
});
