import { describe, expect, it } from 'vitest';
import { exactOption, rankOptions } from './comboRank';

const opts = (...labels: Array<string | [string, number]>) =>
  labels.map((l, i) => (typeof l === 'string' ? { value: `o${i}`, label: l } : { value: `o${i}`, label: l[0], uses: l[1] }));
const rank = (options: ReturnType<typeof opts>, text: string, value: string | null = null) => {
  const r = rankOptions(options, text, { create: true, value });
  return { labels: r.rows.map((o) => o.label), enter: r.initial === r.rows.length ? 'crear' : (r.rows[r.initial]?.label ?? null), canCreate: r.canCreate };
};

describe('rankOptions', () => {
  it('sin texto, lo más usado primero y la elegida marcada', () => {
    const list = opts('Agua', ['Luz', 9], ['Renta', 2]);
    expect(rank(list, '').labels).toEqual(['Luz', 'Renta', 'Agua']);
    expect(rank(list, '', 'o2').enter).toBe('Renta');
    expect(rank(list, '').canCreate).toBe(false);
    expect(rank([], '').enter).toBeNull();
  });
  it('filtra sin tildes: primero lo que empieza así, luego lo que lo contiene', () => {
    const list = opts(['Mi café', 50], 'Cafetería', ['Descafeinado', 80], 'Luz');
    expect(rank(list, 'CAFÉ')).toEqual({ labels: ['Cafetería', 'Mi café', 'Descafeinado'], enter: 'Cafetería', canCreate: true });
  });
  it('si hay una igual no se ofrece crear otra', () => {
    expect(rank(opts('Electricidad'), ' electricidad ')).toEqual({ labels: ['Electricidad'], enter: 'Electricidad', canCreate: false });
  });
  it('las parecidas salen arriba y Enter crea', () => {
    expect(rank(opts('Electricidad', 'Agua'), 'electrisidad')).toEqual({ labels: ['Electricidad'], enter: 'crear', canCreate: true });
  });
  it('contenerlo por dentro no basta para que Enter la elija', () => {
    expect(rank(opts('Banana'), 'Ana')).toEqual({ labels: ['Banana'], enter: 'crear', canCreate: true });
  });
  it('en palabras cortas una letra distinta es otra cosa', () => {
    expect(rank(opts('Gas'), 'ga').enter).toBe('Gas');
    expect(rank(opts('Luz', 'Sol'), 'Lu z').labels).toEqual(['Luz']);
    expect(rank(opts('Té'), 'fe').labels).toEqual([]);
  });
  it('no ofrece las desactivadas y sin permiso no crea', () => {
    const list = [{ value: 'a', label: 'Vieja', inactive: true }];
    expect(rankOptions(list, 'vieja', { create: false, value: null })).toEqual({ rows: [], canCreate: false, initial: -1 });
    expect(exactOption(list, 'vieja')).toBeUndefined();
    expect(exactOption(opts('Peña'), 'PENA')?.label).toBe('Peña');
  });
});

describe('los otros nombres de una opción', () => {
  const list = [
    { value: 'a', label: 'Juan Pérez', aliases: [{ text: 'Juancito del colmado', hint: 'Antes «Juancito del colmado»' }] },
    { value: 'b', label: 'Juana', hint: 'Ayer' },
  ];
  it('se encuentra por un nombre de antes, se dice cuál fue y no se ofrece crearla otra vez', () => {
    const found = rankOptions(list, 'juancito del colmado', { create: true, value: null });
    expect(found.rows).toMatchObject([{ value: 'a', label: 'Juan Pérez', hint: 'Antes «Juancito del colmado»' }]);
    expect(found).toMatchObject({ canCreate: false, initial: 0 });
    expect(exactOption(list, 'juancito del colmado')?.value).toBe('a');
  });
  it('a igual coincidencia, el nombre de ahora va primero y la fila queda como estaba', () => {
    const found = rankOptions([{ value: 'x', label: 'Maca', aliases: [{ text: 'Juan', hint: 'Antes «Juan»' }] }, list[1]!, { value: 'c', label: 'Juan' }], 'juan', { create: true, value: null });
    expect(found.rows.map((o) => o.value)).toEqual(['c', 'x', 'b']);
    expect(found.rows[2]).toBe(list[1]);
    expect(exactOption([{ value: 'x', label: 'Maca', aliases: [{ text: 'Juan' }] }, { value: 'c', label: 'Juan' }], 'juan')?.value).toBe('c');
  });
});
