import { describe, expect, it } from 'vitest';
import { problemRef, readCode } from './logic';

describe('readCode', () => {
  it('distingue el código de un papel de la huella del libro', () => {
    expect(readCode('7k2m-9qxc-0abc')).toEqual({ kind: 'paper', code: '7K2M9QXC0ABC' });
    expect(readCode(' 7K2M 9QXC ')).toEqual({ kind: 'today', code: '7K2M9QXC' });
  });
  it('corrige lo que se confunde al copiar', () => {
    expect(readCode('oil1-2345')).toEqual({ kind: 'today', code: '01112345' });
  });
  it('con otra longitud o con letras que no salen, nada', () => {
    expect(readCode('7K2M')).toBeNull();
    expect(readCode('7K2M-9QXU')).toBeNull();
    expect(readCode('')).toBeNull();
  });
});

describe('problemRef', () => {
  it('lleva a la ficha de lo que cambió y, si ya no está, a ninguna parte', () => {
    expect(problemRef({ code: 'movement_changed', transactionId: 't', accountId: 'a', seq: 3 })).toEqual({ type: 'movement', id: 't' });
    expect(problemRef({ code: 'closing_drift', closingId: 'c', throughDate: '2026-01-31' })).toEqual({ type: 'closing', id: 'c' });
    expect(problemRef({ code: 'movement_missing', transactionId: 't' })).toBeNull();
    expect(problemRef({ code: 'attachment_missing', attachmentId: 'f' })).toBeNull();
  });
});
