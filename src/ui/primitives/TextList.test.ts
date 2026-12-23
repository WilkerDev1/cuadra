import { expect, it } from 'vitest';
import { cleanList } from './TextList';

it('se guarda sin vacíos, sin espacios de más y cada texto una vez', () => {
  expect(cleanList(['  Obra  norte ', '', 'Taller', 'obra norte', 'TÁLLER', '  '])).toEqual(['Obra norte', 'Taller']);
});
