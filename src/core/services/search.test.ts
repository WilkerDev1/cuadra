// El buscador sobre los cuatro libros de ejemplo, en una sola base: lo de un espacio nunca sale en otro.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { searchFilter, type SearchHit, type SearchInput, type SearchKind, type SearchResults } from './search';

const BOOKS = ['colmado', 'despacho', 'personal', 'iglesia'] as const;
type Book = (typeof BOOKS)[number];

let t: TestCuadra;
const ws = {} as Record<Book, Id>;

beforeAll(async () => {
  t = await createTestCuadra({ today: '2026-12-22' });
  for (const book of BOOKS) ws[book] = (await t.cuadra.demo.seed(book)).value.workspace.id;
}, 120_000);
afterAll(async () => {
  await t.driver.close();
});

const find = (book: Book, text: string, input: Omit<SearchInput, 'text'> = {}) => t.cuadra.search.find(ws[book], { text, ...input });
const named = (h: SearchHit) => `${h.kind}:${h.title}`;
const all = (r: SearchResults) => [...(r.best === null ? [] : [r.best]), ...r.groups.flatMap((g) => g.hits)].map(named);
const group = (r: SearchResults, kind: SearchKind) => r.groups.find((g) => g.kind === kind);
const moves = (r: SearchResults) => (group(r, 'transaction')?.hits ?? []) as Array<Extract<SearchHit, { kind: 'transaction' }>>;

describe('lo que encuentra cada frase', () => {
  // [libro, lo escrito, lo que va primero, lo que tiene que salir]
  it.each<[Book, string, string, string[]]>([
    ['colmado', 'almacenes del norte', 'category|contact|report|transaction', ['contact:Almacenes del Norte, SRL', 'report:Compras a Almacenes del Norte']],
    ['colmado', 'doña carmen', 'contact', ['contact:Doña Carmen', 'debt:Doña Carmen (fiado)']],
    ['colmado', 'DONA CARMEN', 'contact', ['contact:Doña Carmen']],
    ['colmado', 'banco', 'account:Banco', ['account:Banco', 'report:Banco sin conciliar']],
    ['colmado', 'electricidad', 'category:Electricidad', ['category:Electricidad', 'schedule:Factura de electricidad']],
    ['colmado', 'deuda julio', 'debt', ['debt:Julio, el del taller (fiado)']],
    ['colmado', 'alquiler 35,000', 'transaction', ['schedule:Alquiler del local']],
    ['despacho', 'B0100009007', 'invoice', []],
    ['despacho', '9007', 'invoice', []],
    ['despacho', 'factura 7', 'invoice', []],
    ['personal', 'freddy', 'contact:Freddy', ['contact:Freddy', 'debt:Freddy']],
    ['personal', 'playa', 'goal', ['goal:Fin de semana en la playa']],
    ['personal', 'san de la oficina', 'san:San de la oficina', ['san:San de la oficina', 'schedule:San de la oficina']],
    ['personal', 'ahorros', 'account:Ahorros', ['account:Ahorros']],
    ['iglesia', 'techo', 'goal', ['goal:Techo del templo']],
    ['iglesia', 'informe a la asamblea', 'report:Informe a la asamblea', []],
  ])('%s «%s»', async (book, text, first, has) => {
    const r = await find(book, text);
    const head = r.best ?? r.groups[0]?.hits[0];
    expect(head, `sin resultados para «${text}»`).toBeDefined();
    const [kind] = first.split(':');
    expect(first.includes(':') ? named(head!) : head!.kind).toMatch(new RegExp(`^(?:${first.includes(':') ? first.replace(/[.*+?^${}()[\]\\]/g, '\\$&') : kind})$`));
    expect(all(r)).toEqual(expect.arrayContaining(has));
  });

  it.each([
    ['una palabra de 5,000 letras', 'a'.repeat(5_000)],
    ['mil palabras con fechas', '24 de marzo '.repeat(1_000)],
    ['mil nombres con número', 'Caja 2 marzo '.repeat(1_000)],
  ])('lo que se pega entero se recorta y busca: %s', async (_name, text) => {
    await expect(find('colmado', text)).resolves.toMatchObject({ text: text.trim() });
    await expect(t.cuadra.queries.listTransactions(ws.colmado, { filter: { text } })).resolves.toHaveProperty('totals');
  });

  it('lo que sobra tras una frase larga no estorba para encontrarla', async () => {
    const [first] = (await t.cuadra.queries.listTransactions(ws.colmado, { filter: { text: 'hielo' }, limit: 1 })).items;
    const pasted = `${first!.description} ${'x'.repeat(5_000)}`;
    expect((await t.cuadra.queries.listTransactions(ws.colmado, { filter: { text: pasted } })).items.map((i) => i.id)).toContain(first!.id);
  });

  it('cada trozo acota: texto y mes, texto y monto, ayer y cuenta', async () => {
    const enero = await find('colmado', 'hielo enero');
    expect(moves(enero).length).toBeGreaterThan(0);
    expect(moves(enero).every((h) => h.date!.startsWith('2026-01') && /hielo/i.test(h.title))).toBe(true);

    const monto = await find('colmado', 'alquiler 35000');
    expect(moves(monto).length).toBeGreaterThan(0);
    expect(moves(monto).every((h) => Math.floor(h.amountMinor! / 100) === 35_000)).toBe(true);

    const banco = await find('colmado', 'ayer banco');
    expect(moves(banco).every((h) => h.date === '2026-12-21' && (h.account === 'Banco' || h.counterAccount === 'Banco'))).toBe(true);

    const persona = await find('personal', 'freddy 2');
    expect(group(persona, 'contact')).toBeUndefined();
  });

  // En el ejemplo, «Luz» se fusionó con «Electricidad» a mitad de año: lo anotado después lleva el nombre nuevo.
  it('el nombre de una categoría fusionada encuentra también lo de después', async () => {
    const r = await find('colmado', 'luz mes pasado');
    expect(moves(r).map((h) => [h.title, h.date!.slice(0, 7)])).toContainEqual(['Factura de electricidad', '2026-11']);
    expect(all(await find('colmado', 'luz'))).toContain('category:Electricidad');
  });

  // El mes del espacio vale para lo escrito en todas partes: la lista, sus totales, el informe cuenta por cuenta.
  it('«mes pasado» cuenta lo mismo en todas partes si el mes empieza el 15', async () => {
    await t.cuadra.settings.setWs(ws.colmado, 'period.monthStart', 15);
    try {
      const filter = { period: { preset: 'all' as const }, text: 'mes pasado' };
      const list = (await t.cuadra.queries.listTransactions(ws.colmado, { filter })).totals;
      expect(group(await find('colmado', filter.text), 'transaction')?.total).toBe(list.count);
      expect(await t.cuadra.queries.totals(ws.colmado, filter)).toEqual(list);
      const days = await t.cuadra.queries.listByDay(ws.colmado, { filter, limit: 1000 });
      expect(days.items.reduce((n, d) => n + d.items.length, 0)).toBe(list.count);
      const report = await t.cuadra.reports.build(ws.colmado, { ...t.cuadra.reports.preset('detailed', { preset: 'all' }), filter });
      expect([report.statement.inMinor, report.statement.outMinor]).toEqual([list.inMinor, list.outMinor]);
    } finally {
      await t.cuadra.settings.setWs(ws.colmado, 'period.monthStart', 1);
    }
  });

  it('el número de movimientos es el de la lista con ese mismo filtro', async () => {
    for (const [book, text] of [['colmado', 'hielo'], ['colmado', 'almacenes noviembre'], ['despacho', 'cobro'], ['personal', 'colmado 2026'], ['iglesia', 'diezmos el mes pasado'], ['colmado', 'banco'], ['colmado', '35,000']] as const) {
      const r = await find(book, text);
      const list = await t.cuadra.queries.listTransactions(ws[book], { filter: searchFilter(text) });
      expect(group(r, 'transaction')?.total ?? 0, `${book} «${text}»`).toBe(list.totals.count);
    }
  });

  it('una transferencia es una sola fila', async () => {
    const r = await find('colmado', 'depósito del efectivo');
    const groups = new Set(moves(r).map((h) => `${h.date}${h.amountMinor}`));
    expect(moves(r).every((h) => h.direction === 'out')).toBe(true);
    expect(groups.size).toBe(moves(r).length);
  });

  it('encuentra por el número de un comprobante, entero o por el final', async () => {
    const whole = await find('colmado', 'B0100001202');
    expect(group(whole, 'transaction')!.total).toBeGreaterThan(0);
    expect(group(await find('colmado', '0100001202'), 'transaction')!.total).toBe(group(whole, 'transaction')!.total);
  });

  it('nada de otro espacio', async () => {
    expect(all(await find('colmado', 'freddy'))).toEqual([]);
    expect(all(await find('iglesia', 'almacenes del norte'))).toEqual([]);
  });

  it('las clases de módulos apagados no salen y `only` trae más de una sola', async () => {
    expect(group(await find('despacho', 'clinica', { skip: ['invoice'] }), 'invoice')).toBeUndefined();
    const only = await find('colmado', 'compra', { only: 'transaction' });
    expect(only.groups.map((g) => g.kind)).toEqual(['transaction']);
    expect(only.groups[0]!.hits).toHaveLength(50);
    expect((await find('colmado', 'compra')).groups.find((g) => g.kind === 'transaction')!.hits).toHaveLength(8);
  });

  it('sin nada escrito no busca', async () => {
    expect(await find('colmado', '   ')).toMatchObject({ pieces: [], groups: [], best: null, without: null, capture: null });
  });
});

describe('lo escrito y los nombres', () => {
  const count = async (book: Book, text: string) => (await t.cuadra.queries.listTransactions(ws[book], { filter: searchFilter(text) })).totals.count;

  it('un nombre que parece fecha, monto o letra suelta encuentra lo suyo', async () => {
    const contact = (await t.cuadra.fields.list(ws.iglesia)).find((f) => f.role === 'contact')!;
    const spend = (accountId: Id, description: string, values = {}) => t.cuadra.transactions.create({ accountId, kind: 'expense', amountMinor: 55_500, date: '2026-02-10', description, values });
    const account = async (name: string) => (await t.cuadra.accounts.create({ workspaceId: ws.iglesia, name, type: 'cash' })).value.id;
    const two = await account('Caja 2');
    for (const label of ['Abril Santos', 'Tienda 24']) {
      const option = (await t.cuadra.fields.addOption(contact.id, { label })).value;
      await spend(two, 'Encargo', { [contact.id]: { type: 'list', optionId: option.id } });
    }
    await spend(await account('Caja B'), 'Floristería');
    const julio = (await t.cuadra.fields.addOption(contact.id, { label: 'Julio Peña' })).value;
    await spend(two, 'Carne', { [contact.id]: { type: 'list', optionId: julio.id } });

    expect(await count('iglesia', 'Abril Santos')).toBe(1);
    expect(await count('iglesia', 'tienda 24')).toBe(1);
    // Entero, es el nombre: ni la otra caja ni cualquier «2».
    expect(await count('iglesia', 'caja 2')).toBe(3);
    expect(await count('iglesia', 'CAJA B')).toBe(1);
    expect(await count('iglesia', 'caja 2 encargo')).toBe(2);
    // Es febrero, no julio: la fecha escrita también es un nombre.
    expect(await count('iglesia', 'julio carne')).toBe(1);
    // El «24» de «Tienda 24» cuenta junto a algo más de su nombre, no junto a cualquier palabra.
    expect(await count('iglesia', 'tienda 24 encargo')).toBe(1);
    expect(await count('iglesia', 'floristeria 24')).toBe(0);
    const r = await find('iglesia', 'Caja 2');
    expect(r.best).toMatchObject({ kind: 'account', title: 'Caja 2' });
    expect(r.pieces.map((p) => p.type)).toEqual(['word']);
    expect(r.capture).toBeNull();
    expect(moves(r)).toHaveLength(3);
  });

  it('un número y un mes detrás de un nombre no son una fecha', async () => {
    const id = ws.iglesia;
    const fields = await t.cuadra.fields.list(id);
    const option = async (role: 'contact' | 'category', label: string) => {
      const field = fields.find((f) => f.role === role)!;
      return { [field.id]: { type: 'list' as const, optionId: (await t.cuadra.fields.addOption(field.id, { label })).value.id } };
    };
    const account = async (name: string) => (await t.cuadra.accounts.create({ workspaceId: id, name, type: 'cash' })).value.id;
    const spend = (accountId: Id, description: string, date: string, values = {}) => t.cuadra.transactions.create({ accountId, kind: 'expense', amountMinor: 4_200, date, description, values });
    const seven = await account('Caja 7');
    const other = await account('Caja 70');
    await spend(seven, 'Velas', '2025-03-15');
    await spend(seven, 'Velas', '2026-03-15');
    await spend(seven, 'Manteles', '2026-04-02');
    await spend(other, 'Flores', '2026-03-07', await option('contact', 'Tienda 31'));
    await spend(other, 'Gasoil', '2026-03-20', await option('category', 'Ruta 4'));
    await spend(other, 'Puesto 9 de la feria', '2026-03-21');
    await spend(other, 'Sillas', '2026-03-06');
    await spend(other, 'Toldo 6', '2026-03-22');

    // La cuenta, la persona y la categoría existen: el número es suyo y queda el mes.
    for (const text of ['Caja 7 marzo', 'caja 7 de marzo', 'Tienda 31 marzo', 'ruta 4 marzo']) expect(await count('iglesia', text), text).toBe(1);
    expect(await count('iglesia', 'Caja 7 marzo 2025')).toBe(1);
    const r = await find('iglesia', 'Caja 7 marzo');
    expect(moves(r).map((h) => [h.account, h.date])).toEqual([['Caja 7', '2026-03-15']]);
    expect(r.pieces.map((p) => [p.type, p.raw])).toEqual([['word', 'Caja 7'], ['date', 'marzo']]);
    expect(r.capture).toBeNull();
    // Nada se llama así: con la fecha no hay nada y sin ella sí.
    expect(await count('iglesia', 'puesto 9 marzo')).toBe(1);
    expect(moves(await find('iglesia', 'puesto 9 marzo')).map((h) => h.date)).toEqual(['2026-03-21']);
    // Nada se llama así y la fecha sí da algo: es la fecha.
    expect(moves(await find('iglesia', 'sillas 6 marzo')).map((h) => h.date)).toEqual(['2026-03-06']);
    expect((await find('iglesia', 'toldo 6 marzo')).pieces.map((p) => p.raw)).toEqual(['toldo 6', 'marzo']);
    // Sin nada de ninguna de las dos formas, se sigue leyendo la fecha.
    expect((await find('iglesia', 'zapatos 6 marzo')).pieces.map((p) => p.type)).toEqual(['word', 'date']);
  });

  it('solo signos no es todo el libro, y un texto pegado entero no rompe', async () => {
    const total = await count('colmado', '');
    for (const text of ['-', '(', '...', '$', '""']) expect(await count('colmado', text), text).toBeLessThan(total / 2);
    expect(await count('colmado', '– hielo')).toBe(await count('colmado', 'hielo'));
    await expect(find('colmado', 'palabra '.repeat(1000))).resolves.toMatchObject({ groups: [] });
    await expect(find('colmado', 'a'.repeat(5000))).resolves.toMatchObject({ groups: [] });
  });

  it('una cotización se encuentra diciéndolo', async () => {
    const r = await find('despacho', 'cotización');
    expect(group(r, 'invoice')?.total).toBe(2);
  });

  it('una transferencia sola son dos en la lista y una fila aquí', async () => {
    const [a, b] = (await t.cuadra.accounts.list(ws.iglesia)).map((x) => x.id);
    await t.cuadra.transactions.createTransfer({ fromAccountId: a!, toAccountId: b!, amountMinor: 5_000, date: '2026-12-20', description: 'Traspaso Quisqueya' });
    expect(group(await find('iglesia', 'quisqueya'), 'transaction')).toMatchObject({ total: 2, folded: 1 });
  });

  it('de una persona sin nada pendiente, lo que más se hace con ella al contado; de un fijo, cuándo toca y si cambia', async () => {
    const one = async (book: Book, text: string, kind: SearchKind) => {
      const r = await find(book, text);
      return r.best?.kind === kind ? r.best : group(r, kind)?.hits[0];
    };
    expect(await one('colmado', 'panaderia el buen trigo', 'contact')).toMatchObject({ side: null, usual: 'expense' });
    expect(await one('colmado', 'doña carmen', 'contact')).toMatchObject({ side: 'owed', usual: null });
    const water = await one('colmado', 'recogida de basura', 'schedule');
    expect(water).toMatchObject({ estimate: true, date: expect.stringMatching(/^2026-12-/) });
  });

  it('«este mes» escrito es el «Este mes» del espacio', async () => {
    await t.cuadra.settings.setWs(ws.colmado, 'period.monthStart', 15);
    const period = (await t.cuadra.queries.listTransactions(ws.colmado, { filter: { period: { preset: 'this_month' } } })).totals.count;
    expect(await count('colmado', 'este mes')).toBe(period);
    expect(group(await find('colmado', 'este mes'), 'transaction')?.total).toBe(period);
    await t.cuadra.settings.setWs(ws.colmado, 'period.monthStart', 1);
  });
});

describe('las veces que algo se llamó igual', () => {
  it('solo las que se llaman justo así, de su tipo, alrededor del día o las últimas', async () => {
    const account = (await t.cuadra.accounts.list(ws.iglesia))[0]!.id;
    const add = (date: string, description: string, kind: 'income' | 'expense' = 'expense', notes = '') =>
      t.cuadra.transactions.create({ accountId: account, kind, amountMinor: 100, date, description, notes });
    await add('2026-01-05', 'Alquiler Mirador');
    await add('2026-02-05', 'Alquiler Mirador', 'expense', 'pagado tarde');
    await add('2026-03-05', 'ALQUILER MIRADOR');
    await add('2026-03-06', 'Alquiler Mirador del norte');
    await add('2026-03-07', 'Alquiler Mirador', 'income');
    const days = async (day: string | null) => (await t.cuadra.search.namesakes(ws.iglesia, { name: 'Alquiler Mirador', kind: 'expense', day })).map((r) => r.date).sort();
    expect(await days(null)).toEqual(['2026-01-05', '2026-02-05', '2026-03-05']);
    expect(await days('2026-02-05')).toEqual(['2026-01-05', '2026-02-05', '2026-03-05']);
  });
});

describe('cuando no hay nada', () => {
  it('ofrece lo mismo sin el trozo que sobra: primero la fecha', async () => {
    const r = await find('colmado', 'hielo año 2019');
    expect(r.groups).toEqual([]);
    expect(r.without).toMatchObject({ piece: { type: 'date', raw: 'año 2019' }, text: 'hielo' });
    expect(r.without!.total).toBeGreaterThan(0);
  });

  it('luego el monto o la palabra, y si no queda nada, nada', async () => {
    expect((await find('colmado', 'hielo 999999999')).without).toMatchObject({ piece: { type: 'word' }, text: 'hielo' });
    expect((await find('colmado', 'zzzz yyyy')).without).toBeNull();
    expect((await find('colmado', 'hielo 7777771')).without).toMatchObject({ piece: { type: 'amount' }, text: 'hielo' });
    expect((await find('colmado', 'zzzz')).without).toBeNull();
    // Con tres: si sobra uno solo, sale; si sobran dos, ninguna prueba da nada.
    expect((await find('colmado', 'hielo enero zzzz')).without).toMatchObject({ piece: { raw: 'zzzz' }, text: 'hielo enero' });
    expect((await find('colmado', 'hielo zzzz yyyy')).without).toBeNull();
  });

  it('lo que se lee como un movimiento se puede anotar', async () => {
    expect((await find('colmado', '350 de hielo')).capture).toBe('350 de hielo');
    expect((await find('colmado', '350')).capture).toBeNull();
    expect((await find('colmado', 'hielo enero')).capture).toBeNull();
  });

  it('lo anulado solo sale si no hay otra cosa, y lo dice', async () => {
    const accountId = (await t.cuadra.accounts.list(ws.colmado))[0]!.id;
    const one = async (description: string) => (await t.cuadra.transactions.create({ accountId, kind: 'expense', amountMinor: 12_300, date: '2026-12-20', description })).value.id;
    const gone = await one('Quisqueya anulada');
    await t.cuadra.transactions.void(gone, 'me equivoqué');
    expect(moves(await find('colmado', 'quisqueya'))).toMatchObject([{ state: 'voided' }]);
    await one('Quisqueya buena');
    expect(moves(await find('colmado', 'quisqueya'))).toMatchObject([{ state: 'active', title: 'Quisqueya buena' }]);
  });

  it('lo que se crea o se cambia sale al volver a buscar', async () => {
    const contactField = (await t.cuadra.fields.list(ws.colmado)).find((f) => f.role === 'contact')!;
    const option = (await t.cuadra.fields.addOption(contactField.id, { label: 'Ramona Peralta' })).value;
    expect((await find('colmado', 'ramona peralta')).best).toMatchObject({ kind: 'contact', id: option.id });
    await t.cuadra.fields.updateOption(option.id, { label: 'Ramona Almonte' });
    expect((await find('colmado', 'ramona almonte')).best).toMatchObject({ id: option.id });
    expect((await find('colmado', 'ramona peralta')).best).toBeNull();
  });
});

describe('las cifras', () => {
  it('lo que una persona debe es lo de Personas', async () => {
    const r = await find('colmado', 'doña carmen');
    const people = await t.cuadra.contacts.list(ws.colmado, { text: 'doña carmen' });
    expect(r.best).toMatchObject({ kind: 'contact', side: 'owed', owedMinor: people.items[0]!.owedMinor, amountMinor: people.items[0]!.owedMinor });
  });

  it('de cada persona se dice un lado, y es el de su cifra', async () => {
    const people = (await t.cuadra.contacts.list(ws.colmado)).items;
    const hits = (await t.cuadra.search.lookup(ws.colmado, people.map((p) => ({ kind: 'contact' as const, id: p.id })))).flatMap((h) => (h.kind === 'contact' ? [h] : []));
    const said = Object.fromEntries(hits.map((h) => [h.id, [h.side, h.amountMinor]]));
    for (const p of people) expect(said[p.id], p.name).toEqual(p.owedMinor > 0 ? ['owed', p.owedMinor] : p.oweMinor > 0 ? ['owe', p.oweMinor] : [null, null]);
    expect(new Set(hits.map((h) => h.side)).size).toBeGreaterThan(1);
  });

  it('una factura se encuentra por su número y su NCF, con su estado y lo que falta', async () => {
    const list = await t.cuadra.invoices.list(ws.despacho);
    const invoice = list.items.find((i) => i.fiscalNumber === 'B0100009007')!;
    for (const text of ['B0100009007', '9007', `factura ${invoice.number}`]) {
      const [first] = group(await find('despacho', text), 'invoice')!.hits;
      expect(first, text).toMatchObject({ id: invoice.id, pendingMinor: invoice.pendingMinor, invoiceState: invoice.state, amountMinor: invoice.totalMinor });
    }
  });

  it('el saldo de una cuenta es el de sus saldos', async () => {
    const r = await find('colmado', 'banco');
    const { byAccount } = await t.cuadra.queries.balances(ws.colmado);
    expect(r.best!.amountMinor).toBe(byAccount[r.best!.id]);
  });
});

describe('lo último abierto y lo que más se mueve', () => {
  it('lookup devuelve las cosas en el orden pedido, como están ahora, sin las que no son de aquí', async () => {
    const person = (await find('colmado', 'doña carmen')).best!;
    const move = moves(await find('colmado', 'hielo'))[0]!;
    const other = (await find('personal', 'freddy')).best!;
    const got = await t.cuadra.search.lookup(ws.colmado, [
      { kind: 'transaction', id: move.id },
      { kind: 'contact', id: other.id },
      { kind: 'contact', id: person.id },
    ]);
    expect(got.map((h) => h.id)).toEqual([move.id, person.id]);
  });

  it('frequent trae personas y cuentas del espacio', async () => {
    const got = await t.cuadra.search.frequent(ws.colmado);
    expect(got.filter((h) => h.kind === 'contact').length).toBeGreaterThan(0);
    expect(got.filter((h) => h.kind === 'account').map((h) => h.title)).toContain('Caja');
  });
});
