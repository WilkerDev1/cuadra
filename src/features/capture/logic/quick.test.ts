import { describe, expect, it } from 'vitest';
import { ACCOUNTS, CTX, FIELDS, list, one, read, SUGGESTIONS, TODAY } from '../../../core/quicktext/quicktext.fixture';
import type { EntryState } from './entry';
import { clearInbox, deliver, peekInbox } from './inbox';
import { conceptsToLookUp, destination, echo, fillEntry, fillTransfer, mergeSuggestions, unfill, unseen, type Reading } from './quick';
import { evaluateReview, evaluateReviewRow, reviewColumns, reviewRows, COL_ACCOUNT, COL_KIND, COL_TO, type ReviewContext, type ReviewLabels, type RowsContext } from './review';
import { COL_AMOUNT, COL_DESCRIPTION, setCell } from './grid';

const blank: EntryState = { kind: 'expense', accountId: 'caja', expr: '', date: TODAY, description: '', notes: '', values: {} };
const fill = (text: string, state = blank) => fillEntry(state, one(text), FIELDS, 2);

describe('rellenar el formulario', () => {
  it('pone lo que dice el texto', () => {
    expect(fill('pagué 1,500 de luz ayer con Banco')).toMatchObject({ kind: 'expense', accountId: 'banco', expr: '1500', date: '2026-12-21', values: { Categoría: list('Electricidad') } });
  });
  it('no toca lo que el texto no dice', () => {
    const s = { ...blank, notes: 'factura en la gaveta', date: '2026-12-01', accountId: 'banco' };
    expect(fill('agua 300', s)).toMatchObject({ notes: s.notes, date: s.date, accountId: s.accountId, expr: '300' });
  });
  it('al cambiar de tipo suelta los valores del otro', () => {
    const s = { ...blank, values: { Categoría: list('Electricidad') } };
    expect(fill('vendí 900 en efectivo', s)).toMatchObject({ kind: 'income' });
    expect(fill('vendí 900 en efectivo', s).values['Categoría']).not.toEqual(list('Electricidad'));
  });
  it('un monto dudoso no se rellena', () => {
    expect(fill('luz 500 agua 300').expr).toBe('');
  });
  it('releer el texto corregido no arrastra lo anterior, pero sí respeta lo cambiado a mano', () => {
    const first = fill('luz 500 ayer');
    const touched = { ...first, accountId: 'ahorros', notes: 'nota' };
    const undone = unfill(touched, blank, first);
    expect(undone).toEqual({ ...blank, accountId: 'ahorros', notes: 'nota' });
    expect(fill('luz 500', undone).date).toBe(TODAY);
  });
});

describe('rellenar una transferencia', () => {
  const t = { fromId: 'caja', toId: 'banco', expr: '', date: TODAY, description: '' };
  it('pone las cuentas dichas y nunca deja la misma en los dos lados', () => {
    expect(fillTransfer(t, one('pasé 500 de Banco a Caja ayer'), 2)).toMatchObject({ fromId: 'banco', toId: 'caja', expr: '500', date: '2026-12-21' });
    expect(fillTransfer(t, one('deposité 500 en Ahorros'), 2)).toMatchObject({ fromId: 'caja', toId: 'ahorros' });
  });
});

describe('eco de lo entendido', () => {
  it('los trozos suman el texto y cada uno dice qué dio', () => {
    const text = 'pagué 1,500 de luz ayer con Banco';
    const e = echo(text, one(text));
    expect(e.map((p) => p.text).join('')).toBe(text);
    const of = (part: string) => e.filter((p) => p.parts.some((x) => x === part)).map((p) => p.text);
    expect(of('amount')).toEqual(['1,500']);
    expect(of('date')).toEqual(['ayer']);
    expect(of('account').join('')).toContain('Banco');
    expect(e.find((p) => p.text.trim() === 'luz')?.parts).toEqual(expect.arrayContaining(['description', 'field:Categoría']));
  });
  it('lo que viene de la costumbre se cuenta aparte', () => {
    const d = one('pan del día 200');
    expect(unseen(d)).toEqual(expect.arrayContaining([{ part: 'field:Categoría', source: 'history' }]));
  });
});

describe('a dónde va', () => {
  const to = (text: string, form: 'entry' | 'transfer') => destination(read(text), form);
  it('según el tipo y cuántos hay', () => {
    expect(to('luz 500', 'entry')).toBe('stay');
    expect(to('luz 500', 'transfer')).toBe('entry');
    expect(to('pasé 500 de Caja a Banco', 'entry')).toBe('transfer');
    expect(to('pasé 500 de Caja a Banco', 'transfer')).toBe('stay');
    expect(to('luz 500\nagua 300', 'entry')).toBe('review');
    expect(to('---', 'entry')).toBeNull();
  });
  it('el buzón es de un espacio y una pantalla', () => {
    const reading: Reading = { result: read('luz 500'), fields: FIELDS };
    deliver({ workspaceId: 'a', to: 'transfer', reading });
    expect(peekInbox('b', 'transfer')).toBeNull();
    expect(peekInbox('a', 'review')).toBeNull();
    expect(peekInbox('a', 'transfer')).toBe(reading);
    clearInbox({ ...reading });
    expect(peekInbox('a', 'transfer')).toBe(reading);
    clearInbox(reading);
    expect(peekInbox('a', 'transfer')).toBeNull();
  });
});

describe('costumbres', () => {
  it('busca solo conceptos nuevos, sin repetir y con tope', () => {
    expect(conceptsToLookUp(read('Hielo para la nevera 200\nTornillos 50\ntornillos 70'), SUGGESTIONS)).toEqual(['Tornillos']);
    const many = Array.from({ length: 30 }, (_, i) => `cosa${'abcdefghijklmnopqrstuvwxyzñáéí'[i]} 100`).join('\n');
    expect(conceptsToLookUp(read(many), []).length).toBeLessThanOrEqual(12);
  });
  it('junta listas sin repetir concepto y tipo', () => {
    expect(mergeSuggestions(SUGGESTIONS, SUGGESTIONS)).toHaveLength(SUGGESTIONS.length);
  });
});

// ── Varias filas ─────────────────────────────────────────────────────────────────────

const labels: ReviewLabels = { date: 'Fecha', kind: 'Tipo', description: 'Concepto', account: 'Cuenta', to: 'Hacia', amount: 'Monto', kinds: { income: 'Entrada', expense: 'Salida', transfer: 'Transferencia' } };
const active = ACCOUNTS.filter((a) => a.archivedAt === null);
const rowsCtx: RowsContext = { accounts: active, labels, minorDigits: 2, formatAmount: (e) => e, yes: 'sí', no: 'no' };
const reviewCtx = (kind: 'income' | 'expense' | null = null): ReviewContext => ({
  today: TODAY, locale: 'es-DO', minorDigits: 2, defaults: { kind, accountId: 'caja', date: TODAY }, transferDescription: (a, b) => `Transferencia ${a} → ${b}`,
});
function review(text: string, kind: 'income' | 'expense' | null = null) {
  let n = 0;
  const rows = reviewRows({ result: read(text), fields: FIELDS }, rowsCtx, () => `r${(n += 1)}`);
  const ctx = reviewCtx(kind);
  const columns = reviewColumns(FIELDS, active, labels, ctx.defaults, true);
  return { rows, columns, ctx, ...evaluateReview(rows, columns, ctx) };
}

describe('revisar varias filas', () => {
  it('cada fila con su tipo, su cuenta y su fecha', () => {
    const r = review('pagué 1,500 de luz ayer con Banco\nvendí 2,000 en efectivo\npasé 500 de Caja a Banco');
    expect(r.results.map((x) => x.issues)).toEqual([[], [], []]);
    expect(r.results.map((x) => x.draft)).toEqual([
      expect.objectContaining({ kind: 'expense', accountId: 'banco', amountMinor: 150000, date: '2026-12-21' }),
      expect.objectContaining({ kind: 'income', accountId: 'caja', amountMinor: 200000, date: TODAY }),
      expect.objectContaining({ kind: 'transfer', fromAccountId: 'caja', toAccountId: 'banco', amountMinor: 50000 }),
    ]);
    expect([r.inMinor, r.outMinor, r.validCount, r.errorCount]).toEqual([200000, 150000, 3, 0]);
  });
  it('sin tipo no se guarda hasta que alguien lo dice', () => {
    expect(review('tornillos 50\nclavos 70').results.map((x) => x.issues[0])).toEqual([{ col: COL_KIND, issue: 'kind' }, { col: COL_KIND, issue: 'kind' }]);
    expect(review('tornillos 50\nclavos 70', 'expense').validCount).toBe(2);
  });
  it('sin monto claro la fila queda pendiente, con los montos para elegir', () => {
    const r = review('luz 500 agua 300\npan 100', 'expense');
    expect(r.rows[0]?.amounts).toEqual([50000, 30000]);
    expect(r.results[0]?.issues).toContainEqual({ col: COL_AMOUNT, issue: 'amount_missing' });
    expect(r.results[0]?.draft).toBeNull();
  });
  it('transferencias: falta el destino, es la misma cuenta, o sobra un campo', () => {
    const r = review('pasé 500 de Caja a Banco\nluz 300');
    const check = (key: string, value: string) => evaluateReviewRow(setCell(r.rows, 0, key, value)[0]!, 0, r.columns, r.ctx).issues;
    expect(check(COL_TO, '')).toEqual([{ col: COL_TO, issue: 'to' }]);
    expect(check(COL_TO, 'Caja')).toEqual([{ col: COL_TO, issue: 'same' }]);
    expect(check(COL_TO, 'nada')).toEqual([{ col: COL_TO, issue: 'account' }]);
    expect(check('Categoría', 'Agua')).toEqual([{ col: 'Categoría', issue: 'applies' }]);
    expect(check(COL_KIND, 'Salida')).toContainEqual({ col: COL_TO, issue: 'applies' });
  });
  it('lo exigido se pide donde aplica: no en una transferencia', () => {
    const r = review('pasé 500 de Caja a Banco\ntornillos 300', 'expense');
    const id = FIELDS.find((f) => f.type === 'text')!.id;
    const must = { ...r.ctx, required: [id] };
    expect(evaluateReview(r.rows, r.columns, must).results.map((x) => x.issues)).toEqual([[], [{ col: id, issue: 'required' }]]);
  });
  it('una categoría de entrada en una salida se señala', () => {
    const r = review('luz 300\nagua 200', 'expense');
    expect(evaluateReviewRow(setCell(r.rows, 0, 'Categoría', 'Ventas')[0]!, 0, r.columns, r.ctx).issues).toEqual([{ col: 'Categoría', issue: 'applies' }]);
    expect(evaluateReviewRow(setCell(r.rows, 0, 'Categoría', 'zzz')[0]!, 0, r.columns, r.ctx).issues).toEqual([{ col: 'Categoría', issue: 'option' }]);
  });
  it('guarda el renglón de origen y señala lo deducido hasta que se edita', () => {
    const r = review('pan del día 200\nluz 300');
    expect(r.rows.map((x) => x.source)).toEqual(['pan del día 200', 'luz 300']);
    const row = { id: 'x', cells: { [COL_ACCOUNT]: 'Caja', [COL_DESCRIPTION]: 'a' }, check: [COL_ACCOUNT, COL_KIND] };
    expect(setCell([row], 0, COL_ACCOUNT, 'Banco')[0]?.check).toEqual([COL_KIND]);
  });
  it('lo que llega a la tabla se vuelve a leer igual', () => {
    const text = '15/11/2026 | salida | 1500.55 | Factura de luz | Banco | Electricidad\n17/11/2026 | transferencia | 5000 | Depósito | Caja > Banco';
    const drafts = read(text, CTX).drafts;
    const r = review(text);
    expect(r.results.map((x) => x.minor)).toEqual(drafts.map((d) => d.amountMinor?.value));
    expect(r.results[0]?.draft).toMatchObject({ date: '2026-11-15', description: 'Factura de luz', values: { Categoría: list('Electricidad') } });
    expect(r.errorCount).toBe(0);
  });
});
