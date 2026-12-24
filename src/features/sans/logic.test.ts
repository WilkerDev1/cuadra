import { describe, expect, it } from 'vitest';
import { sanBoard, sanState, sanTurns, type SanTerms, type SanView } from '../../core';
import { askOf, lineOf, newSanPath, nextMove, passedRounds, roundOf, roundsAhead, ruleOf, shortNames, splitRounds } from './logic';

const terms: SanTerms = { quotaMinor: 200_000, numbers: 4, mine: [2], freq: 'month', every: 1, days: null, startDate: '2026-01-10', priorRounds: 0 };
const TODAY = '2026-03-01';
const san = (put: number, hand: number, over: Partial<SanView> = {}, t = terms): SanView => ({
  id: 's', accountId: 'cuenta', workspaceId: 'w', name: 'San', holderId: null, organizer: false, notes: '', terms: t, closedAt: null,
  state: t.mine.length === 0 ? null : sanState(t, { putMinor: put * 200_000, receivedMinor: hand * 800_000 }, TODAY),
  turns: sanTurns(t).map((x) => ({ ...x, name: null })), contribution: null, moves: [], board: null, ...over,
});

describe('san en una línea', () => {
  it('la mano que ya tocaba va antes que las cuotas', () => {
    expect(lineOf(san(1, 0))).toEqual({ kind: 'handLate', date: '2026-02-10' });
    expect(nextMove(san(1, 0), TODAY)).toBe('receive');
  });
  it('después de cobrar, queda poner', () => {
    expect(lineOf(san(1, 1))).toEqual({ kind: 'late', rounds: 1 });
    expect(nextMove(san(2, 1), TODAY)).toBe('put');
    expect(lineOf(san(4, 1))).toEqual({ kind: 'done' });
    expect(nextMove(san(4, 1), TODAY)).toBe('close');
  });
  it('quien solo lo organiza ve quién falta y no tiene cuota', () => {
    const only = { ...terms, mine: [] };
    const paid = [1, 2, 3, 4].flatMap((n) => [{ round: 1, number: n }, ...(n > 1 ? [{ round: 2, number: n }] : [])]);
    const s = san(0, 0, { organizer: true, board: sanBoard(only, paid, TODAY) }, only);
    expect(lineOf(s)).toEqual({ kind: 'missing', count: 1 });
    expect(nextMove(s, TODAY)).toBeNull();
    expect(roundOf(s)).toBe(3);
  });
  it('cerrado no ofrece nada', () => expect(nextMove(san(1, 0, { closedAt: '2026-02-01T00:00:00Z' }), TODAY)).toBeNull());
});

describe('las rondas, cobradas y por cobrar', () => {
  const numbers = (s: SanView) => { const { collected, coming } = splitRounds(s, TODAY); return [collected, coming].map((l) => l.map((r) => r.number)); };
  it('la mía es cobrada cuando anoto la mano, no cuando pasa su día', () => {
    expect(numbers(san(2, 0))).toEqual([[1], [2, 3, 4]]);
    expect(numbers(san(2, 1))).toEqual([[1, 2], [3, 4]]);
  });
  it('la de hoy todavía no, y con dos números míos se cobran en orden', () => {
    expect(numbers(san(0, 0, {}, { ...terms, mine: [4], startDate: '2026-02-01' }))).toEqual([[1], [2, 3, 4]]);
    expect(numbers(san(2, 1, {}, { ...terms, mine: [1, 2] }))).toEqual([[1], [2, 3, 4]]);
  });
});

describe('nombres cortos en la rueda', () => {
  it('el primero que distingue, sin quedarse en «Doña» ni en «El de»', () => {
    expect(shortNames(['Doña Mercedes Peña', 'El de contabilidad', 'Wilfredo', null])).toEqual(['Doña Mercedes', 'El de contabilidad', 'Wilfredo', '']);
  });
  it('si dos chocan, siguen hasta que se distinguen; iguales del todo, enteros', () => {
    expect(shortNames(['Juan Pérez', 'juan Gómez Díaz', 'Ana María', 'Ana María'])).toEqual(['Juan Pérez', 'juan Gómez', 'Ana María', 'Ana María']);
    expect(shortNames(['Ana', 'Ana de la Cruz'])).toEqual(['Ana', 'Ana de la Cruz']);
  });
});

describe('las rondas que vienen', () => {
  it('salen por su día, la mía primero si caen juntas, y sin las de un san cerrado', () => {
    const other = san(0, 0, { id: 'otro' }, { ...terms, mine: [3] });
    const shut = san(0, 0, { id: 'cerrado', closedAt: '2026-02-01T00:00:00Z' });
    expect(roundsAhead([san(1, 1), other, shut], TODAY).map((x) => [x.san.id, x.turn.number, x.potMinor])).toEqual([['otro', 3, 800_000], ['s', 3, 800_000], ['s', 4, 800_000], ['otro', 4, 800_000]]);
  });
});

describe('formulario', () => {
  it('la pieza que se tocó llega puesta, y un número que no se enseñó no', () => {
    const ask = (path: string) => askOf(new URL(`http://x${path}`).searchParams);
    expect(ask(newSanPath('w', { number: 4 }))).toEqual({ number: 4, name: '', organizer: false });
    expect(ask(newSanPath('w', { name: 'San del trabajo' }))).toEqual({ number: null, name: 'San del trabajo', organizer: false });
    expect(ask(newSanPath('w', { organizer: true })).organizer).toBe(true);
    expect(ask('/x?numero=11').number).toBeNull();
    expect(newSanPath('w')).toBe('/e/w/personas/sanes/nuevo');
  });
  it('la quincena son el 15 y el último día', () => {
    const t = { ...terms, ...ruleOf('fortnight'), startDate: '2026-02-01' };
    expect(sanTurns(t).map((x) => x.date)).toEqual(['2026-02-15', '2026-02-28', '2026-03-15', '2026-03-31']);
  });
  it('las rondas pasadas no cuentan la de hoy', () => {
    expect(passedRounds(terms, '2026-02-10')).toBe(1);
    expect(passedRounds(terms, '2026-02-11')).toBe(2);
  });
});
