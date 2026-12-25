// Lo que tarda cada herramienta con 50 000 movimientos: menos de 300 ms, porque el modelo pide varias seguidas. Los
// tiempos reales se imprimen; los planes, sin cronómetro, están en queryPlans.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpuNow, underLoad } from '../../test/cpu';
import { BIG, bigBook } from './big.testkit';
import { READ_TOOLS } from './coverage';
import { valueAt } from './questions.testkit';
import type { Door } from './write';

const BUDGET_MS = 300;
let book: Awaited<ReturnType<typeof bigBook>>;
const lines: string[] = [];
beforeAll(async () => {
  book = await bigBook();
}, 120_000);
afterAll(async () => {
  console.log(lines.join('\n'));
  await book.t.driver.close();
});

const CALLS: Record<(typeof READ_TOOLS)[number], readonly object[]> = {
  contexto_del_libro: [{}, { fecha: '2025-12-31' }],
  buscar_movimientos: [{}, { texto: 'gasolina', limite: 50 }, { orden: 'monto_mayor', limite: 50 }, { periodo: 'este_año', tipos: ['salida'], monto_min: '1500' }],
  resumir_dinero: [
    {}, { periodo: 'todo', agrupar_por: 'categoria' }, { periodo: 'todo', agrupar_por: 'persona' }, { periodo: 'todo', agrupar_por: 'mes' }, { periodo: 'este_año', agrupar_por: 'dia' },
    { periodo: 'este_año', agrupar_por: 'categoria', comparar: 'periodo_anterior' }, { periodo: 'ultimos_12_meses', agrupar_por: 'gastos_pequeños' }, { texto: 'cafe', periodo: 'todo' },
  ],
  mirar_adelante: [{ tema: 'proximos' }, { tema: 'fijos' }, { tema: 'saldo_previsto', dias: 90 }, { tema: 'hasta_el_cobro' }, { tema: 'presupuesto' }, { tema: 'metas' }, { tema: 'suscripciones' }],
  ver_pendientes: [{}, { tema: 'cierre_del_mes' }, { tema: 'preguntas_del_contador' }, { tema: 'cosas_raras' }],
  consultar_personas: [{}, { persona: 'Cooperativa del Valle' }, { tema: 'estado_de_cuenta', persona: 'Cooperativa del Valle' }, { tema: 'deudas' }, { tema: 'facturas' }, { tema: 'atrasos' }, { tema: 'sanes' }],
  consultar_impuestos: [{}, { tema: 'por_arreglar' }, { tema: 'comprobantes' }, { tema: 'tasas' }],
  consultar_contabilidad: [
    {}, { tema: 'resultado', comparar: 'año_pasado' }, { tema: 'balance', comparar: 'año_pasado' }, { tema: 'flujo_de_efectivo', periodo: 'este_año' }, { tema: 'balanza', periodo: 'todo' },
    { tema: 'mayor', cuenta: 'Caja chica', periodo: 'todo' }, { tema: 'catalogo' }, { tema: 'revision', periodo: 'todo' },
  ],
  ver_historial: [{}, { periodo: 'todo', limite: 50 }, { periodo: 'todo', que_se_hizo: ['anulado'] }, { periodo: 'todo', solo_ia: true }],
  calcular: [{ operacion: 'sumar', montos: ['100', '250.50'] }],
};

describe('con 50 000 movimientos', () => {
  it('el libro es el que se dice', async () => {
    const reply = JSON.parse((await book.session.call('buscar_movimientos', { limite: 1 })).text) as unknown;
    expect(valueAt(reply, 'movimientos.total')).toBeGreaterThan(BIG);
  });
  it.each(READ_TOOLS)('%s', async (tool) => {
    const slow: string[] = [];
    for (const input of CALLS[tool]) {
      let [cpu, wall] = [Infinity, Infinity];
      let first = 0;
      // Si se pasa, se repite: el mínimo de más vueltas se acerca a lo que cuesta en calma, y lo que de verdad es lento no baja.
      for (let i = 0; i < 3 || (i < 10 && cpu > underLoad(BUDGET_MS)); i += 1) {
        const [c, w] = [cpuNow(), performance.now()];
        const reply = await book.session.call(tool, input);
        const took = performance.now() - w;
        if (i === 0) first = took;
        [cpu, wall] = [Math.min(cpu, cpuNow() - c), Math.min(wall, took)];
        expect(reply.ok, reply.text).toBe(true);
      }
      lines.push(`${tool} ${JSON.stringify(input)}: ${wall.toFixed(0)} ms, ${cpu.toFixed(0)} de procesador (la primera, ${first.toFixed(0)} ms)`);
      if (cpu > underLoad(BUDGET_MS)) slow.push(`${JSON.stringify(input)}: ${cpu.toFixed(0)} ms de procesador`);
    }
    expect(slow).toEqual([]);
  });
});

/** Un ensayo abre una transacción, hace lo pedido y la deshace: mientras dura, nadie más escribe. */
const REHEARSE_MS = 2_000;
const DOOR: Door = { connection: null, actor: { via: 'assistant', client: 'Claude', model: null }, level: async () => 'record', limit: async () => 100_000_000 };

describe('ensayar con 50 000 movimientos', () => {
  const expense = (n: number) => ({ tipo: 'salida', monto: `${String(150 + n)}.00`, concepto: `Compra de papel ${String(n)}`, cuenta: 'Caja chica' });
  const found = async (): Promise<string> => /mov_[a-z2-9]{4}_\d+/.exec((await book.session.call('buscar_movimientos', { texto: 'gasolina', limite: 1 })).text)![0];
  it.each<[string, string, () => Promise<object> | object]>([
    ['un gasto', 'anotar_movimientos', () => ({ movimientos: [expense(1)] })],
    ['veinte gastos', 'anotar_movimientos', () => ({ movimientos: Array.from({ length: 20 }, (_, i) => expense(i)) })],
    ['anular uno', 'corregir_movimientos', async () => ({ cambios: [{ movimiento: await found(), anular: true }] })],
    ['una persona', 'guardar_persona', () => ({ personas: [{ nombre: 'Persona Nueva de Prueba', tipo: 'cliente' }] })],
    ['un abono', 'deudas_y_cobros', () => ({ operaciones: [{ que: 'abono', persona: 'Cooperativa del Valle', lado: 'me_deben', monto: '10.00', cuenta: 'Caja chica' }] })],
  ])('%s', async (name, tool, input) => {
    const asked = await input();
    let [cpu, wall] = [Infinity, Infinity];
    for (let i = 0; i < 3; i += 1) {
      const [c, w] = [cpuNow(), performance.now()];
      const reply = await book.session.call(tool, asked, { door: DOOR, mode: 'rehearse' });
      [cpu, wall] = [Math.min(cpu, cpuNow() - c), Math.min(wall, performance.now() - w)];
      expect(reply.ok, reply.text).toBe(true);
    }
    lines.push(`ensayar ${name}: ${wall.toFixed(0)} ms, ${cpu.toFixed(0)} de procesador`);
    expect(cpu).toBeLessThan(underLoad(REHEARSE_MS));
  });
});
