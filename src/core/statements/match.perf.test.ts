import { describe, expect, it } from 'vitest';
import { createRng } from '../demo/prng';
import { addDays } from '../dates';
import { matchStatement, type MatchLine, type MatchMovement } from './match';
import { cpuNow } from '../../test/cpu';

const LINES = 2_000;
const MOVEMENTS = 5_000;
const names = ['Supermercado El Sol', 'Farmacia San José', 'Gasolina', 'Ventas del día', 'Pago de luz', 'Internet', 'Ferretería La Tuerca', 'Nómina'];

/** kind: 'real' montos variados; 'round' solo redondos; 'same' todos iguales y el mismo día (lo peor). */
function build(kind: 'real' | 'round' | 'same'): { lines: MatchLine[]; movements: MatchMovement[] } {
  const rng = createRng(7);
  const amountOf = () => (kind === 'same' ? -500_00 : kind === 'round' ? -rng.int(1, 40) * 100_00 : (rng.int(0, 3) === 0 ? 1 : -1) * rng.int(50_00, 9_000_00));
  const movements = Array.from({ length: MOVEMENTS }, (_, i): MatchMovement => ({ id: `m${String(i).padStart(5, '0')}`, date: kind === 'same' ? '2026-03-01' : addDays('2026-01-01', rng.int(0, 180)), amountMinor: amountOf(), description: names[rng.int(0, 7)]!, extra: '', transfer: false }));
  const lines = Array.from({ length: LINES }, (_, i): MatchLine => {
    const m = movements[rng.int(0, MOVEMENTS - 1)]!;
    const known = rng.int(0, 9) < 7;
    return { id: `l${i}`, ord: i, date: addDays(m.date, kind === 'same' ? 0 : rng.int(0, 4)), amountMinor: known ? m.amountMinor : amountOf(), description: m.description.toUpperCase(), reference: '' };
  });
  return { lines, movements };
}

describe('emparejar 2 000 líneas con 5 000 movimientos', () => {
  it.each(['real', 'round', 'same'] as const)('en menos de un segundo (%s)', (kind) => {
    const { lines, movements } = build(kind);
    matchStatement(lines.slice(0, 50), movements.slice(0, 50));
    const start = cpuNow();
    const r = matchStatement(lines, movements);
    const elapsed = cpuNow() - start;
    expect(r.matches.length).toBeGreaterThan(LINES / 3);
    expect(elapsed).toBeLessThan(1_000);
  });
});
