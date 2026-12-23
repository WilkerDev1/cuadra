import { describe, expect, it } from 'vitest';
import { purgeNameMatches } from './PurgeDialog';

describe('purgeNameMatches', () => {
  it('pide el nombre exacto (distingue mayúsculas y acentos)', () => {
    expect(purgeNameMatches('Colmado La Esquina', 'Colmado La Esquina')).toBe(true);
    expect(purgeNameMatches('Colmado La Esquina', ' Colmado La Esquina ')).toBe(true);
    expect(purgeNameMatches('Colmado La Esquina', 'colmado la esquina')).toBe(false);
    expect(purgeNameMatches('Ámbar', 'Ambar')).toBe(false);
    expect(purgeNameMatches('Colmado', '')).toBe(false);
  });
});
