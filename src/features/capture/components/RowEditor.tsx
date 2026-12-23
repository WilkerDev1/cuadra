// Una fila de la revisión, en móvil: los mismos datos que la tabla, uno debajo de otro.
import { Trash2 } from 'lucide-react';
import type { FieldValues, Id, Minor } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { Button, Chip, Field, Input, Select, Sheet } from '../../../ui';
import { useSignedAmount } from '../hooks';
import { isoToDmy, parseLooseDate } from '../logic/dates';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION, fieldValue, resolveChoice, type EvalContext, type GridColumn } from '../logic/grid';
import { cellText, COL_ACCOUNT, COL_KIND, COL_TO, type ReviewResult, type ReviewRow } from '../logic/review';
import { valueFits } from '../logic/quick';
import { DateGroup } from './DateGroup';
import { FieldsPanel } from './FieldsPanel';

export interface RowEditorProps {
  row: ReviewRow;
  index: number;
  result: ReviewResult;
  columns: readonly GridColumn[];
  ctx: EvalContext;
  defaultDate: string;
  onCell: (key: string, value: string) => void;
  onAmount: (minor: Minor) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function RowEditor({ row, index, result, columns, ctx, defaultDate, onCell, onAmount, onRemove, onClose }: RowEditorProps) {
  const t = useT('capture');
  const money = useSignedAmount();
  const error = (key: string) => {
    const issue = result.issues.find((i) => i.col === key);
    return issue !== undefined ? { error: t(`grid.issue.${issue.issue}`) } : row.check?.includes(key) === true ? { help: t('grid.guessed') } : {};
  };
  const choice = (key: string) => {
    const col = columns.find((c) => c.key === key);
    if (col === undefined) return null;
    const choices = col.choices ?? [];
    return (
      <Field label={col.label} {...error(key)}>
        <Select
          value={resolveChoice(row.cells[key] ?? '', choices)?.id ?? ''}
          placeholder={col.placeholder ?? t('review.chooseKind')}
          options={choices.map((c) => ({ value: c.id, label: c.label }))}
          onChange={(id) => onCell(key, choices.find((c) => c.id === id)?.label ?? '')}
        />
      </Field>
    );
  };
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
        {choice(COL_KIND)}
        <Field label={t('amount.label')} {...error(COL_AMOUNT)}>
          <Input className="num" inputMode="decimal" autoComplete="off" value={row.cells[COL_AMOUNT] ?? ''} onChange={(e) => onCell(COL_AMOUNT, e.currentTarget.value)} />
        </Field>
        {row.amounts === undefined || result.minor !== null ? null : (
          <div className="cap-chips" role="group" aria-label={t('text.whichAmount')}>
            {row.amounts.map((m) => (
              <Chip key={m} onClick={() => onAmount(m)}>
                {money(m)}
              </Chip>
            ))}
          </div>
        )}
        <Field label={t('description.label')} {...error(COL_DESCRIPTION)}>
          <Input autoComplete="off" value={row.cells[COL_DESCRIPTION] ?? ''} onChange={(e) => onCell(COL_DESCRIPTION, e.currentTarget.value)} />
        </Field>
        {choice(COL_ACCOUNT)}
        {kind === 'transfer' || (row.cells[COL_TO] ?? '') !== '' ? choice(COL_TO) : null}
        <DateGroup
          label={t('date.label')}
          today={ctx.today}
          value={parseLooseDate(row.cells[COL_DATE] ?? '', ctx.today) ?? defaultDate}
          onChange={(d) => onCell(COL_DATE, d === '' ? '' : isoToDmy(d))}
        />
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
        <Button variant="danger" icon={Trash2} onClick={onRemove}>
          {t('review.remove')}
        </Button>
      </div>
    </Sheet>
  );
}
