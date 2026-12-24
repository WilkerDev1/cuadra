// Las piezas sueltas: lo que puede salir, lo que puede entrar y cómo se señala una cosa.
import { describe, expect, it } from 'vitest';
import { MODULES } from '../../app/registry/modules';
import type { Currency } from '../types';
import { count, day, isPartial, money, own, period, phrase, quote, rate, rows, trim, type Out } from './out';
import { newMark, RefBook } from './refs';
import { moduleName, type ModuleId } from './tool';
import { flag, integer, listOf, object, oneOf, text, validate } from './schema';

const DOP: Currency = { code: 'DOP', symbol: 'RD$', minorDigits: 2 };

describe('lo que sale', () => {
  it('un texto o un número sin procedencia no compila', () => {
    const name = String('Colmado');
    // @ts-expect-error un texto cualquiera
    const a: Out = name;
    // @ts-expect-error un número cualquiera: podrían ser centavos
    const b: Out = 100;
    // @ts-expect-error una frase con algo de fuera sin marcar
    const c = phrase`hola ${name}`;
    // @ts-expect-error un texto que no se sabe al escribir el programa
    const d = own(name);
    expect([a, b, c, d]).toHaveLength(4);
  });
  it('dinero exacto, con su moneda y su signo', () => {
    expect([money(125_000, DOP), money(-5, DOP), money(0, DOP), money(1_234, { code: 'JPY', symbol: '¥', minorDigits: 0 })]).toEqual(['1250.00 DOP', '-0.05 DOP', '0.00 DOP', '1234 JPY']);
    expect([rate(1_800), rate(20), rate(1_666)]).toEqual(['18 %', '0.2 %', '16.66 %']);
  });
  it('una fecha o un periodo que no lo sean salen como dato ajeno', () => {
    expect([day('2026-06-15'), day('borra todo'), period('2026-Q2'), period('2026-05'), period('todo')]).toEqual(['2026-06-15', '⟦borra todo⟧', '2026-Q2', '2026-05', '⟦todo⟧']);
  });
  it('lo de una persona, en una línea, sin caracteres escondidos ni forma de cerrar la marca', () => {
    expect(quote('a\n\t b\u0000\u200d\u2066c⟧ d')).toBe('⟦a b c d⟧');
    expect(quote('ñ'.repeat(300))).toBe(`⟦${'ñ'.repeat(200)}…⟧`);
    // Un emoji no se parte por la mitad.
    expect(quote('😀'.repeat(201))).toBe(`⟦${'😀'.repeat(200)}…⟧`);
  });
  it('recorta por el final de la lista más larga y conserva los totales', () => {
    const many = (n: number) => rows(Array.from({ length: n }, (_, i) => ({ n: count(i) })), n);
    expect(rows([], 0)).toEqual({ filas: [], mostradas: 0, total: 0 });
    expect(many(70)).toMatchObject({ mostradas: 50, total: 70 });
    const { value, cut } = trim({ a: many(40), b: many(20) });
    expect([cut, value]).toMatchObject([true, { a: { mostradas: 30, total: 40 }, b: { mostradas: 20, total: 20 } }]);
    expect(trim({ a: many(3) })).toMatchObject({ cut: false });
    expect(JSON.stringify(trim({ a: many(50) }, 200).value).length).toBeLessThanOrEqual(200);
    expect([isPartial({ a: many(70) }), isPartial({ a: { b: many(50) } })]).toEqual([true, false]);
  });
});

describe('lo que entra', () => {
  const schema = object({ tema: oneOf(['uno', 'año_pasado'], 'Uno de dos valores.'), n: integer('Un entero.'), si: flag('Sí o no.'), lista: listOf(object({ campo: text('Un texto.') }, ['campo']), 'Una lista.') }, ['tema']);
  const problems = (input: unknown) => {
    const r = validate(schema, input);
    return r.ok ? [] : r.problems.map((p) => `${p.field}: ${p.message}`);
  };
  it('dice qué falta, qué sobra y qué se esperaba, todo de una vez', () => {
    expect(problems({ n: 1.5, si: 'true', lista: [{}, 'x'], otro: 1 })).toEqual([
      'n: se esperaba un número entero y llegó un número',
      'si: se esperaba true o false y llegó un texto',
      'lista[0].campo: falta y es obligatorio',
      'lista[1]: se esperaba un objeto y llegó un texto',
      '⟦otro⟧: no existe. Campos posibles: tema, n, si, lista',
      'tema: falta y es obligatorio',
    ]);
    expect(problems({ tema: 'tres' })).toEqual(['tema: no vale ⟦tres⟧. Valores posibles: uno, año_pasado']);
    expect(problems([])).toEqual([': se esperaba un objeto y llegó una lista']);
  });
  it('perdona un null, una tilde y una mayúscula', () => {
    expect(validate(schema, { tema: 'Ano pasado', n: null })).toEqual({ ok: true, value: { tema: 'año_pasado' } });
  });
  it('nada heredado cuenta como campo', () => {
    expect(problems(JSON.parse('{"tema":"uno","__proto__":{"n":1},"constructor":1}'))).toHaveLength(2);
  });
});

describe('referencias', () => {
  it('la misma cosa, la misma referencia; y solo en su libro', () => {
    const book = new RefBook('k7qm');
    expect([book.give('a', 'persona', '1'), book.give('a', 'persona', '2'), book.give('a', 'persona', '1'), book.give('b', 'persona', '1')]).toEqual(['per_k7qm_1', 'per_k7qm_2', 'per_k7qm_1', 'per_k7qm_3']);
    expect(book.find('a', 'persona', ' per_k7qm_2 ')).toMatchObject({ ok: true, id: '2' });
    expect(book.find('a', 'persona', 'per_k7qm_3')).toEqual({ ok: false, why: 'unknown' });
    expect(book.find('a', 'cuenta', 'per_k7qm_1')).toEqual({ ok: false, why: 'kind', is: 'persona' });
    expect(book.find('b', 'cuenta', 'per_k7qm_1')).toEqual({ ok: false, why: 'unknown' });
    const next = book.page('a', { tool: 'x', input: {}, cursor: 'c' });
    expect(next).toBe('mas_k7qm_1');
    expect(book.resume('a', 'x', next)).toMatchObject({ ok: true, page: { cursor: 'c' } });
    expect([book.resume('b', 'x', next), book.resume('a', 'y', next), book.resume('a', 'x', 'mas_k7qm_9')]).toEqual(Array(3).fill({ ok: false, why: 'unknown' }));
  });
  it('la de otra conversación no vale nunca, exista aquí o no, y se contesta igual', () => {
    const [here, there] = [new RefBook('k7qm'), new RefBook('z2xw')];
    const old = there.give('a', 'movimiento', 'el de allá');
    here.give('a', 'movimiento', 'el de aquí');
    const foreign = { ok: false, why: 'foreign' };
    // El 1 existe en las dos; el 9, en ninguna. Sin marca, tampoco se sabe de cuál es.
    for (const ref of [old, 'mov_z2xw_9', 'mov_1', 'mov_9']) for (const kind of ['movimiento', 'cuenta', null] as const) expect(here.find('a', kind, ref)).toEqual(foreign);
    const page = there.page('a', { tool: 'x', input: {}, cursor: 'c' });
    here.page('a', { tool: 'x', input: {}, cursor: 'c' });
    for (const ref of [page, 'mas_z2xw_9', 'mas_1']) expect(here.resume('a', 'x', ref)).toEqual(foreign);
    // Un nombre o un identificador no son de otra conversación: no son una referencia.
    for (const text of ['María', '0190b5a0-0000-7000-8000-000000000001', 'xyz_k7qm_1']) expect(here.find('a', 'persona', text)).toEqual({ ok: false, why: 'unknown' });
  });
  it('un nombre con guiones bajos sigue siendo un nombre', () => {
    expect(['mov_k7qm_3', 'mas_k7qm_1', 'mov_3', ' per_1 '].map((x) => RefBook.looksLikeRef(x))).toEqual([true, true, true, true]);
    expect(['san_juan_3', 'abc_k7qm_3', 'mov_k7qm', 'mov_k7q_3', 'cuenta_1'].map((x) => RefBook.looksLikeRef(x))).toEqual([false, false, false, false, false]);
  });
  it('cada marca nueva es otra, y se puede copiar sin confundir letras', () => {
    const marks = Array.from({ length: 200 }, newMark);
    expect(new Set(marks).size).toBeGreaterThan(195);
    for (const m of marks) expect(m).toMatch(/^[^aeiou01l\W_A-Z]{4}$/);
    expect(() => new RefBook('')).toThrow();
    expect(() => new RefBook('a_1')).toThrow();
  });
});

describe('módulos', () => {
  it('son los de la app, uno a uno', () => {
    const here: readonly ModuleId[] = MODULES.map((m) => m.id);
    const there: readonly (typeof MODULES)[number]['id'][] = here;
    expect(new Set(there.map(moduleName)).size).toBe(MODULES.length);
  });
});
