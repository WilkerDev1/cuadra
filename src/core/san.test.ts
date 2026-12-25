// San: turnos, lo puesto y lo que falta. La regla que nunca se rompe: puesto + por poner = cuota × números.
import { describe, expect, it } from 'vitest';
import { prng } from '../test/prng';
import { addDays } from './dates';
import { sanBoard, sanOpening, sanPot, sanShare, sanState, sanTurns, invalidSanField, type SanTerms } from './san';

/** Diez números, RD$2,000 cada quincena; el mío es el cuatro. */
const san = (over: Partial<SanTerms> = {}): SanTerms => ({ quotaMinor: 200_000, numbers: 10, mine: [4], freq: 'month', every: 1, days: [15, 31], startDate: '2026-03-15', priorRounds: 0, ...over });

describe('calendario', () => {
  it('un número por ronda, con las fechas de la cadencia', () => {
    const turns = sanTurns(san());
    expect(turns).toHaveLength(10);
    expect(turns.slice(0, 4)).toEqual([
      { number: 1, date: '2026-03-15', mine: false }, { number: 2, date: '2026-03-31', mine: false }, { number: 3, date: '2026-04-15', mine: false }, { number: 4, date: '2026-04-30', mine: true },
    ]);
    expect(turns.at(-1)).toMatchObject({ number: 10, date: '2026-07-31' });
  });
  it('semanal y mensual', () => {
    expect(sanTurns(san({ freq: 'week', days: [6], startDate: '2026-06-06', numbers: 3 })).map((t) => t.date)).toEqual(['2026-06-06', '2026-06-13', '2026-06-20']);
    expect(sanTurns(san({ days: [31], startDate: '2026-01-31', numbers: 3 })).map((t) => t.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
  it('la mano es la cuota por los números; con dos números se pone y se cobra doble', () => {
    expect(sanPot(san())).toBe(2_000_000);
    expect(sanShare(san())).toBe(200_000);
    expect(sanShare(san({ mine: [4, 7] }))).toBe(400_000);
  });
});

describe('dónde estoy', () => {
  it('antes de mi turno me deben lo puesto', () => {
    expect(sanState(san(), { putMinor: 600_000, receivedMinor: 0 }, '2026-04-16')).toMatchObject({
      putMinor: 600_000, toPutMinor: 1_400_000, toReceiveMinor: 2_000_000, owedMinor: 600_000, owingMinor: 0, round: 4, lateMinor: 0, lateRounds: 0,
      nextMine: { number: 4, date: '2026-04-30' }, done: false,
    });
  });
  it('después de cobrar debo lo que falta por poner', () => {
    const s = sanState(san(), { putMinor: 800_000, receivedMinor: 2_000_000 }, '2026-05-01');
    expect(s).toMatchObject({ owedMinor: 0, owingMinor: 1_200_000, toPutMinor: 1_200_000, toReceiveMinor: 0, nextMine: null });
  });
  it('mi número ya pasó y no me han dado la mano: se dice', () => {
    expect(sanState(san(), { putMinor: 1_000_000, receivedMinor: 0 }, '2026-05-20')).toMatchObject({ handLate: true, nextMine: { number: 4, date: '2026-04-30' } });
    expect(sanState(san(), { putMinor: 800_000, receivedMinor: 0 }, '2026-04-30').handLate).toBe(false);
  });
  it('retrasos: lo que ya tocaba y no se ha puesto; lo de hoy aún no es tarde', () => {
    expect(sanState(san(), { putMinor: 200_000, receivedMinor: 0 }, '2026-04-15')).toMatchObject({ lateMinor: 200_000, lateRounds: 1 });
    expect(sanState(san(), { putMinor: 200_000, receivedMinor: 0 }, '2026-04-16')).toMatchObject({ lateMinor: 400_000, lateRounds: 2 });
    expect(sanState(san(), { putMinor: 250_000, receivedMinor: 0 }, '2026-04-16')).toMatchObject({ lateMinor: 350_000, lateRounds: 2 });
  });
  it('terminado: todo puesto y todo cobrado', () => {
    expect(sanState(san(), { putMinor: 2_000_000, receivedMinor: 2_000_000 }, '2026-08-01')).toMatchObject({ done: true, round: 10, owedMinor: 0, owingMinor: 0 });
  });
  it('dos números: entre una mano y otra puede tocar cualquiera de los dos lados', () => {
    const two = san({ mine: [2, 9] });
    expect(sanState(two, { putMinor: 800_000, receivedMinor: 2_000_000 }, '2026-04-01')).toMatchObject({ owingMinor: 1_200_000, toPutMinor: 3_200_000, toReceiveMinor: 2_000_000, nextMine: { number: 9 } });
    expect(sanState(two, { putMinor: 3_200_000, receivedMinor: 2_000_000 }, '2026-07-01')).toMatchObject({ owedMinor: 1_200_000 });
  });
});

describe('empezar a llevarlo cuando ya va andando', () => {
  it('lo puesto antes entra como saldo de partida, y la mano si ya se cobró', () => {
    expect(sanOpening(san({ priorRounds: 3 }))).toEqual({ putMinor: 600_000, receivedMinor: 0 });
    expect(sanOpening(san({ priorRounds: 6 }))).toEqual({ putMinor: 1_200_000, receivedMinor: 2_000_000 });
    expect(sanOpening(san())).toEqual({ putMinor: 0, receivedMinor: 0 });
  });
});

describe('qué no es un san', () => {
  it.each([
    [{ numbers: 1 }, 'numbers'], [{ numbers: 101 }, 'numbers'], [{ quotaMinor: 0 }, 'quotaMinor'], [{ quotaMinor: 1.5 }, 'quotaMinor'], [{ mine: [11] }, 'mine'], [{ mine: [4, 4] }, 'mine'], [{ mine: [0] }, 'mine'],
    [{ priorRounds: 11 }, 'priorRounds'], [{ priorRounds: -1 }, 'priorRounds'], [{ every: 0 }, 'startDate'], [{ quotaMinor: Number.MAX_SAFE_INTEGER, numbers: 2 }, 'quotaMinor'],
  ] as Array<[Partial<SanTerms>, string]>)('%j', (over, field) => expect(invalidSanField(san(over))).toBe(field));
  it('sin número propio solo si lo organizo', () => {
    expect(invalidSanField(san({ mine: [] }))).toBe('mine');
    expect(invalidSanField(san({ mine: [] }), { organizer: true })).toBeNull();
    expect(invalidSanField(san())).toBeNull();
  });
});

describe('quien lo organiza: quién pagó cada ronda', () => {
  const small = san({ numbers: 4, mine: [1] });
  const paid = [2, 3, 4].map((number) => ({ round: 1, number })).concat([{ round: 2, number: 3 }]);
  const put = 400_000; // mis dos primeras cuotas
  it('cuánto hay reunido y quién falta', () => {
    const board = sanBoard(small, paid, '2026-04-01', put);
    expect(board.rounds.map((r) => [r.number, r.collectedMinor, r.missing, r.state])).toEqual([
      [1, 800_000, [], 'complete'], [2, 400_000, [2, 4], 'late'], [3, 0, [1, 2, 3, 4], 'next'], [4, 0, [1, 2, 3, 4], 'later'],
    ]);
    expect(board.late).toEqual([{ number: 2, rounds: [2] }, { number: 4, rounds: [2] }]);
    expect(board.potMinor).toBe(800_000);
  });
  it('mis números salen de lo que puse, no de una marca; media cuota no cubre la ronda', () => {
    const two = san({ numbers: 4, mine: [1, 3] });
    const marks = [{ round: 1, number: 1 }, { round: 1, number: 2 }];
    expect(sanBoard(two, marks, '2026-01-01', 0).rounds[0]!.missing).toEqual([1, 3, 4]);
    expect(sanBoard(two, marks, '2026-01-01', 799_999).rounds.map((r) => r.missing)).toEqual([[4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]]);
    expect(sanBoard(two, marks, '2026-01-01', 800_000).rounds[1]!.missing).toEqual([2, 4]);
  });
  it('la ronda de hoy aún no es un retraso', () => {
    const board = sanBoard(small, paid, '2026-03-31', put);
    expect(board.rounds[1]!.state).toBe('next');
    expect(board.late).toEqual([]);
  });
});

it('propiedad: puesto + por poner = cuota × números, y nadie sale ganando ni perdiendo', () => {
  const r = prng(42);
  for (let i = 0; i < 400; i++) {
    const numbers = r.int(2, 30);
    const mine = [...new Set(Array.from({ length: r.int(1, 3) }, () => r.int(1, numbers)))].sort((a, b) => a - b);
    const terms = san({ quotaMinor: r.int(1, 5_000_000), numbers, mine, priorRounds: r.int(0, numbers), freq: r.pick(['week', 'month'] as const), every: r.int(1, 2), days: null });
    expect(invalidSanField(terms)).toBeNull();
    const turns = sanTurns(terms);
    const share = sanShare(terms);
    let { putMinor, receivedMinor } = sanOpening(terms);
    // Una vida cualquiera: pone a veces tarde, a veces la mitad, y le dan la mano cuando se la dan.
    const handsLeft = mine.filter((m) => m > terms.priorRounds);
    for (let round = terms.priorRounds + 1; round <= numbers; round++) {
      const today = addDays(turns[round - 1]!.date, r.int(-3, 6));
      if (r.chance(0.8)) putMinor = Math.min(share * numbers, putMinor + (r.chance(0.2) ? Math.floor(share / 2) : share));
      if (handsLeft[0] !== undefined && handsLeft[0] <= round && r.chance(0.7)) { receivedMinor += sanPot(terms); handsLeft.shift(); }
      const s = sanState(terms, { putMinor, receivedMinor }, today);
      expect(s.putMinor + s.toPutMinor).toBe(terms.quotaMinor * numbers * mine.length);
      expect(s.receivedMinor + s.toReceiveMinor).toBe(sanPot(terms) * mine.length);
      expect(Math.min(s.owedMinor, s.owingMinor)).toBe(0);
      expect(s.owedMinor - s.owingMinor).toBe(putMinor - receivedMinor);
      if (mine.length === 1) expect(receivedMinor === 0 ? s.owedMinor : s.owingMinor).toBe(receivedMinor === 0 ? putMinor : s.toPutMinor);
      expect(s.lateMinor).toBeLessThanOrEqual(s.toPutMinor);
      expect(s.lateRounds * share).toBeGreaterThanOrEqual(s.lateMinor);
    }
    const end = sanState(terms, { putMinor: share * numbers, receivedMinor: sanPot(terms) * mine.length }, '2099-01-01');
    expect(end).toMatchObject({ done: true, owedMinor: 0, owingMinor: 0, lateMinor: 0 });
  }
});
