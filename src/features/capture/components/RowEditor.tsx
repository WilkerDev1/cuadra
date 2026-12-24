// Una fila de la revisión, en móvil: los mismos datos que la tabla, uno debajo de otro.
import { Trash2 } from 'lucide-react';
import { AccountPicker } from '../../../app/data/pickers';
import type { AccountWithBalance, FieldValues, Id, Minor } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { Button, ButtonGroup, Chip, Field, FieldGroup, Input, Sheet } from '../../../ui';
import { useCurrency, useSignedAmount } from '../hooks';
import { isoToDmy, parseLooseDate } from '../logic/dates';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, fieldValue, resolveChoice, type EvalContext, type GridColumn } from '../logic/grid';
import { cellText, COL_ACCOUNT, COL_KIND, COL_TO, type ReviewResult, type ReviewRow } from '../logic/review';
import { valueFits } from '../logic/quick';
import { DateGroup } from './DateGroup';
import { DescriptionInput } from './DescriptionInput';
import { FieldsPanel } from './FieldsPanel';

export interface RowEditorProps {
  row: ReviewRow;
  index: number;
  result: ReviewResult;
  columns: readonly GridColumn[];
  accounts: readonly AccountWithBalance[];
  /** La cuenta de las filas que no dicen ninguna. */
  accountId: Id;
  ctx: EvalContext;
  defaultDate: string;
  onCell: (key: string, value: string) => void;
  onAmount: (minor: Minor) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function RowEditor({ row, index, result, columns, accounts, accountId, ctx, defaultDate, onCell, onAmount, onRemove, onClose }: RowEditorProps) {
  const t = useT('capture');
  const money = useSignedAmount();
  const currency = useCurrency();
  const error = (key: string) => {
    const issue = result.issues.find((i) => i.col === key);
    return issue !== undefined ? { error: t(`grid.issue.${issue.issue}`) } : row.check?.includes(key) === true ? { help: t('grid.guessed') } : {};
  };
  const chosen = (key: string): string => resolveChoice(row.cells[key] ?? '', columns.find((c) => c.key === key)?.choices ?? [])?.id ?? '';
  const labelOf = (key: string) => columns.find((c) => c.key === key)?.label ?? '';
  const pick = (key: string, id: string) => onCell(key, columns.find((c) => c.key === key)?.choices?.find((c) => c.id === id)?.label ?? '');
  const account = (key: string, fallback: Id | null) => (
    <Field label={labelOf(key)} {...error(key)}>
      <AccountPicker accounts={accounts} value={chosen(key) === '' ? fallback : chosen(key)} create={false} onChange={(id) => pick(key, id)} />
    </Field>
  );
  // El panel de campos trabaja con valores; la fila guarda texto, como la tabla.
  const kind = result.kind;
  const all = columns.flatMap((c) => (c.field === undefined ? [] : [c.field]));
  const fields =
    kind === 'transfer'
      ? []
      : all
          .filter((f) => kind === null || f.appliesTo === 'both' || (f.appliesTo === 'in') === (kind === 'income'))
          .map((f) => ({ ...f, options: f.options.filter((o) => kind === null || valueFits(all, f.id, { type: 'list', optionId: o.id }, kind)) }));
  const values: FieldValues = {};
  for (const f of all) {
    const v = fieldValue(f, row.cells[f.id] ?? '', ctx);
    if (v !== undefined && v !== 'bad') values[f.id] = v;
  }
  const dropped = result.issues.filter((i) => i.issue === 'applies' && i.col !== COL_TO);
  const setField = (id: Id, text: string) => onCell(id, text);
  return (
    <Sheet
      open
      onClose={onClose}
      title={t('review.editTitle', { n: index + 1 })}
      height="tall"
      footer={
        <Button variant="primary" fullWidth onClick={onClose}>
          {t('done')}
        </Button>
      }
    >
      <div className="cap-form">
        {row.source === undefined ? null : <p className="cap-review__source">{t('review.source', { text: row.source })}</p>}
        <FieldGroup>
          <Field label={labelOf(COL_KIND)} {...error(COL_KIND)}>
            <ButtonGroup
              label={labelOf(COL_KIND)}
              value={chosen(COL_KIND) === '' ? (kind ?? '') : chosen(COL_KIND)}
              options={(columns.find((c) => c.key === COL_KIND)?.choices ?? []).map((c) => ({ value: c.id, label: c.label }))}
              onChange={(id) => pick(COL_KIND, id)}
            />
          </Field>
          <Field label={t('amount.label')} lead {...error(COL_AMOUNT)}>
            <Input className="num" inputMode="decimal" autoComplete="off" prefix={currency.symbol ?? currency.code} value={row.cells[COL_AMOUNT] ?? ''} onChange={(e) => onCell(COL_AMOUNT, e.currentTarget.value)} />
            {row.amounts === undefined || result.minor !== null ? null : (
              <div className="cap-chips" role="group" aria-label={t('text.whichAmount')}>
                {row.amounts.map((m) => (
                  <Chip key={m} onClick={() => onAmount(m)}>
                    {money(m)}
                  </Chip>
                ))}
              </div>
            )}
          </Field>
          {kind === 'transfer' ? (
            <Field label={t('description.label')} {...error(COL_DESCRIPTION)}>
              <Input autoComplete="off" value={row.cells[COL_DESCRIPTION] ?? ''} onChange={(e) => onCell(COL_DESCRIPTION, e.currentTarget.value)} />
            </Field>
          ) : (
            <DescriptionInput
              value={row.cells[COL_DESCRIPTION] ?? ''}
              onChange={(v) => onCell(COL_DESCRIPTION, v)}
              onPick={(s) => onCell(COL_DESCRIPTION, s.description)}
              kind={kind === 'income' ? 'income' : 'expense'}
              limit={4}
              {...error(COL_DESCRIPTION)}
            />
          )}
          {account(COL_ACCOUNT, accountId)}
          {kind === 'transfer' || (row.cells[COL_TO] ?? '') !== '' ? account(COL_TO, null) : null}
          <DateGroup
            label={t('date.label')}
            today={ctx.today}
            value={parseLooseDate(row.cells[COL_DATE] ?? '', ctx.today) ?? defaultDate}
            onChange={(d) => onCell(COL_DATE, d === '' ? '' : isoToDmy(d))}
          />
          <FieldsPanel
            fields={fields}
            values={values}
            today={ctx.today}
            kind={kind === 'income' || kind === 'expense' ? kind : null}
            onChange={(id, v) => {
              const field = all.find((f) => f.id === id);
              setField(id, v === undefined || field === undefined ? '' : cellText(field, v, tGlobal('ui.yes'), tGlobal('ui.no')));
            }}
          />
        </FieldGroup>
        {dropped.length === 0 ? null : (
          <div className="cap-chips">
            {dropped.map((i) => {
              const field = all.find((f) => f.id === i.col);
              return (
                <Chip key={i.col} variant="filter" value={row.cells[i.col]} onRemove={() => onCell(i.col, '')} title={t('grid.issue.applies')}>
                  {field?.label ?? ''}
                </Chip>
              );
            })}
          </div>
        )}
        <Button variant="danger" icon={Trash2} onClick={onRemove}>
          {t('review.remove')}
        </Button>
      </div>
    </Sheet>
  );
}
