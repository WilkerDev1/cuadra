import { describe, expect, it } from 'vitest';
import { accountTypeFromName } from './accountType';

describe('tipo de cuenta por su nombre', () => {
  it.each([
    ['Banco', 'bank'],
    ['BANCO POPULAR', 'bank'],
    ['Banreservas nómina', 'bank'],
    ['Tarjeta', 'card'],
    ['Tarjeta Banco Popular', 'card'],
    ['Visa', 'card'],
    ['Ahorros BHD', 'savings'],
    ['tPago', 'wallet'],
    ['Caja', 'cash'],
    ['Caja chica', 'cash'],
    ['La gaveta de Ana', 'cash'],
    ['Bancolombiana', 'cash'],
    ['Otra cosa', 'cash'],
  ])('%s: %s', (name, type) => expect(accountTypeFromName(name)).toBe(type));
});
