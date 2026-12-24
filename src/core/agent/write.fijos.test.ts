// `fijos_y_suscripciones` por la puerta de verdad: con dos iguales no elige, lo que no sabe lo pregunta, lo dudoso sale
// marcado y espera, y lo que dejaría dinero anotándose solo espera siempre. Nombres inventados.
import { describe, expect, it } from 'vitest';
import { EXIT } from './gateway';
import { call, clean, connect, k, movements, read, refOf, still, useWriteKit } from './write.testkit';

useWriteKit();

const FIJOS = 'fijos_y_suscripciones';
const ops = (...operaciones: object[]) => ({ operaciones });
const RENT = 'Alquiler del local';
const fixed = (description: string, startDate: string, more: object = {}) =>
  k.cuadra.schedules.create({ workspaceId: k.ws, kind: 'expense', accountId: k.acc['banco']!, amountMinor: 250_000, description, rule: { freq: 'month', startDate }, ...more });
/** Con Editar: lo que aquí espera, espera por lo que es y no por el permiso. */
const editing = async () => {
  const added = await connect('record');
  await k.cuadra.connections.startEditing(added.connection.id, { minutes: null });
  return added;
};
const posted = () => k.driver.all<{ description: string; date: string; amount_minor: number }>(
  "SELECT t.description, t.date, t.amount_minor FROM schedule_occurrences o JOIN transactions t ON t.id = o.transaction_id WHERE o.status = 'posted' ORDER BY t.date, t.seq",
);
/** Contesta con un error que el modelo puede corregir, y no deja ni tarjeta. */
async function refused(key: string, input: object, code: number, ...says: (string | RegExp)[]): Promise<string> {
  const same = await still();
  const reply = await call(key, FIJOS, input);
  expect(reply.code, reply.text).toBe(code);
  for (const part of says) expect(reply.text).toMatch(part);
  expect(await k.cuadra.agentProposals.list(k.ws)).toEqual([]);
  await same();
  return reply.text;
}

describe('nombres y fechas', () => {
  it('con dos fijos iguales devuelve los dos y no elige', async () => {
    await fixed('Internet', '2026-06-10');
    await fixed('Internet', '2026-06-25');
    const { key } = await editing();
    const said = await refused(key, ops({ que: 'registrar', fijo: 'internet' }), EXIT.misspelt);
    expect(new Set(said.match(/⟦Internet⟧ \(fij_[a-z2-9]+_\d+/g)).size).toBe(2);
  });

  it('entre dos iguales, el que está en marcha; el terminado no estorba', async () => {
    const old = (await fixed('Internet', '2026-06-10')).value.id;
    await k.cuadra.schedules.end(old);
    await fixed('Internet', '2026-06-25', { amountMinor: 300_000 });
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: 'Internet' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await posted()).map((p) => p.amount_minor)).toEqual([300_000]);
  });

  it('uno que no está se dice, con los que hay', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'pausar', fijo: 'Gimnasio' }), EXIT.missing, RENT);
  });

  it('registrar con Editar entra solo, con la fecha del fijo, y dice cómo', async () => {
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: RENT }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect(await posted()).toEqual([{ description: RENT, date: '2026-06-05', amount_minor: 1_500_000 }]);
    expect(read(reply)).toMatchObject({ estado: expect.stringContaining('Quedó anotado'), movimientos: [expect.stringMatching(/^mov_/)], notas: [expect.stringContaining('2026-06-05')] });
    await clean();
  });

  it('con Anotar, registrar espera en una tarjeta y lo dice', async () => {
    const { key } = await connect('record');
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: RENT, fecha: '2026-06-06' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(reply.text).toContain('NO está anotado');
    expect(await posted()).toEqual([]);
  });

  it('con dos atrasadas pregunta cuál; dicha, registra esa', async () => {
    await fixed('Vigilante', '2026-05-15');
    const { key } = await editing();
    await refused(key, ops({ que: 'registrar', fijo: 'Vigilante' }), EXIT.misspelt, '2026-05-15', '2026-06-15');
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: 'Vigilante', vence: '2026-06-15' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await posted()).map((p) => p.date)).toEqual(['2026-06-15']);
  });

  it('dos registros del mismo fijo en una llamada toman fechas distintas', async () => {
    await fixed('Vigilante', '2026-05-15');
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: 'Vigilante', vence: '2026-05-15' }, { que: 'registrar', fijo: 'Vigilante' }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await posted()).map((p) => p.date)).toEqual(['2026-05-15', '2026-06-15']);
  });

  it('sin nada atrasado y con la siguiente lejos, pregunta; cerca, la toma con fecha de hoy', async () => {
    const guard = (await fixed('Vigilante', '2026-06-20')).value.id;
    await k.cuadra.schedules.post(guard, '2026-06-20');
    await k.cuadra.schedules.post(k.rent, '2026-06-05');
    const { key } = await editing();
    await refused(key, ops({ que: 'registrar', fijo: 'Vigilante' }), EXIT.misspelt, '2026-06-20', '2026-07-20');
    // La renta de julio está a cinco días.
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: RENT }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    expect((await posted()).at(-1)).toMatchObject({ description: RENT, date: '2026-06-30' });
  });

  it('una fecha que no le toca se dice', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'saltar', fijo: RENT, vence: '2026-06-09' }), EXIT.missing, '2026-06-05');
  });
});

describe('lo que no se sabe', () => {
  it('el monto de un fijo aproximado se pregunta: no se pone el de referencia', async () => {
    await fixed('Luz', '2026-06-12', { amountIsEstimate: true });
    const { key } = await editing();
    await refused(key, ops({ que: 'registrar', fijo: 'Luz' }), EXIT.misspelt, '2500.00');
    expect((await call(key, FIJOS, ops({ que: 'registrar', fijo: 'Luz', monto: '2710.50' }))).code).toBe(EXIT.done);
    expect((await posted()).map((p) => p.amount_minor)).toEqual([271_050]);
  });

  it.each<[string, object, RegExp]>([
    ['sin tipo', { concepto: 'Internet', monto: '1.00', cada: 'mes', desde: '2026-07-01' }, /entra, sale/],
    ['sin monto', { concepto: 'Internet', tipo: 'salida', cada: 'mes', desde: '2026-07-01' }, /De cuánto/],
    ['sin cada cuánto', { concepto: 'Internet', tipo: 'salida', monto: '1.00' }, /Cada cuánto/],
    ['sin primera vez', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cada: 'mes' }, /primera vez/],
    ['cada dos sin primera vez', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cada: 'semana', cada_cuantos: 2, dias: [1] }, /primera vez/],
    ['sin cuenta, habiendo dos', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cada: 'mes', desde: '2026-07-01' }, /cuenta/],
    ['un día que no existe', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cuenta: 'Banco', cada: 'mes', dias: [40] }, /no vale/],
    ['cada cero', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cuenta: 'Banco', cada: 'dia', cada_cuantos: 0, desde: '2026-07-01' }, /no vale/],
    ['un dato que no va', { concepto: 'Internet', tipo: 'salida', monto: '1.00', cada: 'mes', desde: '2026-07-01', fecha: '2026-07-01' }, /no va/],
  ])('crear %s se pregunta', async (_name, operation, says) => {
    const { key } = await editing();
    await refused(key, ops({ que: 'crear', ...operation }), EXIT.misspelt, says);
  });

  it('cambiar sin decir qué, saltar con un monto y prueba sin fecha no hacen nada', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'cambiar', fijo: RENT }), EXIT.misspelt, /qué cambiar/);
    await refused(key, ops({ que: 'saltar', fijo: RENT, monto: '1.00' }), EXIT.misspelt, /no va/);
    await refused(key, ops({ que: 'enlazar', fijo: RENT }), EXIT.misspelt, /movimiento/);
  });

  it('un movimiento que no cumple el fijo no se enlaza', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'enlazar', fijo: RENT, movimiento: await refOf(key, 'Fundas') }), EXIT.failed, /misma cuenta/);
  });
});

describe('lo que espera aunque pueda editar', () => {
  it('un fijo que se anota solo', async () => {
    const { key } = await editing();
    const count = await movements();
    const reply = await call(key, FIJOS, ops({ que: 'crear', concepto: 'Internet', tipo: 'salida', monto: '1.00', cuenta: 'Banco', cada: 'mes', desde: '2026-07-01', se_anota_solo: true }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(reply.text).toContain('se anota solo');
    expect([(await k.cuadra.schedules.list(k.ws)).map((s) => s.description), await movements()]).toEqual([[RENT], count]);
  });

  it('registrar lo que ya parece anotado a mano: sale marcado', async () => {
    await k.cuadra.transactions.create({ accountId: k.acc['banco']!, kind: 'expense', amountMinor: 1_500_000, date: '2026-06-05', description: RENT, values: {} });
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'registrar', fijo: RENT }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['marcado']).toEqual([expect.stringMatching(/ya hay un movimiento.*mov_.*enlazar/)]);
    expect(await posted()).toEqual([]);
  });

  it('crear uno que ya parece estar: sale marcado', async () => {
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'crear', concepto: 'Alquiler', tipo: 'salida', monto: '1.00', cuenta: 'Banco', cada: 'mes', desde: '2026-07-01' }));
    expect(reply.code, reply.text).toBe(EXIT.proposed);
    expect(read(reply)['marcado']).toEqual([expect.stringContaining(RENT)]);
  });
});

describe('crear', () => {
  it('con Editar entra, con nombres, y queda como se dijo', async () => {
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'crear', concepto: 'Internet', tipo: 'salida', monto: '2000.00', cuenta: 'banco', categoria: 'electricidad', persona: 'Cable Ejemplo', crear_persona: true, cada: 'mes', dias: [31] }));
    expect(reply.code, reply.text).toBe(EXIT.done);
    const made = (await k.cuadra.schedules.list(k.ws)).find((s) => s.description === 'Internet')!;
    expect(made).toMatchObject({ kind: 'expense', accountId: k.acc['banco'], amountMinor: 200_000, mode: 'confirm', rule: { freq: 'month', every: 1, days: [31], startDate: '2026-06-30' } });
    const contact = (await k.cuadra.fields.list(k.ws)).find((f) => f.role === 'contact')!;
    expect(made.values).toEqual({ [k.categoryField]: { type: 'list', optionId: k.cat['electricidad'] }, [contact.id]: { type: 'list', optionId: contact.options.find((o) => o.label === 'Cable Ejemplo')!.id } });
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('2026-06-30')]));
  });

  it('con la primera vez en el pasado dice cuántas quedan pendientes', async () => {
    const { key } = await editing();
    const reply = await call(key, FIJOS, ops({ que: 'crear', concepto: 'Agua', tipo: 'salida', monto: '300.00', cuenta: 'Caja', cada: 'mes', desde: '2026-04-10' }), 'rehearse');
    expect(read(reply)['notas']).toEqual(expect.arrayContaining([expect.stringContaining('quedan 3 fechas pasadas')]));
  });

  it('sin el módulo, una suscripción no se crea', async () => {
    const { key } = await editing();
    await refused(key, ops({ que: 'crear', suscripcion: true, concepto: 'Música', monto: '1.00', cuenta: 'Banco', cada: 'mes', desde: '2026-07-01' }), EXIT.denied, /Suscripciones/);
  });
});
