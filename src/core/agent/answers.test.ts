// Preguntas de lado, donde una respuesta bien formada puede decir algo falso: una prueba por cada vez que pasó. Las cifras
// contra su pantalla están en screens.test.ts; aquí, lo que se entiende al leerlas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { valueAt } from './questions.testkit';
import { openDemos, strictSession, type Demos, type Json } from './session.testkit';
import type { AgentSession } from './session';
import { TOOLS } from './tools';

const TODAY = '2026-06-15';
const DOP = { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as const;
type Row = Record<string, unknown>;
const bare = (v: unknown): string => String(v).replace(/[⟦⟧]/gu, '');
const table = (reply: Json, path: string): Row[] => (valueAt(reply, `${path}.filas`) ?? []) as Row[];

interface Own extends TestCuadra {
  ws: Id;
  session: AgentSession;
  ask: (tool: string, input: unknown) => Promise<Json>;
  refused: (tool: string, input: unknown) => Promise<Json>;
  account: (name: string, type: 'cash' | 'bank' | 'card' | 'savings', opening?: number) => Promise<Id>;
}

/** Un libro vacío y propio, con su sesión. */
async function book(today = TODAY): Promise<Own> {
  const t = await createTestCuadra({ today });
  const ws = (await t.cuadra.workspaces.create({ name: 'Uno', currency: DOP })).value.id;
  const session = strictSession(t, () => [ws]);
  const call = async (ok: boolean, tool: string, input: unknown): Promise<Json> => {
    const reply = await session.call(tool, input);
    expect(reply.ok, reply.text).toBe(ok);
    return JSON.parse(reply.text) as Json;
  };
  return {
    ...t,
    ws,
    session,
    ask: (tool, input) => call(true, tool, input),
    refused: (tool, input) => call(false, tool, input),
    async account(name, type, opening) {
      const made = await t.cuadra.accounts.create({ workspaceId: ws, name, type, ...(opening === undefined ? {} : { opening: { amountMinor: opening, direction: 'in' as const, date: '2026-01-02' } }) });
      return made.value.id;
    },
  };
}

let demos: Demos;
beforeAll(async () => {
  demos = await openDemos();
}, 120_000);
afterAll(() => demos.driver.close());

describe('cifras que se entienden como son', () => {
  it('lo que sale en los próximos días es lo que deja el efectivo y el banco, como en «Hasta que cobres»', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash', 1_000_000);
    const ahorro = await t.account('Ahorro', 'savings');
    const tarjeta = await t.account('Tarjeta', 'card');
    const monthly = { freq: 'month' as const, every: 1, days: [18], startDate: '2026-06-18' };
    await t.cuadra.schedules.create({ workspaceId: t.ws, kind: 'transfer', description: 'Al ahorro', amountMinor: 30_000, accountId: caja, toAccountId: ahorro, rule: monthly });
    await t.cuadra.schedules.create({ workspaceId: t.ws, kind: 'transfer', description: 'Pago de tarjeta', amountMinor: 20_000, accountId: caja, toAccountId: tarjeta, rule: monthly });
    await t.cuadra.schedules.create({ workspaceId: t.ws, kind: 'expense', description: 'Luz', amountMinor: 5_000, accountId: caja, rule: monthly });
    await t.cuadra.schedules.create({ workspaceId: t.ws, kind: 'expense', description: 'Música', amountMinor: 700, accountId: tarjeta, rule: monthly });
    const reply = await t.ask('mirar_adelante', { tema: 'proximos', dias: 7 });
    expect([reply['saldra'], reply['ademas_se_carga_a_tarjeta_o_sale_de_ahorros']]).toEqual(['550.00 DOP', '7.00 DOP']);
    const payday = await t.cuadra.payday.get(t.ws, { days: 7 });
    expect(payday.outMinor).toBe(55_000);
  });

  it('una cotización vigente y una nota de crédito no están por cobrar', async () => {
    const d = await openDemos();
    const ws = d.spaces.despacho;
    const invoice = (await d.cuadra.invoices.list(ws, { kinds: ['invoice'], limit: 200 })).items.find((i) => i.state === 'paid' && i.fiscalNumber !== null && i.taxMinor > 0)!;
    await d.cuadra.fiscal.addSequence(ws, { prefix: 'B04', from: 1, to: 50 });
    const note = (await d.cuadra.invoices.issue((await d.cuadra.invoices.creditNote(invoice.id)).value.id)).value;
    const list = await d.ask('despacho', 'consultar_personas', { tema: 'facturas' });
    const states = table(list, 'facturas').filter((r) => r['documento'] !== 'factura').map((r) => String(r['estado']));
    expect(states.length).toBeGreaterThan(1);
    expect(states.join(' ')).not.toContain('por cobrar');
    const whole = await d.ask('despacho', 'consultar_personas', { tema: 'facturas', cual: note.fiscalNumber });
    expect(valueAt(whole, 'factura.estado')).toBe('aplicada: resta de lo facturado');
    expect([valueAt(whole, 'factura.cobrado'), valueAt(whole, 'factura.falta_por_cobrar'), whole['cobros']]).toEqual([undefined, undefined, undefined]);
    // Y en los comprobantes del mes resta, y se dice que es una nota.
    const vouchers = await d.ask('despacho', 'consultar_impuestos', { tema: 'comprobantes', mes: note.issueDate.slice(0, 7) });
    const row = table(vouchers, 'ventas').find((r) => bare(r['comprobante']) === note.fiscalNumber)!;
    expect([row['es'], String(row['total']).startsWith('-'), String(row['itbis']).startsWith('-')]).toEqual(['nota de crédito: resta', true, true]);
    d.driver.close();
  });

  it('los saldos de una fecha dicen también lo que había en cuentas archivadas', async () => {
    const t = await book();
    const viejo = await t.account('Banco viejo', 'bank', 500_000);
    const nuevo = await t.account('Banco nuevo', 'bank');
    await t.cuadra.transactions.createTransfer({ fromAccountId: viejo, toAccountId: nuevo, amountMinor: 500_000, date: '2026-04-02', description: 'pase' });
    await t.cuadra.accounts.archive(viejo);
    const before = await t.ask('contexto_del_libro', { fecha: '2026-03-31' });
    expect([before['total'], before['ademas_en_cuentas_archivadas']]).toEqual(['0.00 DOP', '5000.00 DOP']);
  });

  it('lo que vuelve solo por la retención no está entre las compras del mes', async () => {
    const reply = await demos.ask('despacho', 'consultar_impuestos', { tema: 'comprobantes', mes: '2026-05' });
    const again = table(reply, 'de_meses_anteriores_solo_por_la_retencion');
    expect(again.length).toBeGreaterThan(0);
    for (const r of again) expect([r['ya_informado_en'] !== undefined, r['itbis'], r['sin_impuestos']]).toEqual([true, undefined, undefined]);
    const listed = [...table(reply, 'ventas'), ...table(reply, 'compras')].map((r) => bare(r['comprobante']));
    expect(listed).not.toContain(bare(again[0]!['comprobante']));
  });

  it('con anulados, el total de la lista es el de las filas', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    for (const [i, amount] of [100, 200, 300].entries()) {
      const made = await t.cuadra.transactions.create({ accountId: caja, kind: 'expense', amountMinor: amount, date: '2026-06-10', description: `gasto ${i}` });
      if (i === 0) await t.cuadra.transactions.void(made.value.id);
    }
    const reply = await t.ask('buscar_movimientos', { estado: 'todos' });
    expect([valueAt(reply, 'movimientos.total'), valueAt(reply, 'movimientos.mostradas')]).toEqual([3, 3]);
  });

  it('«movimientos» son los que suman, y pedir solo transferencias no contesta un cero', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash', 10_000);
    const banco = await t.account('Banco', 'bank');
    await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 500, date: '2026-06-10', description: 'venta' });
    await t.cuadra.transactions.createTransfer({ fromAccountId: caja, toAccountId: banco, amountMinor: 100, date: '2026-06-11', description: 'pase' });
    const reply = await t.ask('resumir_dinero', { periodo: 'este_año', estado: 'todos' });
    expect([reply['movimientos'], valueAt(reply, 'filtros.estado')]).toEqual([1, undefined]);
    for (const tipos of [['transferencia'], ['saldo_inicial'], ['entrada', 'transferencia']]) {
      expect((await t.refused('resumir_dinero', { tipos }))['mensaje']).toContain('buscar_movimientos');
    }
  });

  it('quien pagó de más sale con lo que tiene a su favor', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    const field = (await t.cuadra.fields.create({ workspaceId: t.ws, label: 'Persona', type: 'list', role: 'contact' })).value;
    const ana = (await t.cuadra.fields.addOption(field.id, { label: 'Ana' })).value.id;
    const debt = (await t.cuadra.debts.create({ workspaceId: t.ws, side: 'owed', name: 'Fiado', contactId: ana, initial: { amountMinor: 10_000, date: '2026-06-01' } })).value.id;
    await t.cuadra.debts.addPayment(debt, { amountMinor: 16_000, date: '2026-06-02', accountId: caja });
    const list = await t.ask('consultar_personas', {});
    expect(table(list, 'personas')[0]!['pagaron_de_mas_y_tienen_a_su_favor']).toBe('60.00 DOP');
    expect(valueAt(list, 'en_todo_el_libro.pagaron_de_mas_y_tienen_a_su_favor')).toBe('60.00 DOP');
    // «¿A quién le debo?»: no está en la lista de la pantalla, y aun así se dice quién es.
    for (const [tema, path] of [['personas', 'fuera_de_la_lista_por_saldo_a_favor'], ['deudas', 'fuera_de_la_lista_por_saldo_a_favor']] as const) {
      const owe = await t.ask('consultar_personas', { tema, lado: 'debo' });
      expect(table(owe, path), tema).toHaveLength(1);
      expect((await t.ask('consultar_personas', { tema, lado: 'me_deben' }))[path], tema).toBeUndefined();
    }
  });

  it('en atrasos, una fecha que no ha llegado no es «vence desde»', async () => {
    const t = await book();
    await t.cuadra.debts.create({ workspaceId: t.ws, side: 'owed', name: 'Fiado', dueDate: '2026-07-20', initial: { amountMinor: 5_000, date: '2026-06-01' } });
    const [row] = table(await t.ask('consultar_personas', { tema: 'atrasos' }), 'por_persona');
    expect([row!['vence_el'], row!['vence_desde']]).toEqual(['2026-07-20', undefined]);
  });

  it('el flujo de efectivo dice lo que tiene fecha futura', async () => {
    const d = await openDemos();
    const ws = d.spaces.despacho;
    const bank = (await d.cuadra.accounts.list(ws)).find((a) => a.type === 'bank')!;
    await d.cuadra.transactions.create({ accountId: bank.id, kind: 'income', amountMinor: 50_000, date: '2026-07-10', description: 'adelantado' });
    const reply = await d.ask('despacho', 'consultar_contabilidad', { tema: 'flujo_de_efectivo', periodo: 'este_año' });
    expect(reply['con_fecha_futura_y_sin_contar']).toBe('500.00 DOP');
    d.driver.close();
  });

  it('cada aviso de dinero dice si es para cobrar o para pagar', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash', 100_000);
    await t.cuadra.schedules.create({ workspaceId: t.ws, kind: 'expense', description: 'Alquiler', amountMinor: 5_000, accountId: caja, rule: { freq: 'month', every: 1, days: [10], startDate: '2026-06-10' } });
    const rent = table(await t.ask('ver_pendientes', {}), 'pendientes').find((r) => bare(r['nombre']) === 'Alquiler')!;
    expect(rent['sentido']).toBe('es dinero por pagar');
  });

  it('un estado de cuenta dice que hay otra cuenta del otro lado, y la lista de facturas, de qué es', async () => {
    const t = await book();
    const field = (await t.cuadra.fields.create({ workspaceId: t.ws, label: 'Persona', type: 'list', role: 'contact' })).value;
    const beto = (await t.cuadra.fields.addOption(field.id, { label: 'Beto' })).value.id;
    for (const [side, amount] of [['owed', 10_000], ['owe', 900_000]] as const) {
      await t.cuadra.debts.create({ workspaceId: t.ws, side, name: side, contactId: beto, initial: { amountMinor: amount, date: '2026-06-01' } });
    }
    const said = await t.ask('consultar_personas', { tema: 'estado_de_cuenta', persona: 'Beto', lado: 'me_deben' });
    expect([said['saldo_final'], valueAt(said, 'ademas_hay_otra_cuenta.saldo_final')]).toEqual(['100.00 DOP', '9000.00 DOP']);
    const invoices = await demos.ask('despacho', 'consultar_personas', { tema: 'facturas', periodo: 'este_mes', persona: 'ferreteria la central' });
    expect([valueAt(invoices, 'periodo.desde'), bare(invoices['persona'])]).toEqual(['2026-06-01', expect.stringContaining('Ferretería')]);
    const all = await demos.ask('despacho', 'consultar_personas', { tema: 'facturas' });
    const quotes = table(all, 'facturas').filter((r) => r['documento'] === 'cotización').length;
    expect(all['nota']).toBe(`Cotizaciones en la lista: ${quotes}. No entran en facturado ni en falta_por_cobrar.`);
  });

  it('un febrero entero contra el del año pasado cuenta su día 29', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    for (const date of ['2024-02-10', '2024-02-29']) await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 100, date, description: 'venta' });
    const reply = await t.ask('resumir_dinero', { desde: '2025-02-01', hasta: '2025-02-28', comparar: 'año_pasado' });
    expect([valueAt(reply, 'periodo_anterior.hasta'), valueAt(reply, 'periodo_anterior.entro')]).toEqual(['2024-02-29', '2.00 DOP']);
    // Un solo día sigue siendo un solo día.
    const day = await t.ask('resumir_dinero', { desde: '2025-02-28', hasta: '2025-02-28', comparar: 'año_pasado' });
    expect([valueAt(day, 'periodo_anterior.desde'), valueAt(day, 'periodo_anterior.hasta')]).toEqual(['2024-02-28', '2024-02-28']);
  });

  it('un monto mal escrito dice cómo se escribe, no solo de monedas', async () => {
    const t = await book();
    expect((await t.refused('calcular', { operacion: 'sumar', montos: ['8 mil'] }))['mensaje']).toContain('"1250.00"');
  });

  it('otra moneda no se lee como la del libro, ni «1 5» como quince', async () => {
    const t = await book();
    for (const monto of ['€100', '100€', 'US$100', '100 USD']) {
      expect((await t.refused('calcular', { operacion: 'sumar', montos: [monto] }))['mensaje'], monto).toContain('moneda');
    }
    for (const monto of ['RD$1,250.00', '$1250', '1250.00 DOP']) {
      expect((await t.ask('calcular', { operacion: 'sumar', montos: [monto] }))['resultado'], monto).toBe('1250.00 DOP');
    }
    await t.refused('calcular', { operacion: 'porcentaje', montos: ['100'], numero: '1 5' });
    expect((await t.ask('calcular', { operacion: 'porcentaje', montos: ['100'], numero: '15 %' }))['resultado']).toBe('15.00 DOP');
  });
});

describe('lo que se guarda y lo que se le puede pedir', () => {
  it('bloqueada o prestada no sale ni un dato', async () => {
    for (const shut of [
      async (t: Own) => {
        await t.cuadra.auth.setup({ profileName: 'Ana', password: 'una clave larga de prueba' });
        await t.cuadra.auth.lock();
      },
      (t: Own) => t.cuadra.auth.lend({ workspaceId: t.ws, pin: '2468' }),
    ]) {
      const t = await book();
      await t.account('Caja secreta', 'cash', 987_600);
      await shut(t);
      for (const [tool, input] of [['contexto_del_libro', {}], ['buscar_movimientos', {}], ['calcular', { operacion: 'sumar', montos: ['1'] }]] as const) {
        const reply = await t.session.call(tool, input);
        expect([reply.ok, reply.show]).toEqual([false, []]);
        expect(reply.text).toBe('{"error":"bloqueada","mensaje":"Cuadra está bloqueada."}');
      }
      expect((await t.session.tools()).length).toBe(TOOLS.length);
    }
  }, 30_000);

  it('un periodo de siglos repartido por día contesta con lo que hay, y enseña lo último', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    for (const date of ['2025-01-03', '2026-06-10']) await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 100, date, description: 'venta' });
    // Del primer movimiento al último hay 524 días: ni uno más, aunque el fin que se pide esté a siglos.
    for (const input of [{ desde: '0001-01-01', hasta: '9999-12-31' }, { desde: '1900-01-01', hasta: '2999-12-31' }, { hasta: '2999-12-31' }, { desde: '0001-01-01', hasta: '2999-12-31' }]) {
      const reply = await t.ask('resumir_dinero', { ...input, agrupar_por: 'dia' });
      const rows = table(reply, 'reparto');
      expect([reply['entro'], rows.at(-1)!['dia'], rows.length, valueAt(reply, 'reparto.total')]).toEqual(['2.00 DOP', '2026-06-10', 50, 524]);
    }
    const empty = await t.ask('resumir_dinero', { desde: '1900-01-01', hasta: '1950-12-31', agrupar_por: 'dia' });
    expect(valueAt(empty, 'reparto.total')).toBe(0);
  }, 20_000);

  it('una lista o un texto enormes se rechazan antes de llegar a la base', async () => {
    const t = await book();
    await t.account('Caja', 'cash');
    for (const input of [
      { cuentas: Array.from({ length: 40_000 }, () => 'Caja') },
      { tipos: Array.from({ length: 100_000 }, () => 'entrada') },
      { texto: 'a '.repeat(100_000) },
      { espacio: 'x'.repeat(1_000_000) },
    ]) {
      expect((await t.refused('buscar_movimientos', input))['error']).toBe('datos_invalidos');
    }
    await t.ask('buscar_movimientos', { texto: 'a '.repeat(100) });
  });

  it('una fecha muy lejana se dice, y no rompe nada', async () => {
    const t = await book();
    await t.ask('ver_historial', { desde: '2026-01-01', hasta: '9999-12-31' });
    await t.ask('buscar_movimientos', { desde: '0001-01-01' });
    for (const [tool, input] of [
      ['consultar_impuestos', { tema: 'tasas', fecha: '9999-12-31' }],
      ['calcular', { operacion: 'mover_fecha', desde: '9999-12-31', numero: '99999' }],
      ['resumir_dinero', { desde: '0001-01-01', hasta: '2026-06-01', comparar: 'periodo_anterior' }],
    ] as const) {
      expect((await t.session.call(tool, input)).text, tool).not.toContain('"fallo"');
    }
    await t.refused('calcular', { operacion: 'dias_entre', hasta: '9999-12-31' });
  });

  it('una lista de parecidos cortada dice cuántos quedan', async () => {
    const t = await book();
    for (let i = 1; i <= 13; i++) await t.account(`Caja ${i}`, 'cash');
    const reply = await t.refused('buscar_movimientos', { cuentas: ['caja'] });
    expect(reply['mensaje']).toContain('y 3 más');
  });
});

describe('para quien no conoce Cuadra', () => {
  it('el artículo no estorba al buscar, y lo que no se parece no se ofrece como parecido', async () => {
    const t = await book();
    await t.account('Ferretería', 'cash');
    await t.account('Caja de la esquina', 'bank');
    expect(valueAt(await t.ask('buscar_movimientos', { cuentas: ['la ferretería'] }), 'buscado.cuentas')).toBe('Ferretería');
    expect((await t.refused('buscar_movimientos', { cuentas: ['la luz'] }))['mensaje']).toContain('Ninguno se le parece');
    // Con un solo parecido entre muchos, los demás no se cuentan como si se parecieran.
    for (let i = 0; i < 12; i++) await t.account(`Sobre ${'abcdefghijkl'[i]}`, 'cash');
    const reply = await t.refused('buscar_movimientos', { cuentas: ['ferreteria central'] });
    expect([reply['mensaje'], String(reply['mensaje']).includes(' más.')]).toEqual([expect.stringContaining('En total hay 14'), false]);
  });

  it('una tarjeta dice su próximo corte o que no lo tiene puesto', async () => {
    const t = await book();
    const con = await t.account('Visa', 'card');
    await t.account('Otra', 'card');
    await t.cuadra.cards.setTerms(con, { closingDay: 30, dueDay: 20 });
    const rows = table(await t.ask('contexto_del_libro', {}), 'cuentas');
    const by = (name: string): Row => rows.find((r) => bare(r['nombre']) === name)!;
    expect(by('Visa')['proximo_corte']).toEqual({ fecha: '2026-06-30', se_paga_antes_de: '2026-07-20' });
    expect(by('Otra')['sin_dias_de_corte']).toContain('No tiene puestos');
  });

  it('la tarjeta se busca donde está: la descripción de contexto_del_libro lo dice', async () => {
    const t = await book();
    const said = (await t.session.tools()).find((x) => x.name === 'contexto_del_libro')!.description;
    expect(said).toContain('hasta cuándo se paga');
    expect(said).not.toContain('No trae movimientos ni deudas.');
  });

  it('dice desde cuándo hay algo anotado y avisa al comparar con un periodo a medias', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 100, date: '2025-11-03', description: 'venta' });
    expect((await t.ask('contexto_del_libro', {}))['anotado_desde']).toBe('2025-11-03');
    const reply = await t.ask('resumir_dinero', { periodo: 'este_año', comparar: 'año_pasado' });
    expect([valueAt(reply, 'periodo_anterior.desde'), reply['ojo_al_comparar']]).toEqual(['2025-01-01', expect.stringContaining('2025-11-03')]);
    // Lo de antes, que era sí o no, sigue valiendo.
    expect(valueAt(await t.ask('resumir_dinero', { comparar: true }), 'periodo_anterior.desde')).toBe('2026-05-01');
    expect((await t.ask('resumir_dinero', { comparar: false }))['periodo_anterior']).toBeUndefined();
  });

  it('con un módulo apagado dice dónde sí está lo que se pregunta', async () => {
    const t = await book();
    const reply = await t.refused('consultar_contabilidad', { tema: 'resultado' });
    expect(reply['mensaje']).toContain('resumir_dinero');
  });

  it('una diferencia por persona no es un saldo, y un campo de número no agrupa', async () => {
    const t = await book();
    await t.cuadra.fields.create({ workspaceId: t.ws, label: 'Persona', type: 'list', role: 'contact' });
    await t.cuadra.fields.create({ workspaceId: t.ws, label: 'Horas', type: 'number' });
    expect((await t.ask('resumir_dinero', { agrupar_por: 'persona' }))['que_es_diferencia']).toContain('No es un saldo');
    expect((await t.refused('resumir_dinero', { agrupar_por: 'campo', campo: 'Horas' }))['mensaje']).toMatch(/número.*buscar_movimientos/u);
  });

  it('una búsqueda sin resultado dice dónde más mirar', async () => {
    const t = await book();
    expect((await t.ask('buscar_movimientos', { texto: 'gasolina' }))['si_no_aparece']).toContain('categorias');
    expect((await t.ask('resumir_dinero', { texto: 'gasolina' }))['si_no_aparece']).toContain('concepto');
    expect((await t.ask('consultar_personas', { buscar: 'pastor' }))['si_no_aparece']).toContain('buscar_movimientos');
  });

  it('lo previsto avisa de que no lleva impuestos, y los importes dicen dónde están', async () => {
    for (const tema of ['proximos', 'saldo_previsto']) {
      expect((await demos.ask('despacho', 'mirar_adelante', { tema }))['sin_impuestos'], tema).toContain('TSS');
      expect((await demos.ask('personal', 'mirar_adelante', { tema }))['sin_impuestos']).toBeUndefined();
    }
    const fiscal = await demos.ask('despacho', 'consultar_impuestos', {});
    expect(fiscal['importes']).toContain('TSS');
    // Lo retenido de ITBIS a otros ya está dentro de lo que se paga con el IT-1.
    expect(valueAt(fiscal, 'itbis.de_donde_sale.mas_lo_que_retuvo_a_otros')).toBe(valueAt(fiscal, 'retuvo_a_otros.itbis'));
    expect(fiscal['importes']).toContain('ya trae dentro el ITBIS retenido a otros');
    expect((await demos.ask('personal', 'mirar_adelante', { tema: 'hasta_el_cobro' }))['nota']).toContain('ahorros');
  });

  it('los conteos de caja salen con su diferencia, o se dice que no hay', async () => {
    const t = await book();
    expect((await t.ask('ver_pendientes', { tema: 'cosas_raras' }))['ultimos_conteos_de_caja']).toContain('No hay ningún conteo');
    const caja = await t.account('Caja', 'cash', 10_000_000);
    await t.cuadra.cash.count({ accountId: caja, countedMinor: 9_965_000 });
    const [count] = (await t.ask('ver_pendientes', { tema: 'cosas_raras' }))['ultimos_conteos_de_caja'] as Row[];
    expect([count!['fecha'], count!['diferencia']]).toEqual([TODAY, '-350.00 DOP']);
  });

  it('si hay conteos de caja más viejos que los que se enseñan, se dice', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash', 10_000);
    const count = () => t.cuadra.cash.count({ accountId: caja, countedMinor: 10_000 });
    for (let i = 0; i < 12; i++) await count();
    expect((await t.ask('ver_pendientes', { tema: 'cosas_raras' }))['hay_conteos_mas_viejos']).toBeUndefined();
    await count();
    const reply = await t.ask('ver_pendientes', { tema: 'cosas_raras' });
    expect([(reply['ultimos_conteos_de_caja'] as Row[]).length, reply['hay_conteos_mas_viejos']]).toEqual([12, expect.stringContaining('ver_historial')]);
  });

  it('una conciliación a medias dice cuánto falta por cuadrar', async () => {
    const t = await book();
    const banco = await t.account('Banco', 'bank', 100_000);
    await t.cuadra.reconciliation.start({ accountId: banco, closingMinor: 130_000, throughDate: TODAY });
    const open = table(await t.ask('ver_pendientes', {}), 'pendientes').find((r) => r['saldo_segun_el_banco'] !== undefined)!;
    expect([open['saldo_segun_el_banco'], open['diferencia_por_cuadrar']]).toEqual(['1300.00 DOP', expect.stringMatching(/DOP$/)]);
  });

  it('la ficha recortada manda a donde sí se ve el resto', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    const field = (await t.cuadra.fields.create({ workspaceId: t.ws, label: 'Persona', type: 'list', role: 'contact' })).value;
    const ana = (await t.cuadra.fields.addOption(field.id, { label: 'Ana' })).value.id;
    for (let i = 0; i < 8; i++) await t.cuadra.transactions.create({ accountId: caja, kind: 'income', amountMinor: 100, date: '2026-06-10', description: `venta ${i}`, values: { [field.id]: { type: 'list', optionId: ana } } });
    expect((await t.ask('consultar_personas', { persona: 'Ana' }))['recortado']).toContain('buscar_movimientos con personas');
  });

  it('un lote sale en el historial con lo que llevaba', async () => {
    const t = await book();
    const caja = await t.account('Caja', 'cash');
    await t.cuadra.transactions.createMany({
      workspaceId: t.ws,
      batch: { source: 'capture', accountId: caja, label: 'del día' },
      drafts: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ accountId: caja, kind: 'income' as const, amountMinor: i * 100, date: '2026-06-10', description: `ofrenda ${i}` })),
      audit: { action: 'batch_create', message: 'audit.batch.capture', params: { kind: 'income' } },
    });
    const batch = table(await t.ask('ver_historial', {}), 'cambios').find((r) => r['movimientos'] !== undefined)!;
    expect([(batch['movimientos'] as Row[]).map((m) => m['monto']).slice(0, 2), batch['mas_movimientos']]).toEqual([['1.00 DOP', '2.00 DOP'], 2]);
  });

  it('pedir el cierre de un mes que no toca se contesta, no se regaña', async () => {
    const t = await book();
    expect((await t.ask('ver_pendientes', { tema: 'cierre_del_mes', mes: '2026-06' }))['cierre']).toContain('aún no termina');
    await t.account('Caja', 'cash', 10_000);
    await t.cuadra.closings.close(t.ws, { throughDate: '2026-03-31' });
    expect((await t.ask('ver_pendientes', { tema: 'cierre_del_mes', mes: '2026-02' }))['cierre']).toContain('ya está cerrado');
  });
});
