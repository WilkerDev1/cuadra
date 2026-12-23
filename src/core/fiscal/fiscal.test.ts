import { describe, expect, it } from 'vitest';
import { checkTaxId, formatTaxId, guessTaxId, isValidCedula, isValidRnc, normalizeTaxId } from './tax-id';
import { looksLikeVoucher, parseVoucher, VOUCHER_TYPES, voucherKey } from './voucher';

describe('RNC', () => {
  // Números públicos de instituciones, comprobados a mano con los pesos 7 9 8 6 5 4 3 2.
  it.each(['401506254', '101010632', '101850043'])('acepta %s', (rnc) => expect(isValidRnc(rnc)).toBe(true));

  it('un dígito cambiado se detecta, salvo un caso por posición cuando el verificador es 1 o 2', () => {
    // 11 − resto da 1..11 sobre dígitos 0..9: los restos 0 y 9 comparten el 2, y 1 y 10 comparten el 1. Con esos
    // verificadores hay un cambio por posición del cuerpo (8) que cae en el otro resto; con los demás, ninguno.
    const missed = (rnc: string): number => {
      let n = 0;
      for (let i = 0; i < 9; i += 1) {
        for (let d = 0; d <= 9; d += 1) {
          if (String(d) !== rnc[i] && isValidRnc(`${rnc.slice(0, i)}${d}${rnc.slice(i + 1)}`)) n += 1;
        }
      }
      return n;
    };
    expect(missed('101010632')).toBeLessThanOrEqual(8);
    expect(missed('401506254')).toBe(0);
    expect(missed('101850043')).toBe(0);
    expect(isValidRnc('000000002')).toBe(true); // suma 0, resto 0 → 2
  });

  it('para cada cuerpo hay exactamente un dígito que cuadra', () => {
    for (let n = 10_000_000; n < 10_000_400; n += 7) {
      const good = Array.from({ length: 10 }, (_, d) => `${n}${d}`).filter(isValidRnc);
      expect(good).toHaveLength(1);
    }
  });
});

describe('Cédula', () => {
  it('cada cuerpo tiene un solo dígito que cuadra', () => {
    for (let n = 4_021_234_500; n < 4_021_234_560; n += 1) {
      expect(Array.from({ length: 10 }, (_, d) => `${n}${d}`).filter(isValidCedula)).toHaveLength(1);
    }
  });
  it('no acepta ceros ni otros largos', () => {
    expect(isValidCedula('00000000000')).toBe(false);
    expect(isValidCedula('4021234567')).toBe(false);
  });
});

describe('lo que la gente escribe', () => {
  it.each([
    ['rnc', 'RNC: 1-01-01063-2', '101010632'],
    ['rnc', 'R.N.C. 101 010 632', '101010632'],
    ['cedula', 'Cédula No. 402-1234567-8', '40212345678'],
    ['passport', ' ab  123456 ', 'AB 123456'],
  ] as const)('%s: %s', (kind, text, expected) => expect(normalizeTaxId(kind, text)).toBe(expected));

  it('dice qué pasa con un número malo', () => {
    expect(checkTaxId({ kind: 'rnc', value: '101010632' })).toBeNull();
    expect(checkTaxId({ kind: 'rnc', value: '101010633' })).toBe('digit');
    expect(checkTaxId({ kind: 'rnc', value: '10101063' })).toBe('length');
    expect(checkTaxId({ kind: 'cedula', value: '4021234567A' })).toBe('characters');
    expect(checkTaxId({ kind: 'rnc', value: '' })).toBe('empty');
    expect(checkTaxId({ kind: 'passport', value: 'AB1' })).toBeNull();
  });

  it('adivina el documento por el largo y lo escribe con guiones', () => {
    expect(guessTaxId('1-01-01063-2')).toEqual({ kind: 'rnc', value: '101010632', problem: null });
    expect(guessTaxId('402-1234567-8')?.kind).toBe('cedula');
    expect(guessTaxId('809-555-0100')).toBeNull();
    expect(guessTaxId('hola')).toBeNull();
    expect(formatTaxId({ kind: 'rnc', value: '101010632' })).toBe('1-01-01063-2');
    expect(formatTaxId({ kind: 'cedula', value: '40212345678' })).toBe('402-1234567-8');
    expect(formatTaxId({ kind: 'other', value: 'X-1' })).toBe('X-1');
  });
});

describe('Comprobantes', () => {
  it('acepta las dos series y normaliza', () => {
    for (const [text, value] of [
      ['B0100000123', 'B0100000123'],
      ['b01 00000123', 'B0100000123'],
      ['NCF: B0100000123', 'B0100000123'],
      ['B01-123', 'B0100000123'],
      ['e-NCF E310000000045', 'E310000000045'],
      ['E31-0000000045', 'E310000000045'],
      ['e-CF: e32.45', 'E320000000045'],
      ['00000000B0100000123', 'B0100000123'], // recibo de impresora fiscal
    ] as const) {
      const r = parseVoucher(text);
      expect(r.ok ? r.value.value : r.error, text).toBe(value);
    }
  });

  it('no completa en silencio lo que falta: lo propone', () => {
    expect(parseVoucher('B010000123')).toEqual({ ok: false, error: { reason: 'length', suggestion: 'B0100000123' } });
    expect(parseVoucher('B01OOOOO123')).toEqual({ ok: false, error: { reason: 'characters', suggestion: 'B0100000123' } });
  });

  it.each([
    ['', 'empty'],
    ['A0100000123', 'series'],
    ['B3100000123', 'type'], // 31 es de la serie E
    ['E0100000123', 'type'],
    ['B9900000123', 'type'],
    ['B0100000000', 'sequence'],
    ['B010000012345', 'length'],
    ['B01', 'length'],
    ['B01X', 'characters'],
    ['A010010010100000001', 'old'],
  ] as const)('rechaza «%s» por %s', (text, reason) => {
    const r = parseVoucher(text);
    expect(r.ok ? null : r.error.reason).toBe(reason);
  });

  it('cada tipo tiene su pareja en la otra serie, con el mismo uso', () => {
    for (const t of VOUCHER_TYPES.values()) {
      if (t.twin === null) continue;
      const other = VOUCHER_TYPES.get(t.twin)!;
      expect(other).toEqual({ ...t, code: t.twin, series: t.series === 'B' ? 'E' : 'B', twin: t.code });
    }
    expect(VOUCHER_TYPES.get('01')?.credit).toBe('yes');
    expect(VOUCHER_TYPES.get('32')).toMatchObject({ credit: 'no', expense: 'no' });
    expect(VOUCHER_TYPES.get('43')).toMatchObject({ credit: 'no', expense: 'yes', issuer: 'buyer' });
  });

  it('distingue un NCF de una referencia cualquiera', () => {
    for (const s of ['B0100000123', 'NCF 45', 'e310000000045', 'B01-0000-0123', 'B010000123']) expect(looksLikeVoucher(s), s).toBe(true);
    for (const s of ['Recibo 45', 'INV-2026-001', '000123', 'B-12', 'E-ticket 99', 'Bono 2']) expect(looksLikeVoucher(s), s).toBe(false);
  });

  it('compara sin fijarse en cómo se escribió', () => {
    expect(voucherKey('b01-123')).toBe(voucherKey('B0100000123'));
    expect(voucherKey('Recibo 45')).toBe(voucherKey('RECIBO-45'));
    expect(voucherKey('  ')).toBe('');
  });
});
