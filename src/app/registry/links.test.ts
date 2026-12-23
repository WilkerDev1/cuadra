// Cada cosa que se puede abrir tiene su ruta, y es la de una pantalla de verdad.
import { matchPath } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { EntityRef } from '../../core';
import { decodeTxFilter } from '../data/txFilterUrl';
import { features } from './collect';
import { hrefFor } from './links';

// Un objeto y no una lista: si falta un tipo, no compila.
const REFS: { [T in EntityRef['type']]: Extract<EntityRef, { type: T }> | EntityRef } = {
  movement: { type: 'movement', id: 'x' },
  batch: { type: 'batch', id: 'x' },
  account: { type: 'account', id: 'x' },
  contact: { type: 'contact', id: 'x' },
  category: { type: 'category', id: 'x', fieldId: 'f' },
  debt: { type: 'debt', id: 'x' },
  invoice: { type: 'invoice', id: 'x' },
  schedule: { type: 'schedule', id: 'x', dueDate: '2026-06-10' },
  statement: { type: 'statement', id: 'x' },
  goal: { type: 'goal', id: 'x' },
  closing: { type: 'closing', id: 'x' },
  count: { type: 'count', id: 'x' },
  journal: { type: 'journal', id: 'x' },
  ledger_account: { type: 'ledger_account', id: 'x' },
  view: { type: 'view', id: 'x' },
  tax_month: { type: 'tax_month', id: '2026-06' },
  signal: { type: 'signal', id: 'x' },
};
/** Sin pantalla todavía. Al registrar la suya, se quita de aquí. */
const PENDING = ['statement', 'closing', 'signal'];

const paths = features.flatMap((f) => f.routes ?? []).filter((r) => r.scope === 'workspace').map((r) => `/e/:wsId/${r.path}`);
const opens = (href: string) => paths.some((path) => matchPath(path, href.split('?')[0]!) !== null);

describe('hrefFor', () => {
  it('lleva a una pantalla registrada; las que faltan están apuntadas, y solo ellas', () => {
    expect(Object.entries(REFS).filter(([, ref]) => !opens(hrefFor(ref, 'ws'))).map(([type]) => type).sort()).toEqual([...PENDING].sort());
  });
  it('dos cosas distintas nunca comparten ruta', () => {
    const hrefs = Object.values(REFS).map((ref) => hrefFor(ref, 'ws'));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
  it('un fijo lleva su fecha; una señal, su clave entera aunque traiga barras', () => {
    expect(hrefFor(REFS.schedule, 'ws')).toBe('/e/ws/fijos/x?fecha=2026-06-10');
    expect(hrefFor({ type: 'signal', id: 'a/b:1' }, 'ws')).toBe('/e/ws/senales/a%2Fb%3A1');
  });
  it('el mes de un comprobante abre Impuestos en ese mes, no una hoja', () => {
    expect(hrefFor(REFS.tax_month, 'ws')).toBe('/e/ws/impuestos?periodo=2026-06-01..2026-06-30');
  });
  it('una categoría abre Movimientos con su filtro', () => {
    const [path, query] = hrefFor(REFS.category, 'ws').split('?');
    expect(path).toBe('/e/ws/movimientos');
    expect(decodeTxFilter(new URLSearchParams(query).get('f'))).toMatchObject({ fields: [{ fieldId: 'f', op: 'any_of', optionIds: ['x'] }] });
  });
});
