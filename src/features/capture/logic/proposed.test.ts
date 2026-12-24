import { describe, expect, it } from 'vitest';
import type { ProposedThing } from '../../../app/proposals/read';
import type { Proposed } from '../../../app/proposals/useProposed';
import { proposedRows, proposalsIn } from './proposed';
import type { LineContext } from './sheet';

const thing = (entityId: string, title: string) => ({ entityId, title, kind: 'expense', minor: 1000, date: '2026-12-24', accountId: 'caja', values: {}, parts: [] }) as unknown as ProposedThing;
const ctx: LineContext = { today: '2026-12-24', currency: { code: 'DOP', symbol: 'RD$', minorDigits: 2 } as LineContext['currency'], accounts: [], fields: [], fill: undefined, accountId: 'caja', kind: 'expense', money: String, yes: 'Sí', no: 'No' };

describe('lo que propone una IA, en filas', () => {
  const from = {
    proposal: { id: 'p1', preview: { entries: [{ entityId: 'a', changes: [{ entityId: 'a', path: 'tax:itbis', old: null, new: { amountMinor: 153 } }] }, { entityId: 'b', changes: [] }] } },
    things: [thing('a', 'Luz'), thing('b', 'Agua')],
  } as unknown as Proposed;
  let n = 0;
  const rows = proposedRows(from, ctx, () => `f${(n += 1)}`);

  it('cada una lleva los impuestos que propuso; sin ninguno, ninguno: no se le ponen los de costumbre', () => {
    expect(rows.map((r) => r.taxes)).toEqual([[{ taxId: 'itbis' }], []]);
  });

  it('las filas recuerdan de qué propuesta salieron', () => {
    expect(proposalsIn(rows)).toEqual(['p1']);
  });
});
