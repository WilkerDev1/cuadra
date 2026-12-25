// Lo que hicieron las herramientas de escribir, leído después por las de leer: el historial dice qué y cuánto, con
// referencias que valen, y el resumen no cuenta como gasto lo que solo cambió de sitio. Nombres inventados.
import { describe, expect, it } from 'vitest';
import { EXIT } from './gateway';
import { accept, call, connect, k, read, refOf, useWriteKit } from './write.testkit';

useWriteKit();

interface Row {
  que: string;
  quien: string;
  ref?: string;
  monto?: string;
  total?: string;
  cuota?: string;
  contado?: string;
  diferencia?: string;
}

/** Una cosa de cada herramienta, como la haría una IA con Editar; lo que espera, la persona lo acepta. */
async function worked(): Promise<string> {
  const { modules } = await k.cuadra.settings.allWs(k.ws);
  await k.cuadra.settings.setWs(k.ws, 'modules', { ...modules, goals: true, budget: true, san: true, invoices: true });
  const { key, connection } = await connect('record');
  await k.cuadra.connections.startEditing(connection.id, { minutes: null });
  const act = async (tool: string, input: object) => {
    k.clock.advance(60_000);
    const reply = await call(key, tool, input);
    expect([EXIT.done, EXIT.proposed], reply.text).toContain(reply.code);
    if (reply.code === EXIT.proposed) await accept();
  };
  const ops = (...operaciones: object[]) => ({ operaciones });
  await act('fijos_y_suscripciones', ops({ que: 'registrar', fijo: 'Alquiler del local' }));
  await act('planificar', ops({ que: 'tope', categoria: 'Electricidad', monto: '3000.00' }, { que: 'crear_meta', nombre: 'Nevera', cuenta: 'Banco', objetivo: '20000.00' }));
  await act('planificar', ops({ que: 'apartar', meta: 'Nevera', monto: '700.00' }));
  await act('organizar_libro', ops({ que: 'crear_cuenta', nombre: 'Visa', tipo_cuenta: 'tarjeta' }, { que: 'crear_opcion', nombre: 'Jardinería', lado: 'gasto' }));
  await act('sanes', ops({ que: 'crear', nombre: 'San del mercado', cuota: '500.00', numeros: 6, mis_numeros: [4], cada: 'semana', desde: '2026-07-06', cuenta: 'Banco' }));
  await act('sanes', ops({ que: 'poner', san: 'San del mercado' }));
  await act('facturar', ops({ que: 'crear', tipo: 'cotizacion', cliente: 'Yudelka Ejemplo', lineas: [{ descripcion: 'Letrero', precio: '3500.00' }] }));
  const box = (await k.cuadra.cash.expected(k.acc['caja']!)).expectedMinor;
  await act('contar_caja', { contado: ((box - 2_500) / 100).toFixed(2), si_no_cuadra: 'ajustar' });
  await act('responder_al_contador', ops({ que: 'preguntar', movimientos: [await refOf(key, 'Fundas')], texto: '¿Tiene factura?' }));
  await act('responder_al_contador', ops({ que: 'contestar', categoria: 'Electricidad' }));
  k.clock.advance(60_000);
  return key;
}

describe('después de escribir', () => {
  it('el historial dice qué se hizo y cuánto, sin nombres de dentro ni identificadores', async () => {
    const key = await worked();
    const reply = await call(key, 'ver_historial', { periodo: 'todo', solo_ia: true, limite: 50 }, 'see');
    expect(reply.text).not.toMatch(/audit\.|[0-9a-f]{8}-[0-9a-f]{4}-|Minor|closed_at|entry:/);
    const found = (read(reply)['cambios'] as { filas: Row[] }).filas;
    for (const row of found) expect(row.quien).toContain('un programa conectado');
    const about = (words: RegExp) => found.find((r) => words.test(r.que))!;
    expect(about(/cuota en el san/)).toMatchObject({ monto: '500.00 DOP', ref: expect.stringMatching(/^san_/) });
    expect(about(/dinero en el apartado/)).toMatchObject({ monto: '700.00 DOP', ref: expect.stringMatching(/^met_/) });
    expect(about(/registró.*Alquiler/)).toMatchObject({ monto: '15000.00 DOP', ref: expect.stringMatching(/^fij_/) });
    expect(about(/Se contó/)).toMatchObject({ diferencia: '-25.00 DOP', contado: expect.stringMatching(/DOP$/) });
    expect(about(/cotización/)).toMatchObject({ total: '3500.00 DOP' });
    expect(about(/anotó el san/)).toMatchObject({ cuota: '500.00 DOP' });
    expect(about(/Se preguntó/).ref).toMatch(/^pre_/);

    // La historia de una pregunta, por su referencia.
    const one = await call(key, 'ver_historial', { de: about(/Se preguntó/).ref }, 'see');
    expect(one.code, one.text).toBe(EXIT.done);
    expect((read(one)['cambios'] as { filas: Row[] }).filas.map((r) => r.que)).toEqual([expect.stringContaining('Se contestó'), expect.stringContaining('Se preguntó')]);
  });

  it('el resumen cuenta lo que se gastó y no lo que solo cambió de sitio', async () => {
    const key = await worked();
    const reply = read(await call(key, 'resumir_dinero', { periodo: 'este_mes', agrupar_por: 'categoria' }, 'see'));
    // El alquiler, lo que faltaba en la caja y el gasto que ya estaba. Ni la cuota del san, ni la meta, ni la cotización.
    expect(reply).toMatchObject({ entro: '0.00 DOP', salio: '15425.00 DOP', movimientos: 3 });
    expect((reply['reparto'] as { filas: Array<{ nombre: string; salio: string }> }).filas.map((f) => [f.nombre, f.salio])).toEqual([
      ['⟦Alquiler del local⟧', '15000.00 DOP'],
      ['⟦Electricidad⟧', '400.00 DOP'],
      ['sin categoría', '25.00 DOP'],
    ]);
  });
});
