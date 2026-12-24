// La hoja en escritorio: una tabla que se escribe entera con el teclado. En «Concepto» se escribe como se habla («hielo
// 350») y al salir cada cosa va a su columna. Lo que solo cambia de cuenta tiene su propia columna: no es un gasto.
import { Check, ChevronsUpDown, CircleAlert, Ellipsis } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type CSSProperties, type ReactNode } from 'react';
import type { Selection } from '../../../app/state/useSelection';
import type { QuickKind } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { AmountText, CategoryMark, IconButton, KIND_ICON, KindBadge, Menu, RowMark, cx, type MenuItem } from '../../../ui';
import { withThousands } from '../../../ui/domain/typedAmount';
import { isoToDmy } from '../logic/dates';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, completeChoice, completeOption, normalizeCell, resolveOption, type GridColumn } from '../logic/grid';
import { COL_ACCOUNT, COL_KIND, LACKS, isBlank, narrow, readRow, splitRoute, spread, tidyAmount, writeCell, type ListField, type SheetResult, type SheetRow } from '../logic/sheet';
import { useRowNote } from './Lines';
import type { PickWhat } from './PickSheet';
import { ReceiptMark } from './ReceiptMark';
import { RowTaxes } from './RowTaxes';
import type { ManySheet } from './useManySheet';

type Side = 'in' | 'moved' | 'out';
interface Col {
  key: string;
  label: string;
  field?: ListField;
  /** Columna de dinero: la fila escribe en la de su tipo. */
  side?: Side;
}
const SIDE_KIND: Record<Side, QuickKind> = { in: 'income', moved: 'transfer', out: 'expense' };
const KIND_SIDE: Record<QuickKind, Side> = { income: 'in', transfer: 'moved', expense: 'out' };

/** El ancho mínimo de cada columna, en rem. Lo que sobra se reparte en la misma proporción. */
const LEAD = [2.5, 2.25] as const;
const TAIL = 2.5;
/** Con montos por confirmar, la última columna lleva dos botones, uno al lado del otro. */
const TAIL_ASK = 5.25;
const widthOf = (c: Col, figures: number): number => (c.side !== undefined ? Math.max(6.5, figures * 0.56 + 1.1) : c.key === COL_DATE ? 6.25 : c.key === COL_DESCRIPTION ? 11 : c.field?.role === 'category' ? 9.5 : 8);

/** La columna de dinero de una fila: la de su tipo. */
const amountCol = (row: SheetRow): string => KIND_SIDE[(row.cells[COL_KIND] as QuickKind | undefined) ?? 'expense'];

export interface LedgerProps {
  sheet: ManySheet;
  selection: Selection;
  repeated: ReadonlyMap<string, string>;
  /** Columnas elegidas por la persona, además de las de siempre. */
  chosen: ReadonlySet<string>;
  onPick: (id: string, what: PickWhat) => void;
  onActive: (id: string | null) => void;
  /** Con las columnas que hay desde la celda donde se pega. */
  onPaste: (text: string, at: { row: string; columns: string[] }) => boolean;
  onSave: () => void;
  rowMenu: (id: string) => readonly MenuItem[];
  fresh: ReadonlySet<string>;
  photos: ReadonlyMap<string, File | null>;
  /** Lo que se hace con las filas marcadas, en el sitio de la suma. */
  foot?: ReactNode;
}

/** Las columnas a la vista: las de siempre, las elegidas y las que alguna fila necesita para no callarse nada. */
export function ledgerColumns(sheet: ManySheet, chosen: ReadonlySet<string>, t: (k: string) => string): Col[] {
  const { data, results, fields, common } = sheet;
  const used = (key: string) => chosen.has(key) || data.rows.some((r) => (r.cells[key] ?? '').trim() !== '');
  const category = fields.find((f) => f.role === 'category');
  // La cuenta de una transferencia va donde las demás llevan la categoría: ahí no hace falta otra columna.
  const strayed = data.rows.some((r) => (r.cells[COL_ACCOUNT] ?? '').trim() !== '' && (category === undefined || splitRoute(r.cells[COL_ACCOUNT]!).to === null));
  const moves = results.some((r) => r.kind === 'transfer' && r.state !== 'blank') || data.kind === 'transfer';
  return [
    ...(used(COL_DATE) ? [{ key: COL_DATE, label: t('grid.date') }] : []),
    { key: COL_DESCRIPTION, label: t('grid.description') },
    ...fields.filter((f) => f.role === 'category' || f.role === 'contact' || chosen.has(f.id) || (used(f.id) && !common.some((c) => c.fieldId === f.id))).map((f): Col => ({ key: f.id, label: f.label, field: f })),
    ...(chosen.has(COL_ACCOUNT) || strayed || (moves && category === undefined) ? [{ key: COL_ACCOUNT, label: t('account.label') }] : []),
    { key: 'in', label: t('many.side.inCol'), side: 'in' as const },
    ...(moves ? [{ key: 'moved', label: t('many.side.movedCol'), side: 'moved' as const }] : []),
    { key: 'out', label: t('many.side.outCol'), side: 'out' as const },
  ];
}

export function Ledger({ sheet, selection, repeated, chosen, onPick, onActive, onPaste, onSave, rowMenu, fresh, photos, foot }: LedgerProps) {
  const t = useT('capture');
  const root = useRef<HTMLTableElement>(null);
  const { data, results, line, accounts, currency, locale, count } = sheet;
  const [active, setActive] = useState<string | null>(null);
  const noteOf = useRowNote(sheet, repeated);
  const columns = ledgerColumns(sheet, chosen, t);
  const goTo = useRef<{ row: string; col: string } | null>(null);
  const caret = useRef<{ from: number; to: number } | null>(null);
  const start = useRef('');

  // Siempre hay un renglón en blanco al final donde seguir.
  const { rows } = data;
  const lastBlank = rows.length > 0 && isBlank(rows.at(-1)!);
  useLayoutEffect(() => {
    if (!lastBlank) sheet.change((d) => (d.rows.length > 0 && isBlank(d.rows.at(-1)!) ? d : { ...d, rows: [...d.rows, { id: sheet.makeId(), cells: { [COL_KIND]: d.kind } }] }), { quiet: true });
  }, [lastBlank]);

  const cellAt = (row: string, col: string) => root.current?.querySelector<HTMLTextAreaElement>(`[data-row="${row}"] [data-col="${col}"]`) ?? null;
  useLayoutEffect(() => {
    if (caret.current !== null) {
      const { from, to } = caret.current;
      caret.current = null;
      (document.activeElement as HTMLTextAreaElement | null)?.setSelectionRange?.(from, to);
    }
    const g = goTo.current;
    if (g === null) return;
    const el = cellAt(g.row, g.col);
    if (el === null) return;
    goTo.current = null;
    el.focus();
    el.select();
  });

  /** Reparte lo escrito en el concepto. Devuelve la fila como queda. */
  const settle = (row: SheetRow): SheetRow => {
    sheet.setWriting(null);
    if ((row.cells[COL_DESCRIPTION] ?? '') === start.current) return row;
    const next = spread(row, line);
    start.current = next.cells[COL_DESCRIPTION] ?? '';
    sheet.edit(row.id, () => next, { quiet: true });
    return next;
  };
  const below = (at: number, col: string) => {
    const next = rows[at + 1];
    if (next !== undefined) goTo.current = { row: next.id, col };
  };

  /** La columna que toca en esa fila: en una transferencia, el sitio de la categoría es el de sus cuentas. */
  const wide = columns.some((c) => c.key === COL_ACCOUNT);
  const place = (row: SheetRow, col: Col, kind: QuickKind): Col => (!wide && kind === 'transfer' && !isBlank(row) && col.field?.role === 'category' ? { key: COL_ACCOUNT, label: t('account.label') } : col);
  const valueOf = (row: SheetRow, col: Col): string => (col.side === undefined ? (row.cells[col.key] ?? '') : amountCol(row) === col.side ? (row.cells[COL_AMOUNT] ?? '') : '');
  const gridCol = (row: SheetRow, col: Col): GridColumn => {
    const kind = (row.cells[COL_KIND] as QuickKind | undefined) ?? 'expense';
    if (col.field !== undefined) return { key: col.key, kind: 'field', label: col.label, field: narrow(col.field, kind) };
    if (col.key === COL_ACCOUNT) return { key: col.key, kind: 'choice', label: col.label, choices: accounts.map((a) => ({ id: a.id, label: a.name })) };
    return { key: col.key, kind: col.key === COL_DATE ? 'date' : 'description', label: col.label };
  };

  const write = (row: SheetRow, col: Col, raw: string, adding: boolean) => {
    let value = raw.replaceAll('\n', ' ');
    if (col.side !== undefined) {
      const kind = SIDE_KIND[col.side];
      value = withThousands(value, locale);
      sheet.edit(row.id, (r) => writeCell(amountCol(r) === col.side ? r : { ...r, cells: { ...r.cells, [COL_KIND]: kind } }, COL_AMOUNT, value), { quiet: true });
      return;
    }
    if (adding) {
      const g = gridCol(row, col);
      const hit = g.field?.type === 'list' ? completeOption(value, (g.field as ListField).options) : g.kind === 'choice' ? completeChoice(value, g.choices ?? []) : null;
      if (hit !== null && hit.length > value.length) {
        caret.current = { from: value.length, to: hit.length };
        value += hit.slice(value.length);
      }
    }
    if (col.key === COL_DESCRIPTION) sheet.setWriting(row.id);
    sheet.writeCell(row.id, col.key, value, { quiet: true });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, row: SheetRow, at: number, col: Col) => {
    const el = e.currentTarget;
    const ctrl = e.ctrlKey || e.metaKey;
    const ci = columns.findIndex((c) => c === col || (col.key === COL_ACCOUNT && !wide && c.field?.role === 'category'));
    const stop = () => e.preventDefault();
    if (ctrl && e.key === 'Enter') {
      stop();
      const taxesOf = (r: SheetRow) => (readRow(r, sheet.ctx).taxes ?? []).map((x) => x.taxId).join();
      // Un impuesto que trae el concepto recién escrito se ve en la fila antes de guardar con él.
      if (taxesOf(settle(row)) === taxesOf(row)) onSave();
    } else if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'z') {
      stop();
      sheet.setWriting(null);
      sheet.undo();
    } else if (ctrl && e.key.toLowerCase() === 'd') {
      stop();
      const above = rows[at - 1];
      if (above !== undefined) sheet.edit(row.id, (r) => ({ id: r.id, cells: { ...above.cells } }));
    } else if (e.altKey && e.key === 'ArrowDown') {
      stop();
      const above = rows[at - 1];
      if (above === undefined) return;
      if (col.side !== undefined) sheet.edit(row.id, (r) => writeCell({ ...r, cells: { ...r.cells, [COL_KIND]: above.cells[COL_KIND] ?? '' } }, COL_AMOUNT, above.cells[COL_AMOUNT] ?? ''));
      else sheet.writeCell(row.id, col.key, above.cells[col.key] ?? '');
    } else if (e.key === 'Enter') {
      stop();
      if (e.nativeEvent.isComposing) return;
      if (col.key === COL_DESCRIPTION) {
        const after = settle(row);
        if (isBlank(after)) return;
        if ((after.cells[COL_AMOUNT] ?? '').trim() === '') goTo.current = { row: row.id, col: amountCol(after) };
        else below(at, COL_DESCRIPTION);
      } else if (col.side !== undefined) below(at, COL_DESCRIPTION);
      else below(at, col.key);
      el.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const other = rows[at + (e.key === 'ArrowUp' ? -1 : 1)];
      if (other === undefined) return;
      stop();
      (cellAt(other.id, col.key) ?? cellAt(other.id, columns[ci]!.key) ?? cellAt(other.id, COL_ACCOUNT))?.focus();
    } else if ((e.key === 'ArrowLeft' && el.selectionStart === 0 && el.selectionEnd === 0) || (e.key === 'ArrowRight' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length)) {
      const next = columns[ci + (e.key === 'ArrowLeft' ? -1 : 1)];
      if (next === undefined) return;
      stop();
      cellAt(row.id, place(row, next, (row.cells[COL_KIND] as QuickKind | undefined) ?? 'expense').key)?.focus();
    }
  };

  const api = useRef({} as RowApi).current;
  Object.assign(api, {
    sheet, t, noteOf, place, valueOf, gridCol, write, settle, onKey, onPick, rowMenu,
    onPaste: (text, row, col) => onPaste(text, { row, columns: columns.slice(columns.findIndex((c) => c.key === col)).map((c) => c.key) }),
    toggle: (id, range) => (range ? selection.extend(id) : selection.toggle(id)),
    enter: (row) => {
      sheet.mark();
      setActive(row.id);
      onActive(row.id);
      start.current = row.cells[COL_DESCRIPTION] ?? '';
    },
    leave: (row) => setActive((a) => (a === row.id ? null : a)),
    focusNext: (row, col) => {
      goTo.current = { row, col };
    },
  } satisfies RowApi);

  const sums: Partial<Record<Side, number>> = { in: count.inMinor, moved: count.movedMinor, out: count.outMinor };
  const lead = columns.findIndex((c) => c.side !== undefined);
  // Con montos de nueve cifras, sus columnas crecen: una cifra partida en dos renglones no se lee.
  const figures = Math.max(...Object.values(sums).map((n) => sheet.money(n).length), ...rows.map((r) => (r.cells[COL_AMOUNT] ?? '').length));
  const widths = columns.map((c) => widthOf(c, figures));
  const add = (list: readonly number[]) => list.reduce((n, w) => n + w, 0);
  const tail = results.some((r) => r.state === 'ask') ? TAIL_ASK : TAIL;
  const all = add([...LEAD, ...widths, tail]);
  const part = (rem: number): CSSProperties => ({ inlineSize: `${(rem / all) * 100}%` });
  return (
    <div className="bt-ledger" data-picking={selection.active || undefined}>
      <div className="bt-ledger__scroll">
        <table ref={root} className="bt-table" style={{ minInlineSize: `${all}rem` }} aria-label={t('many.rows')}>
          <colgroup>
            {LEAD.map((w, i) => <col key={i} style={part(w)} />)}
            {columns.map((c, i) => <col key={c.key} style={part(widths[i]!)} />)}
            <col style={part(tail)} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col"><span className="visually-hidden">{t('grid.rowNumber')}</span></th>
              <th scope="col"><span className="visually-hidden">{t('kind.label')}</span></th>
              {columns.map((c) => <th key={c.key} scope="col" className={cx(c.side !== undefined && 'is-money')}>{c.label}</th>)}
              <th scope="col"><span className="visually-hidden">{t('grid.actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, at) => {
              const on = active === row.id;
              const ghost = on && sheet.ghost?.id === row.id ? sheet.ghost : null;
              const mark = selection.mark(row.id);
              return (
                <LedgerRow
                  key={row.id}
                  api={api}
                  row={row}
                  result={results[at]!}
                  at={at}
                  last={at === rows.length - 1}
                  on={on}
                  ghost={ghost}
                  columns={columns}
                  shared={data}
                  checked={mark.checked}
                  picking={mark.picking}
                  repeated={repeated.get(row.id)}
                  fresh={fresh.has(row.id)}
                  hinted={sheet.hint?.rowId === row.id}
                  photo={row.photo === undefined ? undefined : (photos.get(row.photo) ?? null)}
                />
              );
            })}
          </tbody>
        </table>
        <div className="bt-ledger__blank" aria-hidden="true" onClick={() => root.current?.querySelector<HTMLElement>('[data-write]')?.focus()} />
        {/* Completando un lote, la suma de lo que queda en la tabla no es la del papel: sobra. */}
        {(foot === null || foot === undefined) && !sheet.completing ? (
        <dl className="bt-ledger__foot" style={{ minInlineSize: `${all}rem`, gridTemplateColumns: [add([...LEAD, ...widths.slice(0, lead)]), ...widths.slice(lead), tail].map((w) => `minmax(0, ${w}fr)`).join(' ') }}>
          <div className="bt-ledger__sum">{t('many.sums')}</div>
          {columns.slice(lead).map((c) => (
            <div key={c.key}>
              <dt className="visually-hidden">{c.label}</dt>
              <dd>
                <AmountText minor={sums[c.side!] ?? 0} currency={currency} neutral reveal symbol={false} rule="single" />
              </dd>
            </div>
          ))}
        </dl>
        ) : null}
      </div>
      {foot}
    </div>
  );
}

/** Lo que una fila pide a la tabla. No cambia nunca: así solo se vuelve a pintar la fila que cambió. */
interface RowApi {
  sheet: ManySheet;
  t: ReturnType<typeof useT>;
  toggle: (id: string, range: boolean) => void;
  noteOf: ReturnType<typeof useRowNote>;
  place: (row: SheetRow, col: Col, kind: QuickKind) => Col;
  valueOf: (row: SheetRow, col: Col) => string;
  gridCol: (row: SheetRow, col: Col) => GridColumn;
  write: (row: SheetRow, col: Col, raw: string, adding: boolean) => void;
  settle: (row: SheetRow) => void;
  onKey: (e: KeyboardEvent<HTMLTextAreaElement>, row: SheetRow, at: number, col: Col) => void;
  onPaste: (text: string, row: string, col: string) => boolean;
  onPick: LedgerProps['onPick'];
  rowMenu: LedgerProps['rowMenu'];
  enter: (row: SheetRow) => void;
  leave: (row: SheetRow) => void;
  focusNext: (row: string, col: string) => void;
}

interface LedgerRowProps {
  api: RowApi;
  row: SheetRow;
  result: SheetResult;
  at: number;
  last: boolean;
  on: boolean;
  ghost: SheetRow | null;
  columns: readonly Col[];
  shared: Pick<ManySheet['data'], 'accountId' | 'date' | 'values'>;
  checked: boolean;
  picking: boolean;
  repeated: string | undefined;
  fresh: boolean;
  /** La pista señala esta fila. */
  hinted: boolean;
  /** `undefined`: la fila no lleva foto. */
  photo: File | null | undefined;
}

const sameRow = (a: LedgerRowProps, b: LedgerRowProps): boolean =>
  a.row === b.row && a.result === b.result && a.at === b.at && a.last === b.last && a.on === b.on && a.ghost === b.ghost && a.checked === b.checked && a.picking === b.picking && a.repeated === b.repeated && a.fresh === b.fresh && a.hinted === b.hinted && a.photo === b.photo &&
  a.shared.accountId === b.shared.accountId && a.shared.date === b.shared.date && a.shared.values === b.shared.values && a.columns.length === b.columns.length && a.columns.every((c, i) => c.key === b.columns[i]!.key && c.field === b.columns[i]!.field);

const LedgerRow = memo(function LedgerRow({ api, row, result, at, last: isLast, on, ghost, columns, shared: data, checked, picking, repeated, fresh, hinted, photo }: LedgerRowProps) {
  // Lo que pasa al tocar o escribir se pide a `api` en ese momento: la fila puede llevar rato sin pintarse.
  const { sheet, t, noteOf, place, valueOf, rowMenu } = api;
  const { accounts, locale, currency, money } = sheet;
  const blank = result.state === 'blank';
  const last = blank && isLast;
  const kind = (ghost?.cells[COL_KIND] ?? row.cells[COL_KIND] ?? 'expense') as QuickKind;
  // Mientras se escribe la fila no se regaña: se dice al salir de ella. Que la factura ya está anotada, en cuanto se sabe.
  const note = blank || (on && (photo === undefined || repeated === undefined)) ? null : noteOf(row, result);
  const named = result.description || t('grid.row', { n: at + 1 });
  return (
    <tr data-row={row.id} data-state={result.state} className={cx(on && 'is-on', last && 'is-next', checked && 'is-marked', fresh && 'is-fresh', hinted && 'is-hint')}>
      <th scope="row" className="bt-td-n">
        <span className="num">{at + 1}</span>
        {blank ? null : <RowMark checked={checked} picking={picking} onToggle={(range) => api.toggle(row.id, range)} name={named} />}
      </th>
      <td className="bt-td-kind">
        <Menu
          label={t('many.kindOf', { name: named })}
          items={(['income', 'expense', 'transfer'] as const).map((k) => ({
            id: k, label: tGlobal(`ui.kind.${k}`), icon: KIND_ICON[k],
            onSelect: () => {
              api.sheet.writeKind([row.id], k);
              if (last) api.sheet.set('kind', k, { quiet: true });
              api.focusNext(row.id, COL_DESCRIPTION);
              if (k === 'transfer' && !last) api.onPick(row.id, { on: 'account', to: true });
            },
          }))}
          trigger={(props) => (
            <button type="button" className="bt-kind ui-state" data-idle={blank || undefined} tabIndex={-1} aria-label={`${t('many.kindOf', { name: named })}: ${tGlobal(`ui.kind.${kind}`)}`} {...props}>
              <KindBadge kind={kind} iconOnly />
            </button>
          )}
        />
      </td>
      {columns.map((column) => {
        const col = place(row, column, kind);
        const value = valueOf(row, col);
        const mine = col.side === undefined || amountCol(row) === col.side;
        const shared = col.field !== undefined && value === '' && !blank && kind !== 'transfer' ? (data.values[col.key] ?? '') : '';
        const guess = ghost === null || col.key === COL_DESCRIPTION ? '' : col.side === undefined ? (ghost.cells[col.key] ?? '') : KIND_SIDE[kind] === col.side ? (ghost.cells[COL_AMOUNT] ?? '') : '';
        const hint = col.key === COL_DESCRIPTION ? (photo !== undefined ? t('many.concept') : last ? t('many.example') : kind === 'transfer' ? result.description : '') : col.key === COL_DATE ? isoToDmy(data.date) : col.key === COL_ACCOUNT && !blank ? (accounts.find((a) => a.id === data.accountId)?.name ?? '') : '';
        const issue = on ? undefined : result.issues.find((i) => i.col === col.key || (i.col === COL_AMOUNT && col.side !== undefined && mine));
        const text = value || guess || shared;
        const option = col.field?.type === 'list' && col.field.role === 'category' ? resolveOption(text, col.field.options) : undefined;
        const pickable = col.key === COL_ACCOUNT || col.key === COL_DATE || col.field !== undefined;
        const off = col.field !== undefined && kind === 'transfer' && value === '';
        return (
          <td key={column.key} className={cx('bt-td', col.side !== undefined && 'is-money', issue !== undefined && (LACKS.has(issue.issue) ? 'is-lacks' : 'is-bad'), row.usual?.includes(col.key) === true && 'is-usual', result.state === 'ask' && col.side !== undefined && mine && 'is-ask')}>
            <div className="bt-cell">
              {photo !== undefined && col.key === COL_DESCRIPTION ? <ReceiptMark file={photo} small /> : null}
              {option === undefined ? null : <CategoryMark category={option} size="sm" />}
              <textarea
                rows={1}
                data-col={col.key}
                {...(last && col.key === COL_DESCRIPTION ? { 'data-write': '' } : {})}
                className={cx(col.side !== undefined && 'num')}
                aria-label={`${col.label}, ${t('grid.row', { n: at + 1 })}`}
                aria-invalid={issue !== undefined}
                {...(issue === undefined ? {} : { title: t(`grid.issue.${issue.issue}`) })}
                inputMode={col.side === undefined ? undefined : 'decimal'}
                autoComplete="off"
                enterKeyHint="next"
                spellCheck={col.key === COL_DESCRIPTION}
                readOnly={off}
                tabIndex={off || (col.side !== undefined && !mine && !blank) ? -1 : 0}
                placeholder={guess || shared || hint}
                value={value}
                onFocus={(e) => {
                  api.enter(row);
                  // Como al llegar con el teclado: en una cifra, lo que se escribe la reemplaza (también la que propuso el concepto).
                  if (col.side !== undefined) e.currentTarget.select();
                }}
                onMouseUp={col.side === undefined ? undefined : (e) => e.preventDefault()}
                onBlur={(e) => {
                  const now = api.sheet.peek(row.id) ?? row;
                  if (col.key === COL_DESCRIPTION) api.settle(now);
                  else if (col.side !== undefined && mine) {
                    const tidy = tidyAmount(value, locale, currency.minorDigits, money);
                    if (tidy !== value) api.sheet.edit(row.id, (r) => ({ ...r, cells: { ...r.cells, [COL_AMOUNT]: tidy } }), { quiet: true });
                  } else if (col.side === undefined) {
                    const tidy = normalizeCell(api.gridCol(row, col), value, api.sheet.ctx);
                    if (tidy !== value) api.sheet.edit(row.id, (r) => ({ ...r, cells: { ...r.cells, [col.key]: tidy } }), { quiet: true });
                  }
                  if (!(e.relatedTarget instanceof Node && e.currentTarget.closest('tr')?.contains(e.relatedTarget))) api.leave(row);
                }}
                onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
                  if (api.onPaste(e.clipboardData.getData('text/plain'), row.id, column.key)) e.preventDefault();
                }}
                onChange={(e) => api.write(row, col, e.currentTarget.value, !((e.nativeEvent as InputEvent).inputType ?? '').startsWith('delete'))}
                onKeyDown={(e) => api.onKey(e, row, at, col)}
              />
              {pickable && !off ? (
                <button type="button" className="bt-cell__pick" tabIndex={-1} aria-label={t('many.pick.field', { name: col.label })} onMouseDown={(e) => e.preventDefault()} onClick={() => api.onPick(row.id, col.field !== undefined ? { on: 'field', field: col.field } : col.key === COL_DATE ? { on: 'date' } : { on: 'account', to: kind === 'transfer' })}>
                  <ChevronsUpDown aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {note !== null && col.key === COL_DESCRIPTION ? (
              <span className="bt-line__note" data-bad={note.bad || undefined}><CircleAlert aria-hidden="true" />{note.text}</span>
            ) : null}
            {col.key === COL_DESCRIPTION ? <RowTaxes sheet={sheet} row={row} result={result} /> : null}
          </td>
        );
      })}
      <td className="bt-td-more">
        {result.state === 'ask' ? <IconButton size="sm" variant="secondary" icon={Check} label={t('many.confirmOne', { name: named })} onClick={() => api.sheet.confirm([row.id])} /> : null}
        {blank ? null : <Menu label={t('many.rowMenu', { name: named })} items={rowMenu(row.id)} trigger={(props) => <IconButton size="sm" icon={Ellipsis} label={t('many.rowMenu', { name: named })} {...props} />} />}
      </td>
    </tr>
  );
}, sameRow);
