// Una fila abierta donde estaba: concepto y monto se escriben, lo demás se toca. Se guarda sola; «Listo» la cierra.
import { ArrowDown, ArrowUp, CalendarDays, Copy, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { QuickKind } from '../../../core';
import { formatExpression } from '../../../ui';
import { t as tGlobal, useT } from '../../../i18n';
import { ACCOUNT_ICON, Button, ButtonGroup, CategoryMark, Chip, FIELD_TYPE_ICON, IconButton, Input, KIND_ICON, Menu } from '../../../ui';
import { withThousands } from '../../../ui/domain/typedAmount';
import { formatSlotDay } from '../components/Paper';
import { categoryField } from '../logic/entry';
import { COL_AMOUNT, COL_DESCRIPTION, resolveOption } from '../logic/grid';
import { fitsKind } from '../logic/quick';
import { spread, tidyAmount, type SheetResult, type SheetRow } from '../logic/sheet';
import type { PickWhat } from './PickSheet';
import { RowTaxes } from './RowTaxes';
import type { ManySheet } from './useManySheet';

export interface LineEditorProps {
  sheet: ManySheet;
  row: SheetRow;
  result: SheetResult;
  n: number;
  note: { text: string; bad: boolean } | null;
  onPick: (what: PickWhat) => void;
  onDone: () => void;
  onNext: () => void;
}

export function LineEditor({ sheet, row, result, n, note, onPick, onDone, onNext }: LineEditorProps) {
  const t = useT('capture');
  const root = useRef<HTMLDivElement>(null);
  const { kind } = result;
  const { accounts, today, locale, currency, money } = sheet;
  /** El concepto tal como estaba al entrar: si al salir es otro, ya está dicho y se reparte, como en la tabla. */
  const written = useRef('');
  const settle = () => {
    const now = sheet.peek(row.id);
    if (now === undefined || (now.cells[COL_DESCRIPTION] ?? '') === written.current) return;
    const next = spread(now, sheet.line);
    written.current = next.cells[COL_DESCRIPTION] ?? '';
    sheet.edit(row.id, () => next, { quiet: true });
  };
  useEffect(() => {
    const want = (row.cells[COL_AMOUNT] ?? '').trim() === '' ? '[data-e="amount"]' : '[data-e="text"]';
    const el = root.current?.querySelector<HTMLInputElement>(want);
    el?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: 'nearest' });
  }, [row.id]);
  const here = kind === 'transfer' ? [] : sheet.fields.filter((f) => fitsKind(f, kind));
  const cat = categoryField(here);
  const has = (id: string) => (row.cells[id] ?? '').trim() !== '';
  const missing = new Set(result.issues.filter((i) => i.issue === 'required').map((i) => i.col));
  const shown = here.filter((f) => f === cat || has(f.id) || missing.has(f.id) || f.type === 'list');
  const rest = here.filter((f) => !shown.includes(f));
  const account = accounts.find((a) => a.id === result.accountId);
  const to = accounts.find((a) => a.id === result.toId);
  const AccountIcon = ACCOUNT_ICON[(kind === 'transfer' ? to : account)?.type ?? 'cash'];
  const bad = result.issues.some((i) => i.col === COL_AMOUNT && i.issue === 'amount');
  return (
    <div
      ref={root}
      className="bt-edit"
      role="group"
      aria-label={t('many.editRow', { n })}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          settle();
          onDone();
        }
      }}
    >
      <div className="bt-edit__kind">
        <span className="bt-line__n num">{n}</span>
        <ButtonGroup<QuickKind>
          label={t('kind.label')}
          fullWidth
          value={kind}
          onChange={(k) => {
            sheet.writeKind([row.id], k);
            if (k === 'transfer') onPick({ on: 'account', to: true });
          }}
          options={(['income', 'expense', 'transfer'] as const).map((k) => ({ value: k, label: k === 'transfer' ? t('many.transferShort') : tGlobal(`ui.kind.${k}`), icon: KIND_ICON[k] }))}
        />
      </div>
      <div className="bt-edit__main">
        <Input
          data-e="text"
          aria-label={t('description.label')}
          autoComplete="off"
          enterKeyHint="next"
          placeholder={kind === 'transfer' ? result.description : t('description.label')}
          value={row.cells[COL_DESCRIPTION] ?? ''}
          onFocus={(e) => {
            sheet.mark();
            written.current = e.currentTarget.value;
          }}
          onBlur={settle}
          onChange={(e) => sheet.writeCell(row.id, COL_DESCRIPTION, e.currentTarget.value, { quiet: true })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) root.current?.querySelector<HTMLInputElement>('[data-e="amount"]')?.focus();
          }}
        />
        <Input
          data-e="amount"
          className="num"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          aria-label={t('amount.label')}
          aria-invalid={bad}
          placeholder={t('amount.label')}
          value={row.cells[COL_AMOUNT] ?? ''}
          onFocus={(e) => {
            sheet.mark();
            e.currentTarget.select();
          }}
          onChange={(e) => sheet.writeCell(row.id, COL_AMOUNT, withThousands(e.currentTarget.value, locale), { quiet: true })}
          onBlur={() => {
            const typed = row.cells[COL_AMOUNT] ?? '';
            const tidy = tidyAmount(typed, locale, currency.minorDigits, money);
            if (tidy !== typed) sheet.edit(row.id, (r) => ({ ...r, cells: { ...r.cells, [COL_AMOUNT]: tidy } }), { quiet: true });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) onNext();
          }}
        />
      </div>
      {row.amounts !== undefined && result.minor === null ? (
        <div className="bt-edit__slots">
          {row.amounts.map((m) => (
            <Chip key={m} onClick={() => sheet.writeCell(row.id, COL_AMOUNT, money(m))}>{t('review.pickAmount', { amount: money(m) })}</Chip>
          ))}
        </div>
      ) : null}
      {note === null ? null : <p className="bt-line__note" data-bad={note.bad || undefined} role="status">{note.text}</p>}
      <div className="bt-edit__slots">
        {shown.map((f) => {
          const text = (row.cells[f.id] ?? '') || (sheet.data.values[f.id] ?? '');
          const option = f.type === 'list' ? resolveOption(text, f.options) : undefined;
          const Icon = FIELD_TYPE_ICON[f.type];
          return (
            <span key={f.id} className="bt-slot bt-slot--own" data-empty={text === '' || undefined} data-lacks={missing.has(f.id) || undefined}>
              <button type="button" className="ui-state" aria-label={text === '' ? t('many.pick.field', { name: f.label }) : t('many.sharedChange', { name: f.label, value: text })} onClick={() => onPick({ on: 'field', field: f })}>
                {f === cat && option !== undefined ? <CategoryMark category={option} size="sm" /> : <Icon aria-hidden="true" />}
                <span>{text === '' ? f.label : f.type === 'number' ? formatExpression(text, locale) : text}</span>
              </button>
              {has(f.id) ? <IconButton size="sm" icon={X} label={t('many.removeValue', { value: text })} onClick={() => sheet.writeCell(row.id, f.id, '')} /> : null}
            </span>
          );
        })}
        <button type="button" className="bt-slot ui-state" onClick={() => onPick({ on: 'account', to: kind === 'transfer' })} data-lacks={(kind === 'transfer' && to === undefined) || undefined}>
          <AccountIcon aria-hidden="true" />
          <span>{kind !== 'transfer' ? account?.name : to === undefined ? t('many.pick.to') : t('many.route', { from: account?.name ?? '', to: to.name })}</span>
        </button>
        <button type="button" className="bt-slot ui-state" aria-label={t('date.change', { date: formatSlotDay(result.date, today) })} onClick={() => onPick({ on: 'date' })}>
          <CalendarDays aria-hidden="true" />
          <span>{formatSlotDay(result.date, today)}</span>
        </button>
        {rest.length === 0 ? null : <Menu label={t('moreFields.label')} icon={Plus} items={rest.map((f) => ({ id: f.id, label: f.label, icon: FIELD_TYPE_ICON[f.type], onSelect: () => onPick({ on: 'field', field: f }) }))} />}
      </div>
      <RowTaxes sheet={sheet} row={row} result={result} />
      <div className="bt-edit__foot">
        <IconButton icon={Trash2} label={t('many.removeRow')} onClick={() => { onDone(); sheet.remove([row.id]); }} />
        <IconButton icon={Copy} label={t('many.duplicateRow')} onClick={() => sheet.duplicate([row.id])} />
        <IconButton icon={ArrowUp} label={t('many.up')} onClick={() => sheet.move(row.id, -1)} />
        <IconButton icon={ArrowDown} label={t('many.down')} onClick={() => sheet.move(row.id, 1)} />
        <Button variant="filled" onClick={onDone}>{t('done')}</Button>
      </div>
    </div>
  );
}
