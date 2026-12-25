// Preguntas pegadas a movimientos: preguntar, contestar (con una frase o eligiendo categoría), cerrar y volver a abrir.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { questionState } from './questions';
import { codeOf, countRows } from './movements.testkit';
import { twoBooks, type TwoBooks } from './reviews.testkit';

let b: TwoBooks;
beforeEach(async () => {
  b = await twoBooks();
});
afterEach(() => b.close());
const q = () => b.client.cuadra.questions;
const ask = async (ids: string[], text = '¿De qué fue esto?') => (await q().ask({ workspaceId: b.ws, transactionIds: ids, text })).value;

describe('preguntar', () => {
  it('sobre uno o varios; salen con sus movimientos, del más viejo al más nuevo', async () => {
    const one = await ask([b.tx.raro, b.tx.luz], '  ¿De qué fue esto? ');
    expect(one).toMatchObject({ text: '¿De qué fue esto?', answer: null, closedAt: null });
    expect(one.movements.map((m) => m.id)).toEqual([b.tx.luz, b.tx.raro]);
    expect(one.movements[1]).toMatchObject({ amountMinor: 450_000, date: '2026-06-06', description: 'Transferencia J. P.', direction: 'out' });
    await ask([b.tx.agua], '¿Tienes la factura?');
    expect((await q().list(b.ws)).map((x) => x.text)).toEqual(['¿De qué fue esto?', '¿Tienes la factura?']);
    expect((await q().list(b.ws, { transactionId: b.tx.agua })).map((x) => x.text)).toEqual(['¿Tienes la factura?']);
    expect(await q().counts(b.ws)).toEqual({ open: 2, answered: 0 });
  });

  it('no toca el movimiento ni la huella del libro, y queda en el historial', async () => {
    const before = await b.verify(b.client);
    const one = await ask([b.tx.raro]);
    await q().answer(one.id, { text: 'Un préstamo a Juan' });
    const after = await b.verify(b.client);
    expect(after).toMatchObject({ ok: true, fingerprint: before.fingerprint });
    expect(await countRows(b.client.driver, 'audit_log', "entity_type = 'question'")).toBe(2);
  });

  it('rechaza preguntas vacías, larguísimas, sin movimientos o sobre los de otro', async () => {
    expect(await codeOf(ask([b.tx.raro], '  '))).toBe('name_required');
    expect(await codeOf(ask([b.tx.raro], 'x'.repeat(501)))).toBe('text_too_long');
    expect(await codeOf(ask([]))).toBe('batch_empty');
    expect(await codeOf(ask([b.tx.raro, 'nadie']))).toBe('not_found');
    const other = (await b.client.cuadra.workspaces.create({ name: 'Casa' })).value.id;
    expect(await codeOf(q().ask({ workspaceId: other, transactionIds: [b.tx.raro], text: '¿?' }))).toBe('not_found');
    expect(await countRows(b.client.driver, 'questions')).toBe(0);
  });
});

describe('contestar', () => {
  it('con una frase, que se puede corregir hasta que se cierra', async () => {
    const one = await ask([b.tx.raro]);
    await q().answer(one.id, { text: 'Un préstamo' });
    expect((await q().answer(one.id, { text: 'Un préstamo a Juan' })).value.question).toMatchObject({ answer: 'Un préstamo a Juan' });
    expect(questionState(await q().get(one.id))).toBe('answered');
    expect((await q().answer(one.id, { text: 'Un préstamo a Juan' })).auditActionId).toBeNull();
    await q().close([one.id]);
    expect(questionState(await q().get(one.id))).toBe('closed');
    expect(await codeOf(q().answer(one.id, { text: 'Otra cosa' }))).toBe('question_closed');
    await q().reopen(one.id);
    expect(questionState(await q().get(one.id))).toBe('answered');
  });

  it('de un toque: elegir la categoría clasifica todos sus movimientos y deja la respuesta, en una sola acción', async () => {
    const one = await ask([b.tx.agua, b.tx.raro]);
    const log = await countRows(b.client.driver, 'audit_log');
    const out = await q().answer(one.id, { fieldId: b.category, optionId: b.o['Agua']! });
    expect(out.value).toMatchObject({ skipped: 0, question: { answer: 'Agua' } });
    expect(await Promise.all([b.tx.agua, b.tx.raro].map((id) => b.labelOf(b.client, id)))).toEqual(['Agua', 'Agua']);
    expect(await countRows(b.client.driver, 'audit_log')).toBe(log + 1);
    expect((await b.client.cuadra.transactions.history(b.tx.raro))[0]).toMatchObject({ message: 'audit.question.answer' });
    expect((await b.verify(b.client)).ok).toBe(true);
  });

  it('si uno ya está en un mes cerrado, la respuesta queda igual y se dice cuántos no cambiaron', async () => {
    const one = await ask([b.tx.mayo, b.tx.raro]);
    await b.client.cuadra.closings.close(b.ws, { throughDate: '2026-05-31' });
    const out = await q().answer(one.id, { fieldId: b.category, optionId: b.o['Agua']! });
    expect(out.value).toMatchObject({ skipped: 1, question: { answer: 'Agua' } });
    expect(await b.labelOf(b.client, b.tx.mayo)).toBe('Varios');
    expect(await b.labelOf(b.client, b.tx.raro)).toBe('Agua');
  });
});

describe('retirar la respuesta', () => {
  it('vuelve a quedar sin contestar y los movimientos con la categoría que tenían', async () => {
    const one = await ask([b.tx.agua, b.tx.raro]);
    const before = await Promise.all([b.tx.agua, b.tx.raro].map((id) => b.labelOf(b.client, id)));
    await q().answer(one.id, { fieldId: b.category, optionId: b.o['Agua']! });
    const out = await q().retract(one.id);
    expect(out.value).toMatchObject({ skipped: 0, question: { answer: null, answeredAt: null } });
    expect(await Promise.all([b.tx.agua, b.tx.raro].map((id) => b.labelOf(b.client, id)))).toEqual(before);
    expect((await b.verify(b.client)).ok).toBe(true);
  });

  it('al corregirla vuelve a la de antes, y lo que se cambió después se respeta', async () => {
    const one = await ask([b.tx.raro]);
    await q().answer(one.id, { text: 'Un préstamo' });
    await q().answer(one.id, { fieldId: b.category, optionId: b.o['Agua']! });
    await b.client.cuadra.transactions.update(b.tx.raro, { values: { [b.category]: { type: 'list', optionId: b.o['Luz']! } } });
    const out = await q().retract(one.id);
    expect(out.value).toMatchObject({ skipped: 1, question: { answer: 'Un préstamo' } });
    expect(await b.labelOf(b.client, b.tx.raro)).toBe('Luz');
  });

  it('cerrada no se retira', async () => {
    const one = await ask([b.tx.raro]);
    await q().answer(one.id, { text: 'Un préstamo' });
    await q().close([one.id]);
    expect(await codeOf(q().retract(one.id))).toBe('question_closed');
  });
});

it('cerrar varias de una vez es una acción; las que ya lo estaban no cuentan', async () => {
  const ids = [(await ask([b.tx.raro])).id, (await ask([b.tx.agua])).id];
  await q().close([ids[0]!]);
  expect((await q().close(ids)).value).toEqual({ closed: 1 });
  expect(await q().list(b.ws)).toEqual([]);
  expect(await q().list(b.ws, { state: 'closed' })).toHaveLength(2);
  expect((await q().close(ids)).auditActionId).toBeNull();
});
