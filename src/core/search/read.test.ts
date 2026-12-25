// Lo que se escribe para buscar, leído. Hoy es martes 22 de diciembre de 2026.
import { describe, expect, it } from 'vitest';
import { readAsName, readQuery, saysWords, withoutPiece, type QueryPiece } from './read';

const TODAY = '2026-12-22';

/** Un trozo en una línea: `word:luz`, `amount:2150`, `amount:2150.50`, `date:2026-01-01..2026-01-31`. */
function line(p: QueryPiece): string {
  if (p.type === 'word') return `word:${p.terms.join('|')}`;
  if (p.type === 'amount') return `amount:${p.whole}${p.frac === '' ? '' : `.${p.frac}`}`;
  return p.from === p.to ? `date:${p.from}` : `date:${p.from}..${p.to}`;
}

const read = (text: string) => readQuery(text, TODAY).map(line);

describe('readQuery: palabras', () => {
  it.each<[string, string[]]>([
    ['', []],
    ['   ', []],
    ['luz', ['word:luz']],
    ['Café  SANTO Domingo', ['word:cafe', 'word:santo', 'word:domingo']],
    ['«luz», del local', ['word:luz', 'word:local']],
    ['de', ['word:de']],
    ['la de', ['word:la', 'word:de']],
    ['B0100000123', ['word:b0100000123']],
    ['ncf B0100000123', ['word:b0100000123']],
    ['rnc 101-02345-6', ['word:101-02345-6']],
    ['00012345', ['word:00012345']],
    ['131234567', ['word:131234567']],
    ['ncf', ['word:ncf']],
    ['factura n.º 12', ['word:factura', 'word:12']],
    // Tras el nombre de un documento, un número suelto es el suyo; con moneda o separadores, dinero.
    ['factura 7', ['word:factura', 'word:7']],
    ['cotización 12', ['word:cotizacion', 'word:12']],
    ['nota de crédito 3', ['word:nota', 'word:credito', 'word:3']],
    ['factura RD$500', ['word:factura', 'amount:500']],
    ['factura 1,500', ['word:factura', 'amount:1500']],
    // La puntuación suelta no es una palabra que haya que encontrar.
    ['– luz · agua …', ['word:luz', 'word:agua']],
    // Solo signos es eso, no «todo».
    ['-', ['word:-']],
    ['(', ['word:(']],
    ['...', ['word:...']],
    ['$', ['word:$']],
    ['««', ['word:««']],
  ])('%s', (text, expected) => expect(read(text)).toEqual(expected));
});

describe('readQuery: montos', () => {
  it.each<[string, string[]]>([
    ['2150', ['amount:2150']],
    ['2,150', ['amount:2150']],
    ['2,150.50', ['amount:2150.50']],
    ['2150.5', ['amount:2150.5']],
    ['RD$2,150', ['amount:2150']],
    ['rd$ 2,150.00', ['amount:2150.00']],
    ['2150 pesos', ['amount:2150']],
    ['2 mil', ['amount:2000']],
    ['2 mil 500', ['amount:2500']],
    ['Juana 500', ['word:juana', 'amount:500']],
    ['350 de hielo', ['amount:350', 'word:hielo']],
  ])('%s', (text, expected) => expect(read(text)).toEqual(expected));

  it('un monto vale también por su texto, con y sin separadores', () => {
    const terms = (text: string) => [...readQuery(text, TODAY)[0]!.terms].sort();
    // Escrito de una forma, se encuentra escrito de cualquiera.
    expect(terms('2,150')).toEqual(['2,150', '2.150', '2150']);
    expect(terms('2150')).toEqual(terms('2,150'));
    expect(terms('2.150')).toEqual(terms('2,150'));
    expect(terms('2,150.50')).toEqual(['2,150.50', '2150.50']);
    expect(readQuery('2 mil', TODAY)[0]!.terms).toEqual(['2 mil']);
  });
});

describe('readQuery: fechas', () => {
  it.each<[string, string[]]>([
    ['enero', ['date:2026-01-01..2026-01-31']],
    ['diciembre', ['date:2026-12-01..2026-12-31']],
    ['luz enero', ['word:luz', 'date:2026-01-01..2026-01-31']],
    ['marzo 2025', ['date:2025-03-01..2025-03-31']],
    ['marzo de 2025', ['date:2025-03-01..2025-03-31']],
    ['ene 2025', ['date:2025-01-01..2025-01-31']],
    ['en febrero', ['date:2026-02-01..2026-02-28']],
    ['este mes', ['date:2026-12-01..2026-12-31']],
    ['el mes pasado', ['date:2026-11-01..2026-11-30']],
    ['este año', ['date:2026-01-01..2026-12-31']],
    ['año pasado', ['date:2025-01-01..2025-12-31']],
    ['año 2024', ['date:2024-01-01..2024-12-31']],
    ['esta semana', ['date:2026-12-21..2026-12-27']],
    ['la semana pasada', ['date:2026-12-14..2026-12-20']],
    ['ayer', ['date:2026-12-21']],
    ['ayer banco', ['date:2026-12-21', 'word:banco']],
    ['15/3', ['date:2026-03-15']],
    ['15 de marzo', ['date:2026-03-15']],
    ['15 de marzo de 2025', ['date:2025-03-15']],
    ['el 15', ['date:2026-12-15']],
    // Abreviaturas sueltas y palabras a medias siguen siendo palabras.
    ['ene', ['word:ene']],
    ['mar', ['word:mar']],
    ['enero 500', ['date:2026-01-01..2026-01-31', 'amount:500']],
  ])('%s', (text, expected) => expect(read(text)).toEqual(expected));

  it('el texto alternativo de una fecha son sus palabras', () => {
    expect(readQuery('15 de marzo', TODAY)[0]!.terms).toEqual(['15', 'marzo']);
    expect(readQuery('ayer', TODAY)[0]!.terms).toEqual(['ayer']);
  });
});

describe('readQuery: el calendario del espacio', () => {
  it.each<[string, string]>([
    ['este mes', 'date:2026-12-15..2027-01-14'],
    ['el mes pasado', 'date:2026-11-15..2026-12-14'],
    ['diciembre', 'date:2026-12-15..2027-01-14'],
    ['este año', 'date:2026-01-15..2027-01-14'],
    ['esta semana', 'date:2026-12-20..2026-12-26'],
    ['la semana pasada', 'date:2026-12-13..2026-12-19'],
  ])('%s', (text, expected) => expect(readQuery(text, TODAY, { monthStart: 15, weekStart: 7 }).map(line)).toEqual([expected]));
});

describe('readQuery: trozos', () => {
  it('un texto pegado entero es una sola frase, sin reventar', () => {
    expect(readQuery('palabra '.repeat(1000), TODAY)).toHaveLength(1);
    expect(readQuery('a'.repeat(5000), TODAY)[0]!.terms[0]!.length).toBeLessThanOrEqual(100);
  });

  it('cada trozo señala su sitio en lo escrito y se puede quitar', () => {
    const text = 'Luz  enero 2,150';
    const pieces = readQuery(text, TODAY);
    expect(pieces.map((p) => p.raw)).toEqual(['Luz', 'enero', '2,150']);
    expect(withoutPiece(text, pieces[1]!)).toBe('Luz 2,150');
    expect(withoutPiece(text, pieces[2]!)).toBe('Luz enero');
    expect(withoutPiece('luz', readQuery('luz', TODAY)[0]!)).toBe('');
  });

  it('quitar un monto quita también su moneda', () => {
    const [, p] = readQuery('hielo RD$ 350', TODAY);
    expect(withoutPiece('hielo RD$ 350', p!)).toBe('hielo');
  });
});

describe('readAsName: el número de un nombre delante de un mes', () => {
  const named = (text: string) => readAsName(text, TODAY)?.map(line) ?? null;

  it('el número va con la palabra de delante y queda el mes', () => {
    expect(named('Caja 2 marzo')).toEqual(['word:caja 2', 'date:2026-03-01..2026-03-31']);
    expect(named('Tienda 24 de marzo')).toEqual(['word:tienda 24', 'date:2026-03-01..2026-03-31']);
    expect(named('caja 2 marzo 2025')).toEqual(['word:caja 2', 'date:2025-03-01..2025-03-31']);
    expect(named('gasto caja chica 2 mayo')).toEqual(['word:gasto', 'word:caja', 'word:chica 2', 'date:2026-05-01..2026-05-31']);
    expect(readAsName('Caja  2 marzo', TODAY)!.map((p) => p.raw)).toEqual(['Caja  2', 'marzo']);
  });

  it('sin palabra delante, con «el» o sin el mes entero no hay otra lectura', () => {
    for (const text of ['2 marzo', 'luz el 2 de marzo', 'pago de 2 marzo', 'caja 2 mar', 'ayer 2 marzo', 'caja 2', 'luz marzo']) expect(named(text), text).toBeNull();
  });

  it('las palabras de un nombre, seguidas y enteras', () => {
    expect(saysWords('caja 2', 'caja 2 (gastos)')).toBe(true);
    expect(saysWords('caja 2', 'caja 20')).toBe(false);
    expect(saysWords('chica 2', 'caja chica 2')).toBe(true);
  });
});
