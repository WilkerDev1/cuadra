// `responder_al_contador` por la puerta de verdad: la pregunta se busca por lo que dice o por lo que pregunta, contestar
// siempre lo mira la persona, y lo cerrado no se toca sin reabrirlo. Nombres inventados.
import { describe, expect, it } from 'vitest';
import { money } from '../compose.testkit';
import { EXIT } from './gateway';
import { accept, call, clean, connect, enteredGroup, k, old, read, refOf, still, useWriteKit } from './write.testkit';

useWriteKit();

const ops = (...operaciones: object[]) => ({ operaciones });
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
const ask = async (text = '¿De qué fue esto?', transactionIds = [old]) => {
  const made = (await k.cuadra.questions.ask({ workspaceId: k.ws, transactionIds, text })).value.id;
  k.clock.advance(60_000);
  return made;
};
const all = () => k.cuadra.questions.list(k.ws, { state: 'all' });
const categoryOf = async () => (await k.cuadra.transactions.get(old)).values[k.categoryField];
async function refused(key: string, operation: object, says: RegExp): Promise<void> {
  const same = await still();
  const reply = await call(key, 'responder_al_contador', ops(operation));
  expect([EXIT.misspelt, EXIT.missing, EXIT.failed], reply.text).toContain(reply.code);
  expect(reply.text).toMatch(says);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
}

describe('responder_al_contador', () => {
  it('preguntar por un movimiento entra con Editar, y deshacerlo la cierra', async () => {
    const { key } = await editing();
    const movimiento = await refOf(key, 'Fundas');
    const reply = await call(key, 'responder_al_contador', ops({ que: 'preguntar', movimientos: [movimiento], texto: '¿Tiene factura?' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect(await all()).toMatchObject([{ text: '¿Tiene factura?', answer: null, closedAt: null, movements: [{ id: old }] }]);
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, await enteredGroup())).status).toBe('undone');
    expect((await all())[0]!.closedAt).not.toBeNull();
    await clean();
  });

  it('lo que se contesta lo mira la persona, también con Editar, y se deshace', async () => {
    const id = await ask();
    const { key } = await editing();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: 'de qué fue', texto: 'Fundas para las entregas' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect((await k.cuadra.questions.get(id)).answer).toBeNull();
    const group = await accept();
    expect((await k.cuadra.questions.get(id)).answer).toBe('Fundas para las entregas');
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, group)).status).toBe('undone');
    expect((await k.cuadra.questions.get(id)).answer).toBeNull();
    await clean();
  });

  it('preguntas y respuestas caben tan largas como en la app, y salen enteras', async () => {
    const { key } = await editing();
    const movimiento = await refOf(key, 'Fundas');
    const [question, reply] = ['¿De qué fue? '.repeat(38).trim(), 'Fue para las entregas del mes. '.repeat(60).trim()];
    expect([question.length > 200, question.length <= 500, reply.length > 200]).toEqual([true, true, true]);
    await refused(key, { que: 'preguntar', movimientos: [movimiento], texto: `${question} ${question}` }, /500 letras/);
    expect((await call(key, 'responder_al_contador', ops({ que: 'preguntar', movimientos: [movimiento], texto: question }))).code).toBe(EXIT.done);
    k.clock.advance(60_000);
    expect((await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: question, texto: reply }))).code).toBe(EXIT.proposed);
    await accept();
    expect((await all())[0]).toMatchObject({ text: question, answer: reply });
    const seen = await call(key, 'ver_pendientes', { tema: 'preguntas_del_contador' });
    expect(seen.text).toContain(question);
    expect(seen.text).toContain(reply);
  });

  it('si la respuesta dice la categoría, se la pone, y deshacer devuelve saldos e informes', async () => {
    const id = await ask();
    const { key } = await editing();
    const [before, was] = [await money(k), await categoryOf()];
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: 'de qué fue', categoria: 'Electricidad' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    const group = await accept();
    expect((await k.cuadra.questions.get(id)).answer).toBe('Electricidad');
    expect(await categoryOf()).toEqual({ type: 'list', optionId: k.cat['electricidad'] });
    k.clock.advance(60_000);
    expect((await k.cuadra.undo.group(null, k.ws, group)).status).toBe('undone');
    expect([await money(k), await categoryOf()]).toEqual([before, was]);
    await clean();
  });

  it('una categoría que no va con ese movimiento no se le pone, y se dice', async () => {
    await ask();
    const { key } = await editing();
    await refused(key, { que: 'contestar', pregunta: 'de qué fue', categoria: 'Ventas' }, /No hay ninguna categoría|no va con/);
  });

  it('de un mes cerrado queda la respuesta y no cambia la categoría, y se dice antes', async () => {
    await ask();
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    k.clock.advance(60_000);
    const { key } = await editing();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: 'de qué fue', categoria: 'Electricidad' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('mes cerrado')]));
    const was = await categoryOf();
    await accept();
    expect(await categoryOf()).toEqual(was);
  });

  it('se busca también por lo que se preguntó, y ver_pendientes da su referencia', async () => {
    const id = await ask('¿Qué es esto?');
    const { key } = await editing();
    const listed = await call(key, 'ver_pendientes', { tema: 'preguntas_del_contador' }, 'see');
    const ref = /pre_[a-z2-9]{4}_\d+/.exec(listed.text)![0];
    for (const [i, pregunta] of [ref, 'fundas'].entries()) {
      const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta, texto: `Respuesta ${String(i)}` }), 'rehearse');
      expect(reply.code, reply.text).toBe(EXIT.done);
    }
    expect((await k.cuadra.questions.get(id)).answer).toBeNull();
  });

  it('entre dos que dicen lo mismo no elige, y enseña las dos', async () => {
    await ask('¿Qué es esto?');
    const other = (await k.cuadra.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor: 700, date: '2026-06-19', description: 'Hielo', values: {} })).value.id;
    await ask('¿Qué es esto?', [other]);
    const { key } = await editing();
    await refused(key, { que: 'contestar', pregunta: 'qué es', texto: 'x' }, /pre_[a-z2-9]{4}_\d+.*pre_[a-z2-9]{4}_\d+/);
    await refused(key, { que: 'contestar', texto: 'x' }, /Cuál pregunta/);
  });

  it('con una sola abierta, es esa, y se dice', async () => {
    await ask();
    const { key } = await editing();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', texto: 'Fundas' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['notas']).toEqual([expect.stringContaining('la única abierta')]);
  });

  it('lo cerrado no se contesta sin reabrirlo', async () => {
    const id = await ask();
    await k.cuadra.questions.answer(id, { text: 'Fundas' });
    await k.cuadra.questions.close([id]);
    k.clock.advance(60_000);
    const { key } = await editing();
    await refused(key, { que: 'contestar', pregunta: 'de qué fue', texto: 'Otra' }, /ya está cerrada/);
    await refused(key, { que: 'cerrar', pregunta: 'de qué fue' }, /ya está cerrada/);
    const reply = await call(key, 'responder_al_contador', ops({ que: 'reabrir', pregunta: 'de qué fue' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await k.cuadra.questions.get(id)).closedAt).toBeNull();
    // Pasado el rato, la misma llamada ya no es un reintento.
    k.clock.advance(20 * 60_000);
    await refused(key, { que: 'reabrir', pregunta: 'de qué fue' }, /no está cerrada/);
  });

  it('cerrar una contestada entra con Editar; sin contestar, espera', async () => {
    const id = await ask();
    const { key } = await editing();
    const open = await call(key, 'responder_al_contador', ops({ que: 'cerrar', pregunta: 'de qué fue' }));
    expect(open.code, open.text).toBe(EXIT.proposed);
    await k.cuadra.agentProposals.discard((await k.cuadra.agentProposals.list(k.ws)).map((p) => p.id));
    await k.cuadra.questions.answer(id, { text: 'Fundas' });
    k.clock.advance(20 * 60_000);
    const done = await call(key, 'responder_al_contador', ops({ que: 'cerrar', pregunta: 'de qué fue' }));
    expect(done.code, done.text).toBe(EXIT.done);
    expect((await k.cuadra.questions.get(id)).closedAt).not.toBeNull();
  });

  it('cambiar una respuesta dice la que había', async () => {
    const id = await ask();
    await k.cuadra.questions.answer(id, { text: 'Fundas' });
    k.clock.advance(60_000);
    const { key } = await editing();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: 'de qué fue', texto: 'Bolsas' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('Fundas')]));
  });

  it('la misma pregunta abierta sobre lo mismo no se repite sin mirarla', async () => {
    await ask();
    const { key } = await editing();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'preguntar', movimientos: [await refOf(key, 'Fundas')], texto: '¿De qué fue esto?' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['marcado']).toEqual([expect.stringContaining('ya hay una pregunta')]);
  });

  it.each<[string, object, RegExp]>([
    ['preguntar sin movimientos', { que: 'preguntar', texto: '¿Qué es?' }, /movimientos/],
    ['preguntar sin decir qué', { que: 'preguntar', movimientos: ['mov_bbbb_1'] }, /texto|de antes o de otra/],
    ['un identificador puesto a mano', { que: 'preguntar', movimientos: ['019f1943-2a60-7349-ad83-b23220099050'], texto: 'x' }, /referencia|mov_/],
    ['contestar sin respuesta', { que: 'contestar', pregunta: 'de qué fue' }, /texto.*categoria|Qué se contesta/],
    ['una pregunta que no hay', { que: 'contestar', pregunta: 'del préstamo', texto: 'x' }, /No hay ninguna pregunta/],
    ['un dato que no va', { que: 'cerrar', pregunta: 'de qué fue', texto: 'x' }, /En cerrar no va texto/],
  ])('no anota %s', async (_name, operation, says) => {
    await ask();
    const { key } = await editing();
    await refused(key, operation, says);
  });

  it('las de otro libro no aparecen', async () => {
    const other = (await k.cuadra.templates.applyWithKeys('negocio', { name: 'Libro Reservado' })).value.workspace.id;
    const cash = (await k.cuadra.accounts.list(other)).find((a) => a.name === 'Caja')!.id;
    const theirs = (await k.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 100, date: '2026-06-18', description: 'Gasto Escondido', values: {} })).value.id;
    await k.cuadra.questions.ask({ workspaceId: other, transactionIds: [theirs], text: 'Pregunta Escondida' });
    k.clock.advance(60_000);
    const { key } = await editing();
    const same = await still();
    const reply = await call(key, 'responder_al_contador', ops({ que: 'contestar', pregunta: 'escondida', texto: 'x' }));
    expect(reply.code, reply.text).toBe(EXIT.missing);
    expect(reply.text).not.toMatch(/Pregunta Escondida|Gasto Escondido/);
    await same();
  });
});
