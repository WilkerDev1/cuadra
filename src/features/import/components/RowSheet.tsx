import { useAccounts, useCurrency } from '../../../app/data/hooks';
import { OptionPicker } from '../../../app/data/pickers';
import { useToday } from '../../../app/state/day';
import { canBring, equalRows, valueOf, type Decision, type Field as SpaceField, type ImportPreviewRow, type RawTable, type Review, type RowChange } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, ButtonGroup, DateField, Field, FieldGroup, maskedAmount, Sheet, Switch, useAmountsHidden } from '../../../ui';
import { shownCell } from '../logic';
import { issueKey } from './Rows';

export interface RowSheetProps {
  row: ImportPreviewRow | null;
  review: Review;
  fields: readonly SpaceField[];
  headers: RawTable['headers'];
  onDecide: (d: Decision) => void;
  onClose: () => void;
}

/** Una fila: lo que se propone, por qué, y cambiarlo. Vale al momento para ella y para las que son iguales. */
export function RowSheet({ row, review, fields, headers, onDecide, onClose }: RowSheetProps) {
  const t = useT();
  const title = row === null ? '' : (row.draft?.description ?? t('import.unread.title'));
  return (
    <Sheet open={row !== null} onClose={onClose} title={title} height="tall">
      {row === null ? null : row.draft === null || !canBring(row) ? <Unread row={row} headers={headers} /> : <Edit key={row.index} row={row} draft={row.draft} review={review} fields={fields} onDecide={onDecide} />}
    </Sheet>
  );
}

/** Lo que traía el archivo y por qué no entra. */
function Unread({ row, headers }: { row: ImportPreviewRow; headers: RawTable['headers'] }) {
  const t = useT();
  const currency = useCurrency();
  const mask = useAmountsHidden() ? maskedAmount(currency) : null;
  return (
    <div className="imp-sheet">
      <p>{row.issues.map((i) => t(issueKey(i))).join('. ')}</p>
      <dl className="imp-sheet__raw">
        {row.raw.map((text, i) => (text.trim() === '' ? null : (
          <div key={i}>
            <dt>{headers[i] === undefined || headers[i] === '' ? t('import.columns.unnamed', { n: i + 1 }) : headers[i]}</dt>
            <dd>{shownCell(text, mask)}</dd>
          </div>
        )))}
      </dl>
    </div>
  );
}

function Edit({ row, draft, review, fields, onDecide }: { row: ImportPreviewRow; draft: NonNullable<ImportPreviewRow['draft']>; review: Review; fields: readonly SpaceField[]; onDecide: (d: Decision) => void }) {
  const t = useT();
  const currency = useCurrency();
  const today = useToday();
  const accounts = useAccounts().data ?? [];
  const change = (c: RowChange) => onDecide({ do: 'change', rows: equalRows(review.rows, row.index, c), change: c });
  const plain = row.transfer === null && row.opening === null;
  const side = draft.kind === 'income' ? 'in' : 'out';
  const lists = plain ? fields.filter((f) => f.active && f.type === 'list' && (f.appliesTo === 'both' || f.appliesTo === side)) : [];
  const like = equalRows(review.rows, row.index, { kind: draft.kind === 'income' ? 'expense' : 'income' }).length;
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name;
  // Una transferencia dice de dónde a dónde: al cambiar de lado se le da la vuelta a la vista.
  const where = row.transfer === null ? nameOf(draft.accountId) : `${nameOf(row.transfer.fromAccountId) ?? ''} → ${nameOf(row.transfer.toAccountId) ?? ''}`;
  const kind = row.transfer !== null ? 'transfer' : row.opening !== null ? 'opening' : draft.kind;
  return (
    <div className="imp-sheet">
      <div className="imp-sheet__top">
        <AmountText minor={draft.amountMinor} kind={kind} size="l" currency={currency} />
        <span className="t-meta">{[where, like > 1 && plain ? t('import.alsoEqual', { n: like - 1 }) : undefined].filter((x) => x !== undefined).join(' · ')}</span>
      </div>
      {/* Un saldo inicial no entra ni sale: se tiene o se debe, con las palabras del formulario de la cuenta. */}
      <ButtonGroup
        fullWidth
        label={row.transfer !== null ? t('import.kind.of', { account: nameOf(draft.accountId) ?? '' }) : t(row.opening === null ? 'import.kind' : 'accounts.opening.direction')}
        value={draft.kind}
        onChange={(k) => change({ kind: k })}
        options={[
          { value: 'income', label: t(row.opening === null ? 'import.kind.income' : 'accounts.opening.positive') },
          { value: 'expense', label: t(row.opening === null ? 'import.kind.expense' : 'accounts.opening.negative') },
        ]}
      />
      <FieldGroup>
        {lists.map((f) => {
          const now = valueOf(row, f.id);
          const why = now !== null && 'value' in now && now.from !== 'said' ? row.filled?.values[f.id]?.why : undefined;
          const value = now !== null && 'value' in now && now.value.type === 'list' ? now.value.optionId : null;
          return (
            <Field
              key={f.id}
              label={f.label}
              aside={
                now?.from === 'alike' ? (
                  <Button size="sm" variant="ghost" onClick={() => change({ fieldId: f.id, value: now.value })}>
                    {t('import.answer.right')}
                  </Button>
                ) : undefined
              }
              {...(why !== undefined ? { help: t(`import.why.${why}`) } : now !== null && 'label' in now ? { help: t('import.row.new', { label: now.label }) } : {})}
            >
              <OptionPicker
                field={{ ...f, options: f.options.filter((o) => o.id === value || o.appliesTo === 'both' || o.appliesTo === side) }}
                value={value}
                kinds={[draft.kind]}
                onChange={(optionId) => change({ fieldId: f.id, value: { type: 'list', optionId } })}
                onClear={() => change({ fieldId: f.id, value: null })}
              />
            </Field>
          );
        })}
        <Field label={t('import.date')}>
          <DateField value={draft.date} today={today} onChange={(date) => date !== '' && change({ date })} />
        </Field>
        <Switch label={t('import.bringRow')} checked={review.include.has(row.index)} onChange={(on) => onDecide({ do: 'include', rows: [row.index], on })} />
      </FieldGroup>
    </div>
  );
}
