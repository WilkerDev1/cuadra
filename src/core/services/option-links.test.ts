// Fusionar, desactivar, borrar y cambiar de papel cuando la opción no solo está en movimientos (§5.5 del plan).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isDomainError } from '../errors';
import { insertSql, recordValues, type ContactRecord } from '../sql/rows';
import type { Field, FieldRole, Id, IsoDate, Minor, TxFilter } from '../types';
import { addTax, booksKit, expense, income, maintain, netByKey, type BooksKit } from '../../test/booksKit';
import { seedInvoice } from '../../test/invoices';
import { codeOf } from './movements.testkit';
import { countOptionUses, OPTION_USES } from './option-links';

const T = '2026-06-01T00:00:00.000Z';
let k: BooksKit;
let people: Field;
let ana: Id;
let anita: Id;

beforeEach(async () => {
  k = await booksKit();
  const field = (await k.cuadra.fields.list(k.ws)).find((f) => f.role === 'contact')!;
  ana = (await k.cuadra.fields.addOption(field.id, { label: 'Ana Pérez' })).value.id;
  anita = (await k.cuadra.fields.addOption(field.id, { label: 'Anita' })).value.id;
  people = (await k.cuadra.fields.list(k.ws)).find((f) => f.id === field.id)!;
});
afterEach(async () => {
  expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
  await k.driver.close();
});

const merge = (from: Id, to: Id) => k.cuadra.fields.mergeOptions(from, to);
const close = (throughDate: IsoDate) => k.cuadra.closings.close(k.ws, { throughDate });
const paid = async (who: Id, amountMinor: Minor, date: IsoDate) =>
  (await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'income', amountMinor, date, description: 'Abono', values: { [people.id]: { type: 'list', optionId: who } } })).value.id;
const valueOf = async (id: Id) => {
  const v = (await k.cuadra.transactions.get(id)).values[people.id];
  return v?.type === 'list' ? v.optionId : null;
};
const byPerson = async (): Promise<Record<string, Minor>> =>
  Object.fromEntries((await k.cuadra.queries.summarize(k.ws, { filter: {}, groupBy: { by: 'field', fieldId: people.id } })).groups.map((g) => [g.label, g.inMinor]));
const search = (optionId: Id): TxFilter => ({ fields: [{ fieldId: people.id, op: 'any_of', optionIds: [optionId] }] });
const card = (option_id: Id, data: Partial<ContactRecord> = {}) =>
  k.driver.run(insertSql('contacts'), recordValues('contacts', {
    option_id, workspace_id: k.ws, kind: 'other', legal_name: '', tax_id_kind: null, tax_id: null, phone: '', email: '', address: '', notes: '', credit_days: null, credit_limit_minor: null, created_at: T, updated_at: T, ...data,
  }));
const cardOf = (id: Id) => k.driver.get<ContactRecord>('SELECT * FROM contacts WHERE option_id = ?', [id]);
const invoice = (status: 'draft' | 'issued', contact: Id, number: number | null) =>
  seedInvoice(k, k.ws, { number, status, contact_option_id: contact, issue_date: '2026-06-05', totalMinor: 0 });
const voucher = async (doc_date: IsoDate, source = 'typed') => {
  const id = k.ids.next();
  await maintain(k, (tx) => tx.run('INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, contact_option_id, source, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)', [id, k.ws, 'received', doc_date, doc_date.slice(0, 7), anita, source, T, T]).then(() => undefined));
  return id;
};
const detailsOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return { code: e.code, ...e.details };
    throw e;
  }
  throw new Error('se esperaba un error');
};

describe('fusionar un contacto', () => {
  it('con deuda, fijo, presupuesto y movimientos cerrados: el total por persona no cambia ni un centavo (H1, H2)', async () => {
    const { debts, schedules, transactions, queries } = k.cuadra;
    const old = await paid(anita, 1_001, '2026-05-10');
    const fresh = await paid(anita, 2_002, '2026-06-10');
    await paid(ana, 4_004, '2026-05-11');
    const debt = (await debts.create({ workspaceId: k.ws, side: 'owed', name: 'Fiado', contactId: anita, initial: { amountMinor: 50_000, date: '2026-05-02' } })).value.id;
    const payment = (await debts.addPayment(debt, { accountId: k.acc['caja']!, amountMinor: 8_008, date: '2026-06-11' })).value.transaction!.id;
    const fixed = (await schedules.create({ workspaceId: k.ws, kind: 'income', accountId: k.acc['caja']!, amountMinor: 500, description: 'Cuota', values: { [people.id]: { type: 'list', optionId: anita } }, rule: { freq: 'month', startDate: '2026-06-12' } })).value.id;
    await close('2026-05-31');
    const [before, sum] = [await byPerson(), 1_001 + 2_002 + 4_004 + 8_008];
    expect(before['Ana Pérez']! + before['Anita']!).toBe(sum);
    const sealed = (await k.cuadra.integrity.verify(k.ws)).ok;

    const m = await merge(anita, ana);
    expect(sealed).toBe(true);
    expect(m.value).toEqual({ movedCount: 2, keptCount: 1 });
    expect(await byPerson()).toEqual({ ...Object.fromEntries(Object.entries(before).filter(([label]) => label !== 'Anita')), 'Ana Pérez': sum });
    // Lo cerrado no se tocó, y aun así aparece al buscar a la persona y en el panel.
    expect([await valueOf(old), await valueOf(fresh), await valueOf(payment)]).toEqual([anita, ana, ana]);
    expect((await queries.totals(k.ws, search(ana))).inMinor).toBe(sum);
    const top = (await queries.dashboard(k.ws, { period: { from: '2026-01-01', to: '2026-12-31' } })).top.find((x) => x.role === 'contact')!;
    expect(top.byIn).toMatchObject([{ key: ana, minor: sum, count: 4, inactive: false }]);
    // La deuda y el fijo siguen a la persona, y lo próximo sale ya con ella.
    expect((await debts.get(debt)).contactId).toBe(ana);
    expect(await valueOf((await debts.addPayment(debt, { accountId: k.acc['caja']!, amountMinor: 1 })).value.transaction!.id)).toBe(ana);
    expect(await valueOf((await schedules.post(fixed, '2026-06-12')).value.transaction.id)).toBe(ana);
    // Repetir lo de un mes cerrado sale con la persona de ahora.
    expect((await transactions.duplicate(old)).values![people.id]).toEqual({ type: 'list', optionId: ana });
  });

  it('todo en una acción que dice qué se movió; repetirla tras reabrir pasa lo que quedó', async () => {
    const old = await paid(anita, 100, '2026-05-10');
    await close('2026-05-31');
    const first = await merge(anita, ana);
    expect(first.value).toEqual({ movedCount: 0, keptCount: 1 });
    expect((await k.cuadra.audit.list(k.ws, { limit: 1 })).items[0]).toMatchObject({ id: first.auditActionId, params: { keptCount: 1 } });
    await k.cuadra.closings.reopen((await k.cuadra.closings.current(k.ws))!.id, 'prueba');
    expect((await merge(anita, ana)).value).toEqual({ movedCount: 1, keptCount: 0 });
    expect(await valueOf(old)).toBe(ana);
    const luis = (await k.cuadra.fields.addOption(people.id, { label: 'Luis' })).value.id;
    expect(await detailsOf(merge(anita, luis))).toMatchObject({ code: 'option_inactive', reason: 'merged', mergedIntoId: ana });
  });

  it('dos fusiones seguidas no dejan nada colgando: lo cerrado de la primera cuenta por la última', async () => {
    const luis = (await k.cuadra.fields.addOption(people.id, { label: 'Ana P.' })).value.id;
    await paid(anita, 100, '2026-05-10');
    await paid(luis, 10, '2026-05-10');
    await close('2026-05-31');
    await merge(anita, luis);
    await merge(luis, ana);
    expect(await byPerson()).toMatchObject({ 'Ana Pérez': 110 });
    expect((await k.cuadra.queries.totals(k.ws, search(ana))).inMinor).toBe(110);
  });

  it('dos deudas abiertas siguen siendo dos: cada una con su vencimiento', async () => {
    const mk = (contactId: Id, dueDate: IsoDate) => k.cuadra.debts.create({ workspaceId: k.ws, side: 'owed', name: 'Fiado', contactId, dueDate, initial: { amountMinor: 100 } });
    await mk(ana, '2026-07-01');
    await mk(anita, '2026-08-01');
    await merge(anita, ana);
    expect((await k.cuadra.debts.list(k.ws)).map((d) => [d.contactId, d.dueDate, d.balanceMinor])).toEqual([[ana, '2026-07-01', 100], [ana, '2026-08-01', 100]]);
  });

  it('una sola ficha: manda la del destino y lo vacío sale de la otra', async () => {
    await card(ana, { kind: 'customer', phone: '809-555-0101' });
    await card(anita, { kind: 'supplier', phone: '809-555-0199', email: 'anita@ejemplo.do', tax_id_kind: 'cedula', tax_id: '00100000001', credit_days: 30 });
    await merge(anita, ana);
    expect(await cardOf(ana)).toMatchObject({ kind: 'both', phone: '809-555-0101', email: 'anita@ejemplo.do', tax_id_kind: 'cedula', tax_id: '00100000001', credit_days: 30 });
    // El documento queda en una sola: buscarlo no trae dos personas.
    expect(await k.driver.all('SELECT option_id FROM contacts WHERE tax_id = ?', ['00100000001'])).toEqual([{ option_id: ana }]);
  });

  it('sin ficha en el destino, pasa la del origen; dos documentos distintos, no se juntan', async () => {
    await card(anita, { kind: 'customer', tax_id_kind: 'rnc', tax_id: '101000001', notes: 'paga los viernes' });
    const luis = (await k.cuadra.fields.addOption(people.id, { label: 'Luis' })).value.id;
    await card(luis, { tax_id_kind: 'rnc', tax_id: '101000002' });
    const before = await k.driver.all('SELECT * FROM field_options ORDER BY id');
    expect(await detailsOf(merge(anita, luis))).toEqual({ code: 'contact_exists', reason: 'tax_id', contactId: luis });
    expect(await k.driver.all('SELECT * FROM field_options ORDER BY id')).toEqual(before);
    await merge(anita, ana);
    expect(await cardOf(ana)).toMatchObject({ kind: 'customer', tax_id: '101000001', notes: 'paga los viernes' });
  });

  it('borradores y comprobantes de meses abiertos pasan; lo emitido y lo cerrado se queda', async () => {
    const [draft, issued] = [await invoice('draft', anita, null), await invoice('issued', anita, 1)];
    const [may, june, copy] = [await voucher('2026-05-20'), await voucher('2026-06-03'), await voucher('2026-06-03', 'invoice')];
    await close('2026-05-31');
    await merge(anita, ana);
    const contactOf = async (table: 'invoices' | 'vouchers', id: Id) => (await k.driver.get<{ c: string }>(`SELECT contact_option_id AS c FROM ${table} WHERE id = ?`, [id]))!.c;
    expect([await contactOf('invoices', draft), await contactOf('invoices', issued)]).toEqual([ana, anita]);
    expect([await contactOf('vouchers', may), await contactOf('vouchers', june), await contactOf('vouchers', copy)]).toEqual([anita, ana, anita]);
  });
});

describe('fusionar una categoría', () => {
  const add = async (label: string): Promise<Id> => {
    const id = (await k.cuadra.fields.addOption(k.categoryField, { label, appliesTo: 'out' })).value.id;
    k.cat[label] = id;
    return id;
  };
  const ledger = async (systemKey: string) => (await k.cuadra.books.catalog(k.ws)).accounts.find((a) => a.systemKey === systemKey)!.id;
  const link = async (sourceId: Id, systemKey: string) => k.cuadra.books.link({ workspaceId: k.ws, source: 'option_out', sourceId, ledgerAccountId: await ledger(systemKey) });
  const linksOf = (id: Id) => k.driver.all('SELECT source, from_date, ledger_account_id FROM ledger_links WHERE source_id = ? ORDER BY from_date', [id]);

  it('los topes se suman mes a mes en el destino', async () => {
    const [a, b] = [await add('Fletes'), await add('Transporte')];
    await k.cuadra.budgets.setMany(k.ws, { fromMonth: '2026-05', items: [{ optionId: a, amountMinor: 300 }, { optionId: b, amountMinor: 100 }] });
    await k.cuadra.budgets.setMany(k.ws, { fromMonth: '2026-06', items: [{ optionId: a, amountMinor: 700 }] });
    await expense(k, 50, 'Fletes');
    await merge(a, b);
    const row = async (month: string) => (await k.cuadra.budgets.month(k.ws, month)).out.rows.map((r) => [r.optionId, r.amountMinor, r.usedMinor]);
    expect(await row('2026-05')).toEqual([[b, 400, 0]]);
    expect(await row('2026-06')).toEqual([[b, 800, 50]]);
  });

  it('cuenta contable e impuestos: si el destino no tiene, los hereda y no avisa', async () => {
    const vat = await addTax(k, 'ITBIS', 'vat', 1800);
    const [a, b] = [await add('Zzz uno'), await add('Zzz dos')];
    await link(a, 'fees');
    await k.driver.run("INSERT INTO option_taxes VALUES (?, 'out', ?)", [a, vat]);
    await k.driver.run('INSERT INTO option_fiscal VALUES (?, 2, NULL, ?)', [a, T]);
    await expense(k, 40, 'Zzz uno');
    const before = await netByKey(k);
    const m = await merge(a, b);
    expect(m.warnings).toEqual([]);
    expect(await netByKey(k)).toEqual(before);
    expect(await linksOf(b)).toMatchObject([{ source: 'option_out', ledger_account_id: await ledger('fees') }]);
    expect(await k.driver.all('SELECT direction, tax_id FROM option_taxes WHERE option_id = ?', [b])).toEqual([{ direction: 'out', tax_id: vat }]);
    expect(await k.driver.get('SELECT purchase_type, income_type FROM option_fiscal WHERE option_id = ?', [b])).toEqual({ purchase_type: 2, income_type: null });
  });

  it('si los dos tienen y son distintos, gana el destino y se avisa', async () => {
    const [vat, other] = [await addTax(k, 'ITBIS', 'vat', 1800), await addTax(k, 'ITBIS 16', 'vat', 1600)];
    const [a, b] = [await add('Zzz uno'), await add('Zzz dos')];
    await link(a, 'fees');
    await link(b, 'bad_debts');
    for (const [id, tax] of [[a, vat], [b, other]] as const) await k.driver.run("INSERT INTO option_taxes VALUES (?, 'out', ?)", [id, tax]);
    const m = await merge(a, b);
    expect(m.warnings).toEqual([{ code: 'merge_links_differ', optionId: b, name: 'Zzz dos' }]);
    expect(await linksOf(b)).toMatchObject([{ ledger_account_id: await ledger('bad_debts') }]);
    expect(await k.driver.all('SELECT tax_id FROM option_taxes WHERE option_id = ?', [b])).toEqual([{ tax_id: other }]);
  });

  it('una categoría de serie conserva su cuenta: la propuesta también cuenta como tenerla', async () => {
    const a = await add('Zzz uno');
    await link(a, 'fees');
    const own = await linksOf(k.cat['mercancia']!);
    expect((await merge(a, k.cat['mercancia']!)).warnings).toMatchObject([{ code: 'merge_links_differ' }]);
    expect(await linksOf(k.cat['mercancia']!)).toEqual(own);
  });

  it('con un periodo cerrado, el enlace heredado vale desde el día siguiente', async () => {
    const [a, b] = [await add('Zzz uno'), await add('Zzz dos')];
    await link(a, 'fees');
    await expense(k, 40, 'Zzz dos', { date: '2026-05-10' });
    await close('2026-05-31');
    const may = await netByKey(k, '2026-05-31');
    await merge(a, b);
    expect(await linksOf(b)).toMatchObject([{ from_date: '2026-06-01' }]);
    expect(await netByKey(k, '2026-05-31')).toEqual(may);
  });

  it('sin tocar nada más: ni fichas, ni deudas, ni enlaces', async () => {
    const [a, b] = [await add('Zzz uno'), await add('Zzz dos')];
    const m = await merge(a, b);
    expect(m).toMatchObject({ value: { movedCount: 0, keptCount: 0 }, warnings: [] });
  });
});

describe('usos de una opción (H20)', () => {
  it('se cuentan todas las tablas del esquema que apuntan a una opción', async () => {
    const tables = (await k.driver.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'")).map((t) => t.name);
    const refs: string[] = [];
    for (const table of tables) {
      for (const fk of await k.driver.all<{ table: string; from: string }>(`PRAGMA foreign_key_list(${table})`)) if (fk.table === 'field_options') refs.push(`${table}.${fk.from}`);
    }
    // Los enlaces contables no llevan clave ajena: su origen puede ser también una cuenta o un impuesto.
    expect(OPTION_USES.map(([table, column]) => `${table}.${column}`).sort()).toEqual([...refs, 'ledger_links.source_id'].sort());
  });

  it('quien lleva un san cuenta como uso y al fusionar pasa al destino', async () => {
    const id = k.ids.next();
    await k.driver.run(insertSql('sans'), recordValues('sans', {
      id, workspace_id: k.ws, account_id: null, name: 'San de la oficina', holder_option_id: anita, organizer: 1, quota_minor: 100_000, numbers: 10, mine: '[]', freq: 'month', every: 1,
      days: null, start_date: '2026-06-01', prior_rounds: 0, notes: '', closed_at: null, created_at: T, updated_at: T,
    }));
    expect(await countOptionUses(k.driver, anita)).toBe(1);
    await merge(anita, ana);
    expect(await k.driver.get('SELECT holder_option_id AS who FROM sans WHERE id = ?', [id])).toEqual({ who: ana });
  });

  it('una opción que solo está en una deuda, una ficha o un tope no se borra', async () => {
    await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owed', name: 'Fiado', contactId: ana, initial: { amountMinor: 1, date: '2026-06-01' } });
    await card(anita);
    const cat = (await k.cuadra.fields.addOption(k.categoryField, { label: 'Fletes', appliesTo: 'out' })).value.id;
    await k.cuadra.budgets.setMany(k.ws, { items: [{ optionId: cat, amountMinor: 1 }] });
    for (const id of [ana, anita, cat]) {
      expect(await countOptionUses(k.driver, id)).toBe(1);
      expect(await codeOf(k.cuadra.fields.deleteOption(id))).toBe('option_in_use');
    }
    expect(await codeOf(k.cuadra.fields.delete(people.id))).toBe('field_in_use');
    // Y se sabe antes de intentarlo: no son movimientos, pero algo las usa.
    expect(await k.cuadra.fields.optionUses(people.id)).toEqual({ [ana]: { movements: 0, elsewhere: true }, [anita]: { movements: 0, elsewhere: true } });
    expect((await k.cuadra.fields.optionUses(k.categoryField))[cat]).toEqual({ movements: 0, elsewhere: true });
    expect(await k.cuadra.fields.usage(people.id)).toEqual({ total: 0, active: 0, voided: 0, elsewhere: true });
    const free = (await k.cuadra.fields.addOption(people.id, { label: 'Nadie' })).value.id;
    await k.cuadra.fields.deleteOption(free);
  });

  it('desactivar avisa de lo que la sigue usando', async () => {
    const mk = (values: Record<Id, { type: 'list'; optionId: Id }>) => k.cuadra.schedules.create({ workspaceId: k.ws, kind: 'expense', accountId: k.acc['caja']!, amountMinor: 5, description: 'Flete', values, rule: { freq: 'month', startDate: '2026-06-20' } });
    const cat = (await k.cuadra.fields.addOption(k.categoryField, { label: 'Fletes', appliesTo: 'out' })).value.id;
    expect((await k.cuadra.fields.deactivateOption(cat)).warnings).toEqual([]);
    await k.cuadra.fields.reactivateOption(cat);
    await k.cuadra.budgets.setMany(k.ws, { items: [{ optionId: cat, amountMinor: 1 }] });
    expect((await k.cuadra.fields.deactivateOption(cat)).warnings).toEqual([{ code: 'option_has_links', optionId: cat, schedules: 0 }]);
    await k.cuadra.fields.reactivateOption(cat);
    await mk({ [k.categoryField]: { type: 'list', optionId: cat } });
    expect((await k.cuadra.fields.deactivateOption(cat)).warnings).toEqual([{ code: 'option_has_links', optionId: cat, schedules: 1 }]);
  });

  it('una fusionada no se reactiva; su nombre queda libre para crear otra', async () => {
    await merge(anita, ana);
    expect(await detailsOf(k.cuadra.fields.reactivateOption(anita))).toMatchObject({ code: 'option_inactive', reason: 'merged', mergedIntoId: ana });
    await k.cuadra.fields.addOption(people.id, { label: 'Anita' });
  });
});

describe('papeles', () => {
  const create = (label: string, role: FieldRole) => k.cuadra.fields.create({ workspaceId: k.ws, label, type: role === 'reference' ? 'text' : 'list', role });

  it('un solo campo activo por papel: al crear, al cambiar y al reactivar', async () => {
    const other = (await k.cuadra.fields.create({ workspaceId: k.ws, label: 'Personas', type: 'list' })).value.id;
    expect(await detailsOf(create('Clientes', 'contact'))).toEqual({ code: 'role_in_use', role: 'contact', fieldId: people.id, label: people.label });
    expect(await codeOf(k.cuadra.fields.update(other, { role: 'contact' }))).toBe('role_in_use');
    await k.cuadra.fields.deactivate(people.id);
    await k.cuadra.fields.update(other, { role: 'contact' });
    expect(await codeOf(k.cuadra.fields.reactivate(people.id))).toBe('role_in_use');
    // Los demás papeles pueden repetirse: dos fondos o dos centros de costo tienen sentido.
    await create('Fondo', 'fund');
    await create('Fondo 2', 'fund');
  });

  it('con fichas, deudas o presupuesto, el papel no cambia; sin nada, sí', async () => {
    await k.cuadra.fields.update(people.id, { role: null });
    await k.cuadra.fields.update(people.id, { role: 'contact' });
    await card(ana);
    expect(await detailsOf(k.cuadra.fields.update(people.id, { role: null }))).toEqual({ code: 'field_in_use', fieldId: people.id, count: 1, reason: 'role' });
    await k.cuadra.fields.update(people.id, { label: 'Con quién' });
  });

  it('lo anotado con ella no impide cambiar el papel', async () => {
    await income(k, 5, 'ventas');
    await k.cuadra.fields.update(k.categoryField, { role: null });
  });
});
