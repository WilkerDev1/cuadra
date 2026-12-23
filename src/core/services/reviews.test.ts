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
      withOp('journal', { lines: 'x' }), withOp('journal', { memo: ' ' }), withOp('journal', { lines: [{ ledgerAccountId: other, code: '9.9', name: 'x', class: 'expense', debitMinor: 1, creditMinor: 0 }] }),
    ];
    const codes = await Promise.all(bad.map((raw) => read(raw).then(() => 'aceptado', (e: { code?: string }) => e.code ?? String(e))));
    expect(codes.map((c, i) => [i, c]).filter(([, c]) => c !== 'review_invalid')).toEqual([]);
    expect(await codeOf(read({ ...good, formatVersion: 2 }))).toBe('backup_from_newer_version');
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
    const raw = {
      ...good,
      ops: [
        { op: 'void', transactionId: mine, seal: 'a'.repeat(32), reason: 'x' },
        { op: 'add', id: mine, draft: { accountId: b.bank, kind: 'expense', amountMinor: 5, date: '2026-06-01', description: 'x' } },
        { op: 'add', id: b.client.ids.next(), draft: { accountId: account, kind: 'expense', amountMinor: 5, date: '2026-06-01', description: 'x' } },
      ],
      questions: [{ ...good.questions[0]!, transactionIds: [mine] }],
    };
    const seen = await read(raw);
    expect(seen.proposals.map((p) => [p.state, p.movement?.description === 'Privado'])).toEqual([['blocked', false], ['blocked', false], ['blocked', false]]);
    await client().reviews.apply(seen.file, { take: [0, 1, 2] });
    expect(await client().transactions.get(mine)).toMatchObject({ status: 'active', amountMinor: 700 });
    expect((await client().questions.list(b.ws))[0]!.movements).toEqual([]);
  });
});
