// La devolución, con dos bases de verdad: el contador corrige en la suya y el cliente decide en la otra. Hay una
// prueba por situación de la especificación, y al final las dos cadenas tienen que verificar.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewFile } from '../review/types';
import { codeOf, countRows } from './movements.testkit';
import { twoBooks, type TwoBooks } from './reviews.testkit';

let b: TwoBooks;
beforeEach(async () => {
  b = await twoBooks();
  await b.send();
});
afterEach(() => b.close());

const office = () => b.office.cuadra;
const client = () => b.client.cuadra;
const classify = (id: string, label: string) => office().transactions.update(id, { values: b.cat(label) });
const both = async () => expect([(await b.verify(b.client)).ok, (await b.verify(b.office)).ok]).toEqual([true, true]);
/** Asiento de ajuste corriente: depreciación contra su cuenta acumulada. */
async function depreciation(who = office(), codes: [string, string] | null = null) {
  const { accounts } = await who.books.catalog(b.ws);
  const pick = (cls: string, code?: string) => accounts.find((a) => a.postable && a.class === cls && (code === undefined || a.code === code))!.id;
  return who.books.adjust({
    workspaceId: b.ws, date: '2026-06-30', memo: 'Depreciación de junio',
    lines: [{ ledgerAccountId: pick('expense', codes?.[0]), debitMinor: 15_000, note: 'Nevera' }, { ledgerAccountId: pick('liability', codes?.[1]), creditMinor: 15_000 }],
  });
}

describe('el cliente abre la devolución', () => {
  it('ve cada propuesta con su antes y su después, y aplica todas en una sola acción', async () => {
    await classify(b.tx.luz, 'Luz');
    await office().transactions.update(b.tx.agua, { description: 'CAASD de junio', values: b.cat('Agua') });
    await office().transactions.void(b.tx.raro, 'Repetido');
    const added = (await office().transactions.create({ accountId: b.cash, kind: 'expense', amountMinor: 12_000, date: '2026-06-20', description: 'Hielo', values: b.cat('Varios') })).value.id;
    const moved = (await office().transactions.createTransfer({ fromAccountId: b.bank, toAccountId: b.cash, amountMinor: 80_000, date: '2026-06-21', description: 'Para la caja' })).value;
    const entry = (await depreciation()).value;

    const seen = await b.giveBack();
    expect(seen).toMatchObject({ workspaceName: 'Colmado Ejemplo', appliedAt: null, file: { from: 'Ana Contadora', period: '2026-06' } });
    expect(seen.proposals.every((p) => p.state === 'ready')).toBe(true);
    expect(seen.proposals.map((p) => p.op).sort()).toEqual(['add', 'add', 'classify', 'classify', 'journal', 'note', 'void']);
    expect(seen.proposals.find((p) => p.movement?.id === b.tx.luz)).toMatchObject({
      movement: { description: 'Pago Edesur', amountMinor: 320_000 }, lines: [{ path: `field:${b.category}`, old: b.opt('Varios'), new: b.opt('Luz') }],
    });
    expect(seen.proposals.find((p) => p.op === 'journal')!.entry).toMatchObject({ id: entry.id, memo: 'Depreciación de junio', totalMinor: 15_000, lines: [{ note: 'Nevera' }, {}] });

    const log = await countRows(b.client.driver, 'audit_log');
    const done = await client().reviews.apply(seen.file);
    expect(done.value).toEqual({ applied: 7, rejected: 0, clashes: 0, blocked: 0, questions: 0 });
    expect(await countRows(b.client.driver, 'audit_log')).toBe(log + 1);

    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Luz');
    expect(await client().transactions.get(b.tx.agua)).toMatchObject({ description: 'CAASD de junio' });
    expect(await client().transactions.get(b.tx.raro)).toMatchObject({ status: 'voided', voidReason: 'Repetido' });
    // Lo nuevo entra con el id que tenía en la copia, y con el número que le toca aquí.
    expect(await client().transactions.get(added)).toMatchObject({ amountMinor: 12_000, accountId: b.cash });
    expect((await client().transactions.get(moved.out.id)).counterpart).toMatchObject({ transactionId: moved.in.id });
    expect(await client().books.adjustment(entry.id)).toMatchObject({ number: 1, totalMinor: 15_000, memo: 'Depreciación de junio' });
    // El historial dice que vino del contador.
    expect((await client().transactions.history(b.tx.luz))[0]).toMatchObject({ action: 'review_apply', params: { from: 'Ana Contadora' } });
    await both();
  });

  it('los saldos quedan iguales en los dos libros cuando se acepta todo', async () => {
    await office().transactions.void(b.tx.raro, 'Repetido');
    await office().transactions.create({ accountId: b.bank, kind: 'income', amountMinor: 5_500, date: '2026-06-22', description: 'Interés' });
    await client().reviews.apply((await b.giveBack()).file);
    const balance = async (w: ReturnType<typeof client>) => (await w.accounts.list(b.ws)).map((a) => [a.name, a.balanceMinor]);
    expect(await balance(client())).toEqual(await balance(office()));
  });

  it('lo que el contador pasó a otra cuenta llega enlazado: el primero no vuelve con el nuevo vivo', async () => {
    const now = (await office().transactions.moveToAccount(b.tx.raro, b.cash)).value.id;
    const seen = await b.giveBack();
    await client().reviews.apply(seen.file);
    expect(await codeOf(client().transactions.restore(b.tx.raro))).toBe('movement_moved');
    await client().transactions.void(now, 'No era');
    await client().transactions.restore(b.tx.raro);
    expect(await codeOf(client().transactions.restore(now))).toBe('movement_moved');
    await both();
  });

  it('un pase a un movimiento de otro libro no se enlaza, ni lo delata', async () => {
    const c = client();
    const casa = (await c.workspaces.create({ name: 'Casa', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
    const own = (await c.accounts.create({ workspaceId: casa, name: 'Ahorro secreto', type: 'bank' })).value.id;
    const alien = (await c.transactions.create({ accountId: own, kind: 'income', amountMinor: 5_000, date: '2026-06-10', description: 'Mío' })).value.id;
    await office().transactions.void(b.tx.raro, 'Repetido');
    await office().transactions.void(b.tx.agua, 'No era');
    const { file } = await b.giveBack();
    const to: Record<string, string> = { [b.tx.raro]: alien, [b.tx.agua]: `${alien.slice(0, -4)}0000` };
    await c.reviews.apply({ ...file, ops: file.ops.map((o) => (o.op === 'void' ? { ...o, movedTo: to[o.transactionId]! } : o)) });
    expect(await countRows(b.client.driver, 'audit_log_changes', "path IN ('moved_to', 'moved_from')")).toBe(0);
    for (const id of [b.tx.raro, b.tx.agua]) {
      await c.transactions.restore(id);
      expect((await c.transactions.get(id)).status).toBe('active');
    }
    expect(await c.transactions.history(alien)).toHaveLength(1);
    await both();
  });

  it('si del pase solo acepta la anulación, el primero vuelve', async () => {
    await office().transactions.moveToAccount(b.tx.raro, b.cash);
    const seen = await b.giveBack();
    await client().reviews.apply(seen.file, { reject: [seen.proposals.find((p) => p.op === 'add')!.index] });
    await client().transactions.restore(b.tx.raro);
    expect((await client().transactions.get(b.tx.raro)).status).toBe('active');
    await both();
  });

  it('una a una: lo rechazado no entra y queda contado', async () => {
    await classify(b.tx.luz, 'Luz');
    await classify(b.tx.agua, 'Agua');
    const seen = await b.giveBack();
    const luz = seen.proposals.find((p) => p.movement?.id === b.tx.luz)!.index;
    expect((await client().reviews.apply(seen.file, { reject: [luz] })).value).toMatchObject({ applied: 1, rejected: 1 });
    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Varios');
    expect(await b.labelOf(b.client, b.tx.agua)).toBe('Agua');
    await both();
  });

  it('rechazarlo todo también cuenta como contestado', async () => {
    await classify(b.tx.luz, 'Luz');
    const seen = await b.giveBack();
    expect((await client().reviews.apply(seen.file, { reject: seen.proposals.map((p) => p.index) })).value).toMatchObject({ applied: 0, rejected: 1 });
    expect((await client().reviews.read(JSON.stringify(seen.file))).appliedAt).not.toBeNull();
    await both();
  });
});

describe('el cliente siguió trabajando', () => {
  it('lo que él tocó después choca: se enseñan los dos valores y no se aplica solo', async () => {
    await classify(b.tx.luz, 'Luz');
    await classify(b.tx.agua, 'Agua');
    await client().transactions.update(b.tx.luz, { values: b.cat('Agua') });
    const seen = await b.giveBack();
    expect(seen.proposals.find((p) => p.movement?.id === b.tx.luz)).toMatchObject({ state: 'conflict', lines: [{ old: b.opt('Agua'), new: b.opt('Luz') }] });
    expect((await client().reviews.apply(seen.file)).value).toMatchObject({ applied: 1, clashes: 1 });
    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Agua');
    await both();
  });

  it('si decide quedarse con lo del contador, entra', async () => {
    await classify(b.tx.luz, 'Luz');
    await client().transactions.update(b.tx.luz, { values: b.cat('Agua') });
    const seen = await b.giveBack();
    expect((await client().reviews.apply(seen.file, { take: [0] })).value).toMatchObject({ applied: 1, clashes: 0 });
    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Luz');
  });

  it('anotar cosas nuevas no estorba, y lo que ya dice lo mismo no se repite', async () => {
    await classify(b.tx.luz, 'Luz');
    await client().transactions.create({ accountId: b.bank, kind: 'expense', amountMinor: 100, date: '2026-06-25', description: 'Café' });
    await client().transactions.update(b.tx.luz, { values: b.cat('Luz') });
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([{ state: 'already' }]);
    expect((await client().reviews.apply(seen.file)).value).toMatchObject({ applied: 0, clashes: 0, blocked: 0 });
  });

  it('en un mes que ya cerró no se aplica y se dice cuál', async () => {
    await classify(b.tx.mayo, 'Luz');
    await classify(b.tx.luz, 'Luz');
    await client().closings.close(b.ws, { throughDate: '2026-05-31' });
    const seen = await b.giveBack();
    expect(seen.proposals.find((p) => p.movement?.id === b.tx.mayo)).toMatchObject({ state: 'blocked', reason: 'period_closed' });
    // Ni pidiéndolo.
    const index = seen.proposals.find((p) => p.movement?.id === b.tx.mayo)!.index;
    expect((await client().reviews.apply(seen.file, { take: [index] })).value).toMatchObject({ applied: 1, blocked: 1 });
    expect(await b.labelOf(b.client, b.tx.mayo)).toBe('Varios');
    await both();
  });

  it('anular lo que ya está conciliado no se puede', async () => {
    await office().transactions.void(b.tx.luz, 'Repetido');
    const at = '2026-06-10T00:00:00.000Z';
    const statement = b.client.ids.next();
    await b.client.driver.run(
      "INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, created_at, updated_at) VALUES (?, ?, ?, 'manual', '2026-06-30', 0, ?, ?)", [statement, b.ws, b.bank, at, at]);
    await b.client.driver.run('INSERT INTO statement_items (transaction_id, statement_id, created_at) VALUES (?, ?, ?)', [b.tx.luz, statement, at]);
    await b.client.driver.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = ?", [at, statement]);
    expect((await b.giveBack()).proposals).toMatchObject([{ op: 'void', state: 'blocked', reason: 'movement_reconciled' }]);
  });
});

describe('el archivo', () => {
  it('de otro libro, o de un libro que el cliente no tiene, no se aplica', async () => {
    await classify(b.tx.luz, 'Luz');
    const { file } = await b.giveBack();
    expect(await codeOf(client().reviews.read(JSON.stringify({ ...file, base: { ...file.base, hash: 'a'.repeat(64) } })))).toBe('review_other_book');
    expect(await codeOf(client().reviews.read(JSON.stringify({ ...file, workspaceId: b.client.ids.next() })))).toBe('review_other_book');
    // En el equipo del contador tampoco: su copia no es el libro.
    expect(await codeOf(office().reviews.read(JSON.stringify(file)))).toBe('review_not_yours');
  });

  it('dos veces, reconoce que ya se aplicó y cuándo', async () => {
    await classify(b.tx.luz, 'Luz');
    const { file } = await b.giveBack();
    await client().reviews.apply(file);
    const at = (await client().reviews.read(JSON.stringify(file))).appliedAt;
    expect(at).toBeTypeOf('string');
    const error = await client().reviews.apply(file).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'review_applied', details: { at } });
    await both();
  });

  it('una segunda devolución del mismo libro trae todo, y lo aceptado antes sale como hecho', async () => {
    await classify(b.tx.luz, 'Luz');
    await client().reviews.apply((await b.giveBack()).file);
    await classify(b.tx.agua, 'Agua');
    const second = await b.giveBack();
    expect(second.proposals.map((p) => p.state).sort()).toEqual(['already', 'ready']);
    expect((await client().reviews.apply(second.file)).value).toMatchObject({ applied: 1, clashes: 0 });
    // Y corregir encima de lo ya aceptado no choca: el último cambio del movimiento fue del propio contador.
    await classify(b.tx.luz, 'Varios');
    await classify(b.tx.agua, 'Varios');
    expect((await b.giveBack()).proposals.map((p) => p.state)).toEqual(['ready']);
    await both();
  });

  it('con contraseña va cifrado: no se lee nada sin ella', async () => {
    await classify(b.tx.luz, 'Luz');
    const { text, encrypted } = await office().reviews.export(b.ws, { from: 'Ana', period: '2026-06', password: 'clave de prueba' });
    expect([encrypted, text.includes('Ana'), await client().reviews.kindOf(text)]).toEqual([true, false, 'locked']);
    expect(await codeOf(client().reviews.read(text))).toBe('password_required');
    expect(await codeOf(client().reviews.read(text, { password: 'otra' }))).not.toBeNull();
    expect((await client().reviews.read(text, { password: 'clave de prueba' })).proposals).toHaveLength(1);
    expect(await client().reviews.kindOf(text, { password: 'clave de prueba' })).toBe('review');
  });

  it('sin cambios no hay nada que devolver', async () => {
    expect(await codeOf(b.giveBack())).toBe('review_empty');
  });
});

describe('categorías y cuentas del contador que el cliente no tiene', () => {
  it('una categoría nueva se crea solo si se acepta algo que la usa', async () => {
    const option = (await office().fields.addOption(b.category, { label: 'Internet', appliesTo: 'out' })).value;
    await office().transactions.update(b.tx.agua, { values: { [b.category]: { type: 'list', optionId: option.id } } });
    const seen = await b.giveBack();
    expect(seen.proposals[0]!.lines[0]).toMatchObject({ label: 'Internet' });
    const options = async () => (await client().fields.list(b.ws)).find((f) => f.id === b.category)!.options.map((o) => o.label);
    expect(await options()).not.toContain('Internet');
    await client().reviews.apply(seen.file);
    expect(await options()).toContain('Internet');
    expect(await b.labelOf(b.client, b.tx.agua)).toBe('Internet');
    await both();
  });

  it('si el cliente ya creó una que se llama igual, se usa la suya', async () => {
    const option = (await office().fields.addOption(b.category, { label: 'Internet' })).value;
    const own = (await client().fields.addOption(b.category, { label: 'INTERNET ' })).value;
    await office().transactions.update(b.tx.agua, { values: { [b.category]: { type: 'list', optionId: option.id } } });
    await client().reviews.apply((await b.giveBack()).file);
    expect((await client().transactions.get(b.tx.agua)).values[b.category]).toEqual({ type: 'list', optionId: own.id });
  });

  it('un asiento sobre una cuenta que creó el contador trae la cuenta', async () => {
    await office().books.createAccount({ workspaceId: b.ws, class: 'expense', name: 'Gasto por depreciación', code: '6.9.7' });
    const entry = (await depreciation(office(), ['6.9.7', (await office().books.catalog(b.ws)).accounts.find((a) => a.postable && a.class === 'liability')!.code])).value;
    await client().reviews.apply((await b.giveBack()).file);
    expect((await client().books.adjustment(entry.id)).lines[0]).toMatchObject({ code: '6.9.7', name: 'Gasto por depreciación', debitMinor: 15_000 });
    await both();
  });

  it('el asiento toma el número que sigue en el libro del cliente', async () => {
    await depreciation(client());
    await depreciation();
    await client().reviews.apply((await b.giveBack()).file);
    expect((await client().books.adjustments(b.ws)).map((a) => a.number)).toEqual([2, 1]);
    await both();
  });
});

describe('impuestos que pone el contador', () => {
  let itbis: string;
  let isr: string;
  /** Los dos libros llevan impuestos, y son los mismos. */
  beforeEach(async () => {
    const taxes = (await client().taxes.enable(b.ws)).value;
    itbis = taxes.find((x) => x.key === 'itbis_18')!.id;
    isr = taxes.find((x) => x.key === 'ret_isr_10' || x.key === 'ret_isr_15')!.id;
    await b.send();
  });
  const add = async (taxes?: Array<{ taxId: string; baseMinor?: number; amountMinor?: number }>) =>
    (await office().transactions.create({ accountId: b.cash, kind: 'expense', amountMinor: 11_800, date: '2026-06-20', description: 'Hielo', ...(taxes === undefined ? {} : { taxes }) })).value;

  it('en uno nuevo viajan con él', async () => {
    const made = await add([{ taxId: itbis }]);
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([{ op: 'add', state: 'ready', lines: [{ path: `tax:${itbis}`, name: 'ITBIS 18 %', old: null, new: { type: 'tax', baseMinor: 10_000, amountMinor: 1_800 } }] }]);
    await client().reviews.apply(seen.file);
    expect((await client().transactions.get(made.id)).taxes).toEqual([{ taxId: itbis, baseMinor: 10_000, amountMinor: 1_800 }]);
    await both();
  });

  it('en uno que ya existía son una propuesta suya: ponerlos, corregirlos y quitarlos', async () => {
    await client().transactions.update(b.tx.agua, { taxes: [{ taxId: itbis }] });
    await client().transactions.update(b.tx.raro, { taxes: [{ taxId: itbis }] });
    await b.send();
    await office().transactions.update(b.tx.luz, { taxes: [{ taxId: itbis }], values: b.cat('Luz') });
    await office().transactions.update(b.tx.agua, { taxes: [{ taxId: itbis, amountMinor: 5_000 }] });
    await office().transactions.update(b.tx.raro, { taxes: [] });

    const seen = await b.giveBack();
    const of = (id: string) => seen.proposals.filter((p) => p.movement?.id === id);
    expect(of(b.tx.luz)).toMatchObject([{ op: 'classify' }, { op: 'taxes', state: 'ready', lines: [{ path: `tax:${itbis}`, name: 'ITBIS 18 %', old: null, new: { baseMinor: 271_186, amountMinor: 48_814 } }] }]);
    expect(of(b.tx.agua)).toMatchObject([{ op: 'taxes', lines: [{ old: { amountMinor: 6_864 }, new: { amountMinor: 5_000 } }] }]);
    expect(of(b.tx.raro)).toMatchObject([{ op: 'taxes', lines: [{ old: { type: 'tax' }, new: null }] }]);

    // La categoría se puede aceptar sin los impuestos.
    await client().reviews.apply(seen.file, { reject: [of(b.tx.raro)[0]!.index] });
    for (const id of [b.tx.luz, b.tx.agua]) expect((await client().transactions.get(id)).taxes).toEqual((await office().transactions.get(id)).taxes);
    expect((await client().transactions.get(b.tx.raro)).taxes).toHaveLength(1);
    await both();
    // Lo aceptado sale como hecho la próxima vez, y con el libro nuevo no queda nada pendiente de eso.
    expect((await b.giveBack()).proposals.map((p) => p.state).sort()).toEqual(['already', 'already', 'already', 'ready']);
  });

  it('una retención también, y el abono de una deuda cuenta lo retenido', async () => {
    const debt = (await client().debts.create({ workspaceId: b.ws, side: 'owe', name: 'Taller', initial: { amountMinor: 100_000, date: '2026-06-01' } })).value;
    const paid = (await client().transactions.create({ accountId: b.bank, kind: 'expense', amountMinor: 85_000, date: '2026-06-10', description: 'Pago al taller' })).value.id;
    await client().debts.addPayment(debt.id, { transactionId: paid } as never);
    await b.send();
    await office().transactions.update(paid, { taxes: [{ taxId: isr }] });
    const { file } = await b.giveBack();
    await client().reviews.apply(file);
    const balance = async (who: ReturnType<typeof client>) => (await who.debts.get(debt.id)).balanceMinor;
    expect(await balance(client())).toBe(await balance(office()));
    expect(await balance(client())).toBeLessThan(15_000);
    await both();
  });

  it('chocan y se bloquean como lo demás', async () => {
    await office().transactions.update(b.tx.luz, { taxes: [{ taxId: itbis }] });
    await office().transactions.update(b.tx.mayo, { taxes: [{ taxId: itbis }] });
    await client().transactions.update(b.tx.luz, { amountMinor: 330_000 });
    await client().closings.close(b.ws, { throughDate: '2026-05-31' });
    const seen = await b.giveBack();
    expect(seen.proposals.find((p) => p.movement?.id === b.tx.luz)).toMatchObject({ state: 'conflict' });
    expect(seen.proposals.find((p) => p.movement?.id === b.tx.mayo)).toMatchObject({ state: 'blocked', reason: 'period_closed' });
  });

  it('un impuesto que el cliente no tiene se dice por su nombre y no se aplica; el de su juego se reconoce', async () => {
    const own = (await office().taxes.create({ workspaceId: b.ws, name: 'Propina legal', kind: 'vat', rateBp: 1_000 })).value.id;
    await office().transactions.update(b.tx.luz, { taxes: [{ taxId: own }] });
    const made = await add([{ taxId: own }]);
    const seen = await b.giveBack();
    expect(seen.proposals).toHaveLength(2);
    for (const p of seen.proposals) expect(p).toMatchObject({ state: 'blocked', reason: 'tax_not_applicable', details: { reason: 'unknown' }, lines: [{ name: 'Propina legal' }] });
    expect((await client().reviews.apply(seen.file)).value).toMatchObject({ applied: 0, blocked: 2 });
    expect(await codeOf(client().transactions.get(made.id))).toBe('not_found');
    await both();
  });

  it('si cada uno activó los impuestos por su lado, son los mismos', async () => {
    const two = await twoBooks();
    try {
      await two.send();
      const theirs = (await two.office.cuadra.taxes.enable(two.ws)).value.find((x) => x.key === 'itbis_18')!.id;
      await two.office.cuadra.transactions.update(two.tx.luz, { taxes: [{ taxId: theirs }] });
      expect((await two.giveBack()).proposals[0]).toMatchObject({ state: 'blocked', details: { reason: 'unknown' } });
      const mine = (await two.client.cuadra.taxes.enable(two.ws)).value.find((x) => x.key === 'itbis_18')!.id;
      const seen = await two.giveBack();
      expect(seen.proposals[0]).toMatchObject({ state: 'ready', lines: [{ path: `tax:${mine}` }] });
      await two.client.cuadra.reviews.apply(seen.file);
      expect((await two.client.cuadra.transactions.get(two.tx.luz)).taxes).toMatchObject([{ taxId: mine, amountMinor: 48_814 }]);
      expect((await two.verify(two.client)).ok).toBe(true);
    } finally {
      await two.close();
    }
  });

  it('con otro monto en la copia no viajan: se dice', async () => {
    await office().transactions.update(b.tx.luz, { amountMinor: 118_000, taxes: [{ taxId: itbis }] });
    expect((await office().reviews.draft(b.ws)).left).toMatchObject([{ what: 'amount', count: 1 }, { what: 'taxes', count: 1, transactionIds: [b.tx.luz] }]);
  });
});

describe('compras divididas en la copia', () => {
  const total = async (who: ReturnType<typeof client>) => (await who.accounts.list(b.ws)).reduce((sum, a) => sum + a.balanceMinor, 0);
  const halves = (aMinor: number, bMinor: number) => ({ parts: [{ amountMinor: aMinor, values: b.cat('Luz') }, { amountMinor: bMinor, values: b.cat('Agua') }] });

  it('dividir una del cliente no viaja a medias: se dice y su dinero no se mueve', async () => {
    const before = await total(client());
    await office().transactions.split(b.tx.raro, halves(300_000, 150_000));
    await classify(b.tx.luz, 'Luz');
    const { left } = await office().reviews.draft(b.ws);
    expect(left).toMatchObject([{ what: 'split', count: 1 }]);
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([{ op: 'classify', movement: { id: b.tx.luz } }]);
    await client().reviews.apply(seen.file);
    expect(await total(client())).toBe(before);
    expect(await total(client())).toBe(await total(office()));
    await both();
  });

  it('cambiar o juntar una que el cliente ya tenía dividida, tampoco', async () => {
    const [head, other] = (await client().transactions.split(b.tx.raro, halves(300_000, 150_000))).value.parts;
    await b.send();
    const before = await total(client());
    await office().transactions.split(head!.id, { parts: [{ id: head!.id, amountMinor: 200_000 }, { id: other!.id, amountMinor: 150_000 }, { amountMinor: 100_000 }] });
    expect((await office().reviews.draft(b.ws))).toMatchObject({ proposals: [], left: [{ what: 'split', count: 1 }] });
    await office().transactions.unsplit(head!.id);
    expect((await office().reviews.draft(b.ws))).toMatchObject({ proposals: [], left: [{ what: 'split', count: 1 }] });
    await classify(b.tx.luz, 'Luz');
    await client().reviews.apply((await b.giveBack()).file);
    expect(await total(client())).toBe(before);
    await both();
  });

  it('dividida y vuelta a juntar no cambió: lo demás de ese movimiento sí viaja', async () => {
    await office().transactions.split(b.tx.raro, halves(300_000, 150_000));
    await office().transactions.unsplit(b.tx.raro);
    await classify(b.tx.raro, 'Agua');
    const { proposals, left } = await office().reviews.draft(b.ws);
    expect(proposals).toMatchObject([{ op: 'classify', movement: { id: b.tx.raro } }]);
    expect(left).toEqual([]);
  });

  it('en una dividida que nadie repartió de nuevo se puede corregir una parte', async () => {
    const [, other] = (await client().transactions.split(b.tx.raro, halves(300_000, 150_000))).value.parts;
    await b.send();
    await classify(other!.id, 'Varios');
    expect(await office().reviews.draft(b.ws)).toMatchObject({ proposals: [{ op: 'classify', movement: { id: other!.id } }], left: [] });
  });

  it('una compra nueva que nació dividida llega entera, y repartirla después de aceptada ya no', async () => {
    const made = (await office().transactions.createSplit({ accountId: b.cash, kind: 'expense', amountMinor: 140_000, date: '2026-06-08', description: 'Ferretería', ...halves(100_000, 40_000) })).value;
    await office().transactions.split(made.parts[0]!.id, { parts: made.parts.map((p, i) => ({ id: p.id, amountMinor: i === 0 ? 90_000 : 50_000 })) });
    const seen = await b.giveBack();
    expect(seen.proposals.map((p) => [p.op, p.movement?.amountMinor]).sort()).toEqual([['add', 50_000], ['add', 90_000]]);
    expect((await office().reviews.draft(b.ws)).left).toEqual([]);
    const before = await total(client());
    await client().reviews.apply(seen.file);
    expect(await total(client())).toBe(before - 140_000);
    expect(await total(client())).toBe(await total(office()));
    await both();

    // El contador reparte de nuevo sobre lo que el cliente ya aceptó, y abre un libro más nuevo: no se cuela nada.
    await office().transactions.split(made.parts[0]!.id, { parts: made.parts.map((p) => ({ id: p.id, amountMinor: 70_000 })) });
    const check = await office().reviews.checkBook(await b.book());
    expect(check).toMatchObject({ status: 'newer', pending: 0, lost: [{ what: 'split', count: 1 }] });
    await b.send();
    expect(await total(office())).toBe(await total(client()));
    await both();
  });
});

describe('comprobante, contactos y nombres que completa el contador', () => {
  it('corregir el NCF corrige también el comprobante', async () => {
    const field = (await client().fields.create({ workspaceId: b.ws, label: 'Comprobante', type: 'text', role: 'reference' })).value.id;
    await client().transactions.update(b.tx.luz, { values: { [field]: { type: 'text', value: 'B0100000001' } } });
    await b.send();
    await office().transactions.update(b.tx.luz, { values: { [field]: { type: 'text', value: 'B0100000002' } } });
    await office().transactions.update(b.tx.agua, { values: { [field]: { type: 'text', value: 'B0100000003' } } });
    await client().reviews.apply((await b.giveBack()).file);
    const papers = () =>
      b.client.driver.all('SELECT v.number, l.transaction_id AS t FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id WHERE v.voided_at IS NULL ORDER BY v.number');
    expect(await papers()).toEqual([{ number: 'B0100000002', t: b.tx.luz }, { number: 'B0100000003', t: b.tx.agua }]);
    await both();
  });

  it('la ficha de un contacto viaja como una propuesta suya', async () => {
    await office().contacts.update(b.o['Edesur']!, { name: 'Edesur Dominicana', taxId: '101010632', phone: '809-555-0101', creditDays: 30, kind: 'supplier' });
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([
      {
        op: 'option', state: 'ready', movement: null, option: { id: b.o['Edesur'], label: 'Edesur', contact: true, isNew: false },
        lines: [
          { path: 'label', old: 'Edesur', new: 'Edesur Dominicana' },
          { path: 'contact:kind', old: 'other', new: 'supplier' },
          { path: 'contact:taxId', old: null, new: '1-01-01063-2' },
          { path: 'contact:phone', old: '', new: '809-555-0101' },
          { path: 'contact:creditDays', old: null, new: { type: 'number', value: 30 } },
        ],
      },
    ]);
    expect((await client().reviews.apply(seen.file)).value).toMatchObject({ applied: 1 });
    expect(await client().contacts.get(b.o['Edesur']!)).toMatchObject({ name: 'Edesur Dominicana', taxId: { kind: 'rnc', value: '101010632' }, phone: '809-555-0101', creditDays: 30, kind: 'supplier' });
    await both();
    expect((await b.giveBack()).proposals).toMatchObject([{ op: 'option', state: 'already' }]);
  });

  it('un contacto que creó el contador llega con su ficha, aunque no lo use ningún movimiento', async () => {
    const made = (await office().contacts.create({ workspaceId: b.ws, name: 'Ferretería Ejemplo', taxId: '101010632' })).value;
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([{ op: 'option', state: 'ready', option: { label: 'Ferretería Ejemplo', contact: true, isNew: true }, lines: [{ path: 'contact:taxId', old: null, new: '1-01-01063-2' }] }]);
    await client().reviews.apply(seen.file);
    expect(await client().contacts.get(made.id)).toMatchObject({ name: 'Ferretería Ejemplo', taxId: { value: '101010632' } });
    await both();
  });

  it('una categoría que renombró cambia de nombre donde ya se usaba', async () => {
    await office().fields.updateOption(b.o['Varios']!, { label: 'Gastos menores' });
    const seen = await b.giveBack();
    expect(seen.proposals).toMatchObject([{ op: 'option', state: 'ready', option: { label: 'Varios', contact: false, fieldId: b.category }, lines: [{ path: 'label', old: 'Varios', new: 'Gastos menores' }] }]);
    await client().reviews.apply(seen.file);
    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Gastos menores');
    await both();
  });

  it('lo que el cliente cambió en lo mismo choca; un nombre o un documento que ya usa otro no entra', async () => {
    await office().contacts.update(b.o['Edesur']!, { phone: '809-555-0101' });
    await office().contacts.update(b.o['Ana']!, { taxId: '101010632' });
    await office().fields.updateOption(b.o['Varios']!, { label: 'Internet' });
    await client().contacts.update(b.o['Edesur']!, { phone: '809-555-0999' });
    await client().contacts.create({ workspaceId: b.ws, name: 'Otro', taxId: '101010632' });
    await client().fields.addOption(b.category, { label: 'internet' });
    const seen = await b.giveBack();
    const by = Object.fromEntries(seen.proposals.map((p) => [p.option!.label, p]));
    expect(by['Edesur']).toMatchObject({ state: 'conflict', lines: [{ old: '809-555-0999', new: '809-555-0101' }] });
    expect(by['Ana']).toMatchObject({ state: 'blocked', reason: 'contact_exists', details: { reason: 'same_tax_id' } });
    expect(by['Varios']).toMatchObject({ state: 'blocked', reason: 'duplicate_label' });
    // Lo que tocó en otra cosa no estorba, y si decide quedarse con lo del contador, entra.
    expect((await client().reviews.apply(seen.file, { take: [by['Edesur']!.index] })).value).toMatchObject({ applied: 1, blocked: 2 });
    expect(await client().contacts.get(b.o['Edesur']!)).toMatchObject({ phone: '809-555-0101' });
    await both();
  });

  it('con un libro más nuevo, lo que no se devolvió se vuelve a poner', async () => {
    await office().contacts.update(b.o['Edesur']!, { taxId: '101010632' });
    await client().transactions.create({ accountId: b.bank, kind: 'expense', amountMinor: 100, date: '2026-06-25', description: 'Café' });
    expect(await b.send()).toMatchObject({ status: 'newer', reapplied: 1, clashes: [], lost: [] });
    expect(await office().contacts.get(b.o['Edesur']!)).toMatchObject({ taxId: { value: '101010632' } });
    expect((await b.giveBack()).proposals).toMatchObject([{ op: 'option', state: 'ready' }]);
    await both();
  });

  it('lo que no cabe se dice con su cuenta: opciones sin usar, desactivadas o fundidas, y fotos', async () => {
    await office().fields.addOption(b.category, { label: 'Internet' });
    await office().fields.deactivateOption(b.o['Agua']!);
    await office().contacts.update(b.o['Edesur']!, { phone: '1' });
    const draft = await office().reviews.draft(b.ws);
    expect(draft.left).toEqual([{ what: 'option', count: 2, transactionIds: [] }]);
    expect(draft.proposals).toHaveLength(1);
  });
});

describe('versiones del archivo', () => {
  it('uno de los de antes se abre igual', async () => {
    const seal = (id: string) => b.office.driver.get<{ hash: string }>('SELECT s.hash FROM audit_seals s JOIN audit_chain c ON c.action_id = s.action_id WHERE s.transaction_id = ? ORDER BY c.pos DESC LIMIT 1', [id]);
    await classify(b.tx.agua, 'Agua');
    const { base, workspaceId } = (await b.giveBack()).file;
    const [luz, raro] = [(await seal(b.tx.luz))!.hash, (await seal(b.tx.raro))!.hash];
    const [added, option, question] = [b.office.ids.next(), b.office.ids.next(), b.office.ids.next()];
    // Tal como lo escribía la versión anterior: sin impuestos ni lista de impuestos.
    const old = {
      format: 'cuadra-review', formatVersion: 1, id: b.office.ids.next(), workspaceId, base, createdAt: '2026-07-02T10:00:00.000Z', period: '2026-06', from: 'Ana Contadora',
      ops: [
        { op: 'classify', transactionId: b.tx.luz, seal: luz, values: { [b.category]: { type: 'list', optionId: option } } },
        { op: 'note', transactionId: b.tx.luz, seal: luz, description: 'Edesur, junio' },
        { op: 'void', transactionId: b.tx.raro, seal: raro, reason: 'Repetido' },
        { op: 'add', id: added, draft: { amountMinor: 12_000, date: '2026-06-20', description: 'Hielo', notes: '', values: {}, accountId: b.cash, kind: 'expense' } },
      ],
      options: [{ id: option, fieldId: b.category, label: 'Energía', color: null, appliesTo: 'out' }],
      questions: [{ id: question, text: '¿Y esto?', askedAt: '2026-07-02T09:00:00.000Z', answer: null, answeredAt: null, closedAt: null, transactionIds: [b.tx.venta] }],
      closeThrough: null,
    };
    const seen = await client().reviews.read(JSON.stringify(old));
    expect(seen.proposals.map((p) => p.state)).toEqual(['ready', 'ready', 'ready', 'ready']);
    expect((await client().reviews.apply(seen.file)).value).toMatchObject({ applied: 4, questions: 1 });
    expect(await b.labelOf(b.client, b.tx.luz)).toBe('Energía');
    expect((await client().transactions.get(added)).taxes).toEqual([]);
    await both();
  });

  it('solo pide una versión nueva si lleva algo que las de antes perderían', async () => {
    await classify(b.tx.luz, 'Luz');
    const first = (await b.giveBack()).file;
    expect(first.formatVersion).toBe(1);
    expect('taxes' in JSON.parse((await office().reviews.export(b.ws, { from: 'Ana', period: '2026-06' })).text)).toBe(false);
    await office().contacts.update(b.o['Edesur']!, { phone: '1' });
    expect((await b.giveBack()).file.formatVersion).toBe(2);
  });
});

describe('preguntas', () => {
  it('llegan aunque no se acepte nada, se contestan, y la respuesta vuelve con el siguiente libro', async () => {
    await office().questions.ask({ workspaceId: b.ws, transactionIds: [b.tx.raro], text: '¿De qué fue esto?' });
    await classify(b.tx.luz, 'Luz');
    const seen = await b.giveBack();
    expect(seen.questions).toMatchObject([{ text: '¿De qué fue esto?', transactionIds: [b.tx.raro] }]);
    expect((await client().reviews.apply(seen.file, { reject: [0] })).value).toMatchObject({ applied: 0, questions: 1 });
    const [q] = await client().questions.list(b.ws);
    await client().questions.answer(q!.id, { fieldId: b.category, optionId: b.o['Varios']! });

    await b.send();
    expect(await office().questions.list(b.ws)).toMatchObject([{ id: q!.id, answer: 'Varios' }]);
    expect(await b.labelOf(b.office, b.tx.raro)).toBe('Varios');
    await office().questions.close([q!.id]);
    // Cerrarla viaja en la siguiente devolución.
    await client().reviews.apply((await b.giveBack()).file);
    expect(await client().questions.list(b.ws)).toEqual([]);
    await both();
  });
});

describe('se lee como si lo hubiera escrito alguien con mala intención', () => {
  let good: ReviewFile;
  beforeEach(async () => {
    await classify(b.tx.luz, 'Luz');
    await office().questions.ask({ workspaceId: b.ws, transactionIds: [b.tx.raro], text: '¿De qué fue esto?' });
    await depreciation();
    good = (await b.giveBack()).file;
  });
  const read = (raw: unknown) => client().reviews.read(typeof raw === 'string' ? raw : JSON.stringify(raw));
  const opAt = (op: string) => good.ops.findIndex((o) => o.op === op);
  const withOp = (op: string, patch: Record<string, unknown>) => ({ ...good, ops: good.ops.map((o, i) => (i === opAt(op) ? { ...o, ...patch } : o)) });

  it('rechaza lo que no tiene la forma exacta', async () => {
    const other = b.client.ids.next();
    const bad: unknown[] = [
      '', '{', 'null', '[]', '7', '"cuadra-review"',
      { ...good, format: 'cuadra-backup' }, { ...good, formatVersion: '1' }, { ...good, formatVersion: 0 },
      { ...good, id: "' OR 1=1 --" }, { ...good, base: null }, { ...good, base: { pos: -1, hash: good.base.hash } }, { ...good, base: { pos: 1, hash: 'x' } },
      { ...good, createdAt: 'ayer' }, { ...good, period: '2026-13' }, { ...good, period: '../../x' }, { ...good, closeThrough: '2026-02-31' }, { ...good, from: { toString: 1 } },
      { ...good, ops: {} }, { ...good, ops: [null] }, { ...good, ops: [{ op: 'delete', transactionId: b.tx.luz, seal: 'a'.repeat(32) }] },
      withOp('classify', { seal: 'x' }), withOp('classify', { values: {} }), withOp('classify', { values: { nada: null } }), withOp('classify', { transactionId: 5 }),
      withOp('classify', { values: { [b.category]: { type: 'number', value: '1e999' } } }), withOp('classify', { values: { [b.category]: { type: 'list', optionId: 'x' } } }),
      { ...good, ops: [...good.ops, good.ops[0]] }, { ...good, questions: [...good.questions, good.questions[0]] },
      { ...good, questions: [{ ...good.questions[0], text: 'x'.repeat(5_000) }] }, { ...good, questions: [{ ...good.questions[0], answer: 'sí' }] },
      { ...good, options: [{ id: other, fieldId: b.category, label: 'x', color: 'url(javascript:1)', appliesTo: 'both' }] },
      { ...good, ops: [{ op: 'add', id: other, draft: { accountId: b.bank, kind: 'income', amountMinor: 1.5, date: '2026-06-01', description: 'x' } }] },
      { ...good, ops: [{ op: 'add', id: other, draft: { accountId: b.bank, kind: 'opening', amountMinor: 5, date: '2026-06-01', description: 'x' } }] },
      { ...good, ops: [{ op: 'taxes', transactionId: b.tx.luz, seal: 'a'.repeat(32), taxes: [{ taxId: other, baseMinor: 1.5, amountMinor: 1 }] }] },
      { ...good, ops: [{ op: 'taxes', transactionId: b.tx.luz, seal: 'a'.repeat(32), taxes: [{ taxId: other, baseMinor: 1, amountMinor: 1 }, { taxId: other, baseMinor: 1, amountMinor: 1 }] }] },
      { ...good, taxes: [{ id: other, key: 'x', name: '', kind: 'vat', rateBp: 1_800 }] }, { ...good, taxes: [{ id: other, key: null, name: 'X', kind: 'otro', rateBp: 1_800 }] },
      { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: {}, was: {} }] }, { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: { label: ' ' }, was: { label: 'Ana' } }] },
      { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: { phone: 'x'.repeat(5_000) }, was: { phone: '' } }] }, { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: { creditDays: -1 }, was: { creditDays: null } }] },
      { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: { taxId: { kind: 'x', value: '1' } }, was: { taxId: null } }] }, { ...good, ops: [{ op: 'option', optionId: b.o['Ana'], set: { phone: '1' }, was: {} }] },
      withOp('journal', { lines: 'x' }), withOp('journal', { memo: ' ' }), withOp('journal', { lines: [{ ledgerAccountId: other, code: '9.9', name: 'x', class: 'expense', debitMinor: 1, creditMinor: 0 }] }),
    ];
    const codes = await Promise.all(bad.map((raw) => read(raw).then(() => 'aceptado', (e: { code?: string }) => e.code ?? String(e))));
    expect(codes.map((c, i) => [i, c]).filter(([, c]) => c !== 'review_invalid')).toEqual([]);
    expect(await codeOf(read({ ...good, formatVersion: 3 }))).toBe('backup_from_newer_version');
    expect((await read(good)).proposals).toHaveLength(2);
  });

  it('lo desconocido se cae y los nombres no engañan', async () => {
    const text = JSON.stringify({ ...good, from: 'Ana\u202e\u0007 Contadora', extra: { a: 1 } }).replace('{"format"', '{"__proto__":{"polluted":true},"format"');
    const { file } = await read(text);
    expect(file.from).toBe('Ana Contadora');
    expect('extra' in file).toBe(false);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('un asiento descuadrado o sobre una cuenta de dinero no entra', async () => {
    const journal = good.ops[opAt('journal')]!;
    if (journal.op !== 'journal') throw new Error('se esperaba un asiento');
    const [first, second] = journal.lines;
    expect((await read(withOp('journal', { lines: [first, { ...second, creditMinor: 14_999 }] }))).proposals[opAt('journal')]).toMatchObject({ state: 'blocked', reason: 'journal_unbalanced' });
    const money = (await client().books.catalog(b.ws)).accounts.find((a) => !a.postable)!;
    const swap = { ...second!, ledgerAccountId: money.id, code: money.code, class: money.class };
    expect((await read(withOp('journal', { lines: [first, swap] }))).proposals[opAt('journal')]).toMatchObject({ state: 'blocked', reason: 'ledger_account_locked' });
  });

  it('los ids de otro espacio de este equipo no se tocan', async () => {
    const other = (await client().workspaces.create({ name: 'Mi casa', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
    const account = (await client().accounts.create({ workspaceId: other, name: 'Mía', type: 'cash' })).value.id;
    const mine = (await client().transactions.create({ accountId: account, kind: 'expense', amountMinor: 700, date: '2026-06-02', description: 'Privado' })).value.id;
    const person = (await client().contacts.create({ workspaceId: other, name: 'Mía' })).value.id;
    const raw = {
      ...good,
      ops: [
        { op: 'void', transactionId: mine, seal: 'a'.repeat(32), reason: 'x' },
        { op: 'add', id: mine, draft: { accountId: b.bank, kind: 'expense', amountMinor: 5, date: '2026-06-01', description: 'x' } },
        { op: 'add', id: b.client.ids.next(), draft: { accountId: account, kind: 'expense', amountMinor: 5, date: '2026-06-01', description: 'x' } },
        { op: 'taxes', transactionId: mine, seal: 'a'.repeat(32), taxes: [] },
        { op: 'option', optionId: person, set: { label: 'Tuya' }, was: { label: 'Mía' } },
      ],
      questions: [{ ...good.questions[0]!, transactionIds: [mine] }],
    };
    const seen = await read(raw);
    expect(seen.proposals.map((p) => [p.state, p.movement?.description === 'Privado'])).toEqual(Array.from({ length: 5 }, () => ['blocked', false]));
    await client().reviews.apply(seen.file, { take: [0, 1, 2, 3, 4] });
    expect((await client().contacts.get(person)).name).toBe('Mía');
    expect(await client().transactions.get(mine)).toMatchObject({ status: 'active', amountMinor: 700 });
    expect((await client().questions.list(b.ws))[0]!.movements).toEqual([]);
  });
});
