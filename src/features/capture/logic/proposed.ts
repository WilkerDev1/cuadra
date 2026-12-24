// Varias cosas que propone una IA, como filas de «Anotar varios». La fila recuerda de qué propuesta salió: volver a abrirla no la
// repite, y al guardarla la propuesta se quita aunque se guarde otro día.
import type { ProposedThing } from '../../../app/proposals/read';
import { bornWith, type Proposed } from '../../../app/proposals/useProposed';
import type { Id } from '../../../core';
import type { QuickDraft, Understood } from '../../../core/quicktext/types';
import { cellsOf, type LineContext, type SheetRow } from './sheet';

const said = <T,>(value: T): Understood<T> => ({ value, source: 'text', spans: [], confidence: 'high' });

const draftOf = (x: ProposedThing): QuickDraft => ({
  span: { start: 0, end: 0 },
  kind: x.kind === 'income' || x.kind === 'expense' ? said(x.kind) : null,
  amountMinor: x.minor === null ? null : said(x.minor),
  date: x.date === null ? null : said(x.date),
  accountId: x.accountId === null ? null : said(x.accountId),
  toAccountId: null,
  description: said(x.title),
  values: Object.fromEntries(Object.entries(x.values).flatMap(([id, v]) => (v === null ? [] : [[id, said(v)]]))),
  missing: [],
  doubts: [],
  amountOptions: [],
});

/** Los impuestos son los que propuso ella, también cuando no puso ninguno: abrirla no le añade los de costumbre. */
export const proposedRows = (from: Pick<Proposed, 'proposal' | 'things'>, ctx: LineContext, makeId: () => string): SheetRow[] =>
  from.things.map((x) => ({ id: makeId(), ...cellsOf(draftOf(x), ctx), taxes: bornWith(from, x.entityId ?? '').taxes.map((taxId) => ({ taxId })), proposal: from.proposal.id }));

/** Las propuestas de las que salieron estas filas. */
export const proposalsIn = (rows: readonly Pick<SheetRow, 'proposal'>[]): Id[] => [...new Set(rows.flatMap((r) => r.proposal ?? []))];
