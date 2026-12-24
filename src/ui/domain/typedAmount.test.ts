import { describe, expect, it } from 'vitest';
import { parseAmountText, withThousands } from './typedAmount';

describe('miles de un monto escrito', () => {
  it('los pone al número suelto y deja lo demás como está', () => {
    expect(withThousands('33100.00', 'es-DO')).toBe('33,100.00');
    expect(withThousands('1234567', 'es-DO')).toBe('1,234,567');
    for (const same of ['', '650', '1500+250', '1,500', '12.5.6', 'dos mil', '1500 250']) expect(withThousands(same, 'es-DO')).toBe(same);
  });

  it('usa los separadores del formato elegido, y se vuelve a leer igual', () => {
    expect(withThousands('33100,5', 'es-ES')).toBe('33.100,5');
    for (const locale of ['es-DO', 'es-ES']) {
      expect(parseAmountText(withThousands('33100', locale), locale, 2)).toMatchObject({ status: 'ok', minor: 3_310_000 });
    }
  });
});
