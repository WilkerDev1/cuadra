import { describe, expect, it } from 'vitest';
import { allRowsMarked, countMarks, extendMarks, isMarked, markFilter, markRows, NO_MARKS, targetOf, toggleMark } from './marks';

const ROWS = ['a', 'b', 'c', 'd', 'e'];
const ids = (m: { ids: ReadonlySet<string> }) => [...m.ids].sort();

describe('lo marcado', () => {
  it('marcar empieza la selección y quitar la última la termina', () => {
    const one = toggleMark(NO_MARKS, 'b');
    expect(one).toMatchObject({ picking: true, anchor: 'b' });
    expect(toggleMark(one, 'b')).toEqual(NO_MARKS);
  });
  it('Mayús marca desde la última tocada, hacia arriba o hacia abajo, y conserva lo demás', () => {
    const m = extendMarks(toggleMark(toggleMark(NO_MARKS, 'a'), 'd'), ROWS, 'b');
    expect(ids(m)).toEqual(['a', 'b', 'c', 'd']);
    expect(m.anchor).toBe('d');
    expect(ids(extendMarks(m, ROWS, 'e'))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('sin punto de partida, o si ya no está en la lista, marca solo esa', () => {
    expect(ids(extendMarks(NO_MARKS, ROWS, 'c'))).toEqual(['c']);
    expect(ids(extendMarks({ ...NO_MARKS, anchor: 'z' }, ROWS, 'c'))).toEqual(['c']);
    expect(extendMarks(NO_MARKS, ROWS, 'z')).toBe(NO_MARKS);
  });
  it('todo lo cargado no es todo el filtro', () => {
    const m = markRows(ROWS);
    expect(allRowsMarked(m, ROWS)).toBe(true);
    expect(allRowsMarked(NO_MARKS, [])).toBe(false);
    expect(countMarks(m, 812)).toBe(5);
    expect(targetOf(m, { q: 'luz' }, 812)).toEqual({ ids: ROWS });
  });
  it('todo el filtro incluye lo que no se ha cargado, menos lo que se quita', () => {
    const m = toggleMark(markFilter(), 'c');
    expect(isMarked(m, 'sin cargar')).toBe(true);
    expect(isMarked(m, 'c')).toBe(false);
    expect(targetOf(m, { q: 'luz' }, 812)).toEqual({ filter: { q: 'luz' }, except: ['c'], expectedCount: 811 });
    expect(countMarks(extendMarks({ ...m, anchor: 'b' }, ROWS, 'd'), 812)).toBe(812);
  });
});
