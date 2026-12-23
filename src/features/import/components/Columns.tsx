import { useCurrency } from '../../../app/data/hooks';
import { entryTypes, type DateFormat, type Field as SpaceField, type RawTable } from '../../../core';
import { useT } from '../../../i18n';
import { Chip, Field, FieldGroup, maskedAmount, Select, useAmountsHidden } from '../../../ui';
import { assignTarget, BASE_TARGETS, shownCell, sampleOf, type MapOptions, type Missing, type Target } from '../logic';

const DATE_FORMATS: DateFormat[] = ['auto', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', 'dd-MM-yyyy', 'd/M/yy', 'excel_serial'];

export interface ColumnsProps {
  raw: RawTable;
  fields: readonly SpaceField[];
  targets: readonly Target[];
  options: MapOptions;
  missing: readonly Missing[];
  onChange: (targets: Target[], options: MapOptions) => void;
}

/** Qué es cada columna. Casi nunca hace falta: sale solo cuando no se entiende el archivo, o a petición. */
export function Columns({ raw, fields, targets, options, missing, onChange }: ColumnsProps) {
  const t = useT();
  const currency = useCurrency();
  const mask = useAmountsHidden() ? maskedAmount(currency) : null;
  const choices = [...BASE_TARGETS.map((value) => ({ value, label: t(`import.target.${value}`) })), ...fields.filter((f) => f.active).map((f) => ({ value: `field:${f.id}`, label: f.label }))];
  const type = targets.indexOf('type');
  const entries = options.inValues ?? [];
  const set = (patch: Partial<MapOptions>) => onChange([...targets], { ...options, ...patch });
  return (
    <div className="imp-columns">
      {missing.length === 0 ? null : (
        <ul className="imp-columns__missing" aria-live="polite">
          {missing.map((m) => (
            <li key={m}>{t(`import.missing.${m}`)}</li>
          ))}
        </ul>
      )}
      <FieldGroup>
        {raw.headers.map((header, column) => (
          <Field key={column} label={header === '' ? t('import.columns.unnamed', { n: column + 1 }) : header} help={sampleOf(raw, column, 3).map((x) => shownCell(x, mask)).join(' · ')}>
            <Select options={choices} value={targets[column] ?? 'ignore'} onChange={(v) => onChange(assignTarget(targets, column, v as Target), v === 'type' ? { ...options, inValues: entryTypes(raw, column) } : options)} />
          </Field>
        ))}
      </FieldGroup>
      {type < 0 ? null : (
        <div role="group" aria-label={t('import.columns.inValues')} className="imp-columns__types">
          <span className="t-label">{t('import.columns.inValues')}</span>
          {sampleOf(raw, type, 12).map((v) => (
            <Chip key={v} selected={entries.includes(v)} onClick={() => set({ inValues: entries.includes(v) ? entries.filter((x) => x !== v) : [...entries, v] })}>
              {v}
            </Chip>
          ))}
        </div>
      )}
      <FieldGroup>
        {targets.includes('amount') && type < 0 ? (
          <Field label={t('import.columns.signs')}>
            <Select options={(['file', 'each', 'in', 'out'] as const).map((v) => ({ value: v, label: t(`import.signs.${v}`) }))} value={options.positive ?? 'file'} onChange={(v) => set({ positive: v === 'file' ? null : (v as 'each' | 'in' | 'out') })} />
          </Field>
        ) : null}
        <Field label={t('import.columns.dates')}>
          <Select options={DATE_FORMATS.map((f) => ({ value: f, label: t(`import.date.${f}`) }))} value={options.dateFormat} onChange={(v) => set({ dateFormat: v as DateFormat })} />
        </Field>
        <Field label={t('import.columns.numbers')}>
          <Select options={['auto', 'es-DO', 'es-ES'].map((l) => ({ value: l, label: t(`import.locale.${l}`) }))} value={options.amountLocale} onChange={(v) => set({ amountLocale: v })} />
        </Field>
      </FieldGroup>
    </div>
  );
}
