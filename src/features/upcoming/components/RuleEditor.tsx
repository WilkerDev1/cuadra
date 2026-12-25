// Cada cuánto, contestado como se dice: semana, quincena, mes, año u otra cosa. Debajo, la regla leída y la próxima fecha.
import type { IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { ButtonGroup, DateField, Field, FieldGroup, Input, Select, ToggleGrid } from '../../../ui';
import { LAST_DAY, type Cadence, type RuleDraft, type RuleError, type Unit } from '../logic/rule';

const CADENCES: readonly Cadence[] = ['week', 'half', 'month', 'year', 'other'];
const UNITS: readonly Unit[] = ['day', 'week', 'month', 'year'];
const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;
// El 1 de enero de 2024 fue lunes.
const weekday = (iso: number, style: 'short' | 'long') => new Intl.DateTimeFormat(getLocale(), { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, iso)));

export interface RuleEditorProps {
  value: RuleDraft;
  onChange: (next: RuleDraft) => void;
  today: IsoDate;
  errors: ReadonlySet<string>;
  /** «Cada 15 y último día. La próxima, el martes 30 dic.» */
  says: string | null;
}

export function RuleEditor({ value, onChange, today, errors, says }: RuleEditorProps) {
  const t = useT();
  const set = (patch: Partial<RuleDraft>) => onChange({ ...value, ...patch });
  // El mes, en rejilla como un calendario; «Último día» llena lo que queda de la última fila.
  const days = Array.from({ length: LAST_DAY }, (_, i) =>
    i + 1 === LAST_DAY ? { value: String(LAST_DAY), label: t('upcoming.form.lastDay'), span: 5 } : { value: String(i + 1), label: t('upcoming.form.day', { n: i + 1 }), short: String(i + 1) },
  );
  const error = (key: RuleError) => (errors.has(key) ? { error: t(`upcoming.form.bad.${key}`) } : {});
  return (
    <div className="up-rule">
      <FieldGroup>
        <Field label={t('upcoming.form.every')}>
          <ButtonGroup fullWidth label={t('upcoming.form.every')} value={value.cadence} onChange={(cadence) => set({ cadence })} options={CADENCES.map((c) => ({ value: c, label: t(`upcoming.form.every.${c}`) }))} />
        </Field>
        {value.cadence === 'week' ? (
          <Field label={t('upcoming.form.weekdays')} {...error('weekdays')}>
            <ToggleGrid label={t('upcoming.form.weekdays')} columns={7} value={value.weekdays} onChange={(weekdays) => set({ weekdays })} options={WEEK.map((d) => ({ value: d, label: weekday(d, 'short'), name: weekday(d, 'long') }))} />
          </Field>
        ) : null}
        {value.cadence === 'half' ? (
          <>
            <Field label={t('upcoming.form.first')} half {...error('pair')}>
              <Select columns={7} value={String(value.pair[0])} onChange={(v) => set({ pair: [Number(v), value.pair[1]] })} options={days} />
            </Field>
            <Field label={t('upcoming.form.second')} half>
              <Select columns={7} value={String(value.pair[1])} onChange={(v) => set({ pair: [value.pair[0], Number(v)] })} options={days} />
            </Field>
          </>
        ) : null}
        {value.cadence === 'month' ? (
          <Field label={t('upcoming.form.which')}>
            <Select columns={7} value={String(value.day)} onChange={(v) => set({ day: Number(v) })} options={days} />
          </Field>
        ) : null}
        {value.cadence === 'other' ? (
          <>
            <Field label={t('upcoming.form.n')} half {...error('every')}>
              <Input inputMode="numeric" value={value.every} onChange={(e) => set({ every: e.currentTarget.value })} autoComplete="off" />
            </Field>
            <Field label={t('upcoming.form.unit')} half>
              <Select value={value.unit} onChange={(v) => set({ unit: v as Unit })} options={UNITS.map((u) => ({ value: u, label: t(`upcoming.form.unit.${u}`) }))} />
            </Field>
          </>
        ) : null}
        {value.cadence === 'year' || value.cadence === 'other' ? (
          <Field label={t('upcoming.form.on')} {...error('on')}>
            <DateField quick={false} future="ok" value={value.on} today={today} onChange={(on) => set({ on })} />
          </Field>
        ) : null}
      </FieldGroup>
      <output className="up-says t-body-sm">{says}</output>
    </div>
  );
}
