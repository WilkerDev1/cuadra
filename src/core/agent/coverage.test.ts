// `coverage.ts` tiene que decir la verdad: todo método decidido, y cada herramienta llamando a lo que ahí pone. Que falte
// uno lo impide el compilador; que sobre o mienta, esto.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COVERAGE, PREPARES, READS, readerOf, READ_TOOLS, WRITE_TOOLS, type Coverage, type Decision } from './coverage';
import { CASES, QUESTIONS } from './questions.testkit';
import { openDemos, ref, type Demos } from './session.testkit';
import type { ModuleId } from './tool';

type Service = Record<string, unknown>;
const decisions = (): [string, Decision][] =>
  Object.entries(COVERAGE as Record<string, Service>).flatMap(([service, d]) => ('do' in d ? [[service, d as unknown as Decision]] : Object.entries(d).map(([m, x]) => [`${service}.${m}`, x as Decision] as [string, Decision])));

describe('coverage.ts', () => {
  const called = new Map<string, Set<string>>();
  let current = '';
  let demos: Demos;
  beforeAll(async () => {
    // Un cuadra que apunta quién llama a qué.
    const spy = <T extends object>(target: T, path: string): T =>
      new Proxy(target, {
        get(on, key, self) {
          const value = Reflect.get(on, key, self) as unknown;
          if (typeof key !== 'string') return value;
          const name = path === '' ? key : `${path}.${key}`;
          if (typeof value === 'function') {
            return (...args: unknown[]) => {
              if (current !== '') (called.get(name) ?? called.set(name, new Set()).get(name)!).add(current);
              return (value as (...a: unknown[]) => unknown).apply(on, args);
            };
          }
          return typeof value === 'object' && value !== null && path === '' ? spy(value, name) : value;
        },
      });
    demos = await openDemos((t) => spy(t.cuadra, ''));
    for (const c of [...QUESTIONS, ...CASES]) {
      current = c.herramienta;
      await demos.ask(c.libro, c.herramienta, c.entrada);
    }
    // Lo que se pide con una referencia de antes.
    const ws = demos.spaces.colmado;
    const category = (await demos.cuadra.fields.list(ws)).find((f) => f.role === 'category')!;
    const [one, other] = category.options.filter((o) => o.appliesTo === 'out');
    const cash = (await demos.cuadra.accounts.list(ws)).find((a) => a.name === 'Caja')!;
    current = '';
    await demos.cuadra.transactions.createSplit({
      accountId: cash.id, kind: 'expense', amountMinor: 1_000, date: '2026-06-15', description: 'Recibo en dos partes',
      parts: [one!, other!].map((o) => ({ amountMinor: 500, values: { [category.id]: { type: 'list' as const, optionId: o.id } } })),
    });
    const first = async (libro: 'colmado' | 'despacho', entrada: object): Promise<string> => {
      const found = (await demos.ask(libro, 'buscar_movimientos', { ...entrada, limite: 1 })) as { movimientos: { filas: { ref: string }[] } };
      return found.movimientos.filas[0]!.ref;
    };
    current = 'buscar_movimientos';
    const part = await first('colmado', { texto: 'recibo en dos partes' });
    const taxed = await first('despacho', { tipos: ['salida'], personas: ['Imprenta Litográfica del Caribe'] });
    await demos.ask('colmado', 'buscar_movimientos', { movimiento: part });
    await demos.ask('despacho', 'buscar_movimientos', { movimiento: taxed });
    current = 'ver_historial';
    await demos.ask('colmado', 'ver_historial', { de: part });
    await demos.ask('colmado', 'ver_historial', { de: ref('deu', 1) });
    current = '';
  });
  afterAll(() => demos.driver.close());

  it('un método sin decidir no compila', () => {
    const { count: _, ...audit } = COVERAGE.audit;
    // @ts-expect-error falta audit.count
    const missing: Coverage = { ...COVERAGE, audit };
    const { sans: __, ...rest } = COVERAGE;
    // @ts-expect-error falta un servicio entero
    const without: Coverage = rest;
    expect([missing, without]).toHaveLength(2);
  });

  it('están todos los que hay de verdad, y ninguno de más', () => {
    const real = Object.entries(demos.cuadra as unknown as Record<string, unknown>).flatMap(([service, value]) =>
      typeof value === 'function' ? [service] : Object.keys(value as object).map((m) => `${service}.${m}`),
    );
    expect(decisions().map(([name]) => name).sort()).toEqual(real.sort());
  });

  it('cada herramienta de leer llama a lo que pone, y todo lo que pone', () => {
    const claimed = Object.fromEntries([...READS].map(([name, tools]) => [name, [...tools].sort()]));
    // La app pregunta sola por los módulos del libro antes de cada llamada, y la sesión por el bloqueo: no son de ninguna herramienta.
    const seen = Object.fromEntries([...called].filter(([name]) => name !== 'templates.list' && name !== 'auth.status').map(([name, tools]) => [name, [...tools].sort()]));
    expect(seen).toEqual(claimed);
  });

  it('lo que tienen en la mano no puede escribir', () => {
    const reader = readerOf(demos.cuadra) as unknown as Record<string, Service>;
    const names = Object.entries(reader).flatMap(([service, methods]) => Object.keys(methods).map((m) => `${service}.${m}`));
    expect(names.sort()).toEqual([...READS.keys(), ...PREPARES].sort());
    expect(PREPARES).toEqual(['transactions.fillContext', 'views.list', 'schedules.linkCandidates', 'schedules.noted', 'taxes.suggest', 'invoices.defaults', 'invoices.suggestLines', 'cash.compare', 'cash.explain']);
    expect(names.filter((n) => /\.(create|update|void|restore|set|add|remove|delete|post|close|apply|seed|commit|mark|put|take)/i.test(n))).toEqual([]);
    expect(Object.isFrozen(reader) && Object.values(reader).every(Object.isFrozen)).toBe(true);
  });

  it('cada herramienta tiene algo que hacer, y lo que no hace ninguna dice por qué', () => {
    const all = decisions().map(([, d]) => d);
    expect([...new Set(all.flatMap((d) => (d.do === 'lee' ? d.tools : [])))].sort()).toEqual(READ_TOOLS.filter((t) => t !== 'calcular' || READS.get('taxes.list')!.includes('calcular')).sort());
    expect([...new Set(all.flatMap((d) => (d.do === 'escribe' ? [d.tool] : [])))].sort()).toEqual([...WRITE_TOOLS].sort());
    expect(decisions().filter(([, d]) => (d.do === 'fuera' || d.do === 'pantalla') && d.why.length < 20)).toEqual([]);
  });

  it('cada módulo se contesta en alguna herramienta, y apagado lo dice', async () => {
    // Un módulo nuevo sin su línea aquí no compila.
    const asks: Record<ModuleId, readonly [tool: string, input: object]> = {
      invoices: ['consultar_personas', { tema: 'facturas' }],
      taxes: ['consultar_impuestos', {}],
      books: ['consultar_contabilidad', {}],
      budget: ['mirar_adelante', { tema: 'presupuesto' }],
      goals: ['mirar_adelante', { tema: 'metas' }],
      subscriptions: ['mirar_adelante', { tema: 'suscripciones' }],
      small_spend: ['resumir_dinero', { agrupar_por: 'gastos_pequeños' }],
      san: ['consultar_personas', { tema: 'sanes' }],
    };
    const ws = demos.spaces.despacho;
    const before = (await demos.cuadra.settings.allWs(ws)).modules;
    for (const on of [true, false]) {
      await demos.cuadra.settings.setWs(ws, 'modules', Object.fromEntries(Object.keys(asks).map((id) => [id, on])));
      const offered = (await demos.session('despacho').tools()).map((t) => t.name);
      expect(offered.includes('consultar_impuestos') && offered.includes('consultar_contabilidad')).toBe(on);
      for (const [id, [tool, input]] of Object.entries(asks)) {
        const reply = await demos.session('despacho').call(tool, input);
        expect([id, reply.ok, (JSON.parse(reply.text) as { error?: string }).error], reply.text).toEqual([id, on, on ? undefined : 'modulo_apagado']);
      }
    }
    await demos.cuadra.settings.setWs(ws, 'modules', before);
  });
});
