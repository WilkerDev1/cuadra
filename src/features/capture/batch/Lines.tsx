// Las filas en el teléfono y la tableta: un renglón cada una, con lo que la distingue. Tocar una la abre ahí mismo.
import { Check, CircleAlert, Circle, Sparkles } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Selection } from '../../../app/state/useSelection';
import { formatShortDate } from '../../../i18n/format';
import { useT } from '../../../i18n';
import { AmountText, CategoryMark, IconButton, KindBadge, cx } from '../../../ui';
import { COL_AMOUNT, COL_DESCRIPTION, resolveOption } from '../logic/grid';
import { COL_KIND, cellOf, isBlank, readRow, type SheetResult, type SheetRow } from '../logic/sheet';
import { ReceiptMark } from './ReceiptMark';
import type { ManySheet } from './useManySheet';

/** Lo que hay que resolver en una fila, en una frase. */
export function useRowNote(sheet: ManySheet, repeated: ReadonlyMap<string, string>): (row: SheetRow, result: SheetResult) => { text: string; bad: boolean } | null {
  const t = useT('capture');
  return (row, result) => {
    const issue = result.issues.find((i) => i.issue !== 'required') ?? result.issues[0];
    if (issue !== undefined) {
      const field = sheet.fields.find((f) => f.id === issue.col);
      if (issue.issue === 'amount_missing' && row.doubts?.includes('foreign_currency') === true) return { text: t('text.foreign', { currency: sheet.currency.code }), bad: false };
      return { text: issue.issue === 'required' && field !== undefined ? t('many.needs', { name: field.label }) : t(`grid.issue.${issue.issue}`), bad: result.state === 'bad' };
    }
    const same = repeated.get(row.id);
    if (same !== undefined) return { text: same, bad: false };
    if (row.check?.includes(COL_KIND) === true) return { text: t('many.checkKind'), bad: false };
    return row.doubts?.includes('several_dates') === true ? { text: t('text.severalDates'), bad: false } : null;
  };
}

/** De qué es la fila y en qué se aparta de lo de todas. */
export function useRowMeta(sheet: ManySheet): (result: SheetResult) => string[] {
  const t = useT('capture');
  const { accounts, fields, today, data, common, category } = sheet;
  const name = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? '';
  return (r) => {
    const parts: string[] = [];
    if (r.kind === 'transfer') parts.push(r.toId === null ? t('many.from', { name: name(r.accountId) }) : t('many.route', { from: name(r.accountId), to: name(r.toId) }));
    else {
      if (category !== undefined && r.values[category.id] === undefined) parts.push(t('many.noCategory'));
      for (const f of fields) {
        const v = r.values[f.id];
        if (v === undefined) continue;
        const text = v.type === 'bool' ? (v.value ? f.label : '') : cellOf(f, v, '', '');
        // Lo que se dijo para todas ya está arriba.
        if (text !== '' && !common.some((c) => c.fieldId === f.id) && (f.role === 'category' || text !== data.values[f.id])) parts.push(text);
      }
      if (r.own.account) parts.push(name(r.accountId));
    }
    if (r.own.date) parts.push(formatShortDate(r.date, today));
    return parts;
  };
}

export function RowMarkOf({ sheet, result, row }: { sheet: ManySheet; result: SheetResult; row: SheetRow }) {
  if (result.kind === 'transfer') return <KindBadge kind="transfer" size="mark" iconOnly />;
  const { category } = sheet;
  const text = category === undefined ? '' : (row.cells[category.id] ?? '') || (sheet.data.values[category.id] ?? '');
  const option = category === undefined ? undefined : resolveOption(text, category.options);
  return option === undefined ? <KindBadge kind={result.kind} size="mark" iconOnly /> : <CategoryMark category={option} />;
}

export interface LinesProps {
  sheet: ManySheet;
  selection: Selection;
  repeated: ReadonlyMap<string, string>;
  /** Las fotos de las filas. */
  photos: ReadonlyMap<string, File | null>;
  editing: string | null;
  editor: (row: SheetRow, result: SheetResult, n: number) => ReactNode;
  onOpen: (id: string) => void;
  onMark?: (rowIds: readonly string[]) => void;
  /** Lo que se está escribiendo abajo, ya leído. */
  writing: readonly SheetRow[];
  /** Guardadas: se leen, no se tocan. */
  ink?: boolean;
  fresh: ReadonlySet<string>;
  /** Cambió el sitio que queda (las teclas propias): se vuelve al final. */
  room?: boolean;
}

export function Lines({ sheet, selection, repeated, photos, editing, editor, onOpen, onMark, writing, ink = false, fresh, room = false }: LinesProps) {
  const t = useT('capture');
  const noteOf = useRowNote(sheet, repeated);
  const metaOf = useRowMeta(sheet);
  const end = useRef<HTMLLIElement>(null);
  const shown = sheet.data.rows.flatMap((row, i) => (isBlank(row) && row.id !== editing ? [] : [{ row, result: sheet.results[i]! }]));
  const last = shown.length;
  // Se escribe al final: la fila nueva y la anterior quedan a la vista.
  const seen = useRef(last);
  useEffect(() => {
    const more = last > seen.current;
    seen.current = last;
    if (editing === null && (more || writing.length > 0)) end.current?.scrollIntoView({ block: 'nearest' });
  }, [last, writing.length > 0, editing]);

  useEffect(() => {
    if (room) end.current?.scrollIntoView({ block: 'nearest' });
  }, [room]);

  const line = (row: SheetRow, result: SheetResult, n: number, live = false) => {
    const note = live ? null : noteOf(row, result);
    const meta = metaOf(result);
    const name = result.kind === 'transfer' || (row.cells[COL_DESCRIPTION] ?? '').trim() !== '' || result.minor !== null ? result.description : t('review.noDescription');
    const typed = (row.cells[COL_AMOUNT] ?? '').trim();
    const usual = row.usual !== undefined && row.usual.length > 0;
    return (
      <>
        <span className="bt-line__n num">{n}</span>
        {row.photo === undefined ? <RowMarkOf sheet={sheet} result={result} row={row} /> : <ReceiptMark file={photos.get(row.photo)} />}
        <span className="bt-line__text">
          <b>{name}</b>
          {meta.length === 0 ? null : (
            <small>
              {meta.join(' · ')}
              {usual && live ? <Sparkles aria-label={t('many.usual')} /> : null}
            </small>
          )}
          {note === null ? null : (
            <small className="bt-line__note" data-bad={note.bad || undefined}>
              <CircleAlert aria-hidden="true" />
              {note.text}
            </small>
          )}
        </span>
        <span className={cx('bt-line__amount', result.state === 'ask' && 'is-ask')}>
          {result.minor === null ? (
            typed === '' ? <span className="bt-line__none">{t('many.noAmount')}</span> : <span className="bt-line__none">{typed}</span>
          ) : (
            <AmountText minor={result.minor} kind={result.kind} currency={sheet.currency} reveal symbol={false} />
          )}
        </span>
      </>
    );
  };

  return (
    <ol className="bt-lines" aria-label={t('many.rows')} {...(ink ? {} : selection.listProps)}>
      {shown.map(({ row, result }, i) => {
        if (row.id === editing) return <li key={row.id} className="bt-line is-open">{editor(row, result, i + 1)}</li>;
        const marked = selection.has(row.id);
        return (
          <li key={row.id} data-row={row.id} className={cx('bt-line', marked && 'is-marked', fresh.has(row.id) && 'is-fresh')} data-state={result.state}>
            {ink ? (
              <div className="bt-line__open">{line(row, result, i + 1)}</div>
            ) : (
              <button type="button" className="bt-line__open ui-state" aria-pressed={selection.active ? marked : undefined} onClick={() => onOpen(row.id)}>
                {selection.active ? <span className="bt-line__mark" aria-hidden="true">{marked ? <Check /> : <Circle />}</span> : null}
                {line(row, result, i + 1)}
              </button>
            )}
            {result.state === 'ask' && !ink ? <IconButton variant="secondary" icon={Check} label={t('many.confirmOne', { name: result.description })} onClick={() => sheet.confirm([row.id])} /> : null}
          </li>
        );
      })}
      {writing.map((row, i) => (
        <li key={`w${i}`} className="bt-line is-now" aria-hidden="true">
          <div className="bt-line__open">{line(row, readRow(row, sheet.ctx), last + i + 1, true)}</div>
        </li>
      ))}
      {writing.length > 0
        ? null
        : sheet.common.map((c) => (
            <li key={c.fieldId} className="bt-lines__common">
              <button type="button" className="ui-state" disabled={onMark === undefined} onClick={() => onMark?.(c.rowIds)}>
                <Sparkles aria-hidden="true" />
                {t('many.commonShort', { value: c.text, n: c.rowIds.length })}
              </button>
            </li>
          ))}
      <li ref={end} className="bt-lines__end" aria-hidden="true" />
    </ol>
  );
}
