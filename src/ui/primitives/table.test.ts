import { describe, expect, it } from 'vitest';
import { sortRows, type TableColumn, type TableSort } from './Table';

interface Row {
  name: string;
  owed: number | null;
}
const rows: Row[] = [{ name: 'Óscar', owed: 9 }, { name: 'ana', owed: null }, { name: 'Zoila', owed: 100 }, { name: 'Pedro', owed: 20 }];
const columns: TableColumn<Row>[] = [
  { key: 'name', header: 'Nombre', render: (r) => r.name, sortBy: (r) => r.name },
  { key: 'owed', header: 'Te deben', render: (r) => r.owed, sortBy: (r) => r.owed },
  { key: 'act', header: '', render: () => null },
];
const names = (sort: TableSort) => sortRows(rows, columns, sort).map((r) => r.name);

describe('ordenar una tabla por su cabecera', () => {
  it('sin orden, o por una columna que no ordena, quedan como llegan', () => {
    expect(sortRows(rows, columns, null)).toBe(rows);
    expect(sortRows(rows, columns, { key: 'act', dir: 'asc' })).toBe(rows);
  });
  it('los nombres, sin mirar mayúsculas ni tildes, y sin tocar las filas que recibe', () => {
    expect(names({ key: 'name', dir: 'asc' })).toEqual(['ana', 'Óscar', 'Pedro', 'Zoila']);
    expect(names({ key: 'name', dir: 'desc' })).toEqual(['Zoila', 'Pedro', 'Óscar', 'ana']);
    expect(rows[0]!.name).toBe('Óscar');
    const numbered = ['Local 10', 'Local 2'].map((name) => ({ name, owed: null }));
    expect(sortRows(numbered, columns, { key: 'name', dir: 'asc' }).map((r) => r.name)).toEqual(['Local 2', 'Local 10']);
  });
  it('las cifras, por lo que valen; lo vacío, al final en los dos sentidos', () => {
    expect(names({ key: 'owed', dir: 'asc' })).toEqual(['Óscar', 'Pedro', 'Zoila', 'ana']);
    expect(names({ key: 'owed', dir: 'desc' })).toEqual(['Zoila', 'Pedro', 'Óscar', 'ana']);
  });
});
