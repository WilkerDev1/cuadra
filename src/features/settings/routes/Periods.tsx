// ajustes/periodos: por qué periodo se mira el dinero y cuándo empieza. Lo elegido se ve en el calendario, y ahí mismo se
// toca el día en que empieza el mes.
import { addDays, enumeratePeriodKeys, halfRange, LAST_MONTH_START, monthKey, monthRange, weekRange } from '../../../core';
import { useSpaceClock, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { useModules } from '../../../app/registry/hooks';
import { ControlRow, SettingGroup, SettingRow, SettingsPage, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { formatDayMonth, formatMonthName, formatWeekdayName } from '../../../i18n/format';
import { cx, Select } from '../../../ui';
import '../settings.css';

const DAYS = Array.from({ length: LAST_MONTH_START }, (_, i) => i + 1);

export function Component() {
  const t = useT();
  const { rules } = useSpaceProfile();
  // El año fiscal solo lo miran los libros.
  const books = useModules().some((m) => m.id === 'books' && m.on);
  const [, save] = useSpaceSetting(useWorkspaceId(), 'period.monthStart');
  const start = rules.monthStart;
  const setStart = (day: number) => {
    if (day !== start) void save(day, { key: 'settings.periods.saved', params: { day } });
  };
  return (
    <SettingsPage section="periods">
      <MonthMap onStart={setStart} />
      <SettingGroup {...(start === 1 ? {} : { note: t('settings.periods.calendar') })}>
        <SettingRow id="periods.unit" />
        <ControlRow title={t('settings.periods.start')} anchor="periods.start" className="set-cal__start">
          <Select columns={7} aria-label={t('settings.periods.start')} value={String(start)} onChange={(v) => setStart(Number(v))} options={DAYS.map((d) => ({ value: String(d), label: String(d) }))} />
        </ControlRow>
        <SettingRow id="periods.week" />
        {books ? <FiscalRow /> : null}
      </SettingGroup>
    </SettingsPage>
  );
}

function FiscalRow() {
  const t = useT();
  const [month, save] = useSpaceSetting(useWorkspaceId(), 'books.fiscalYearStart');
  return (
    <ControlRow title={t('settings.periods.fiscal')} anchor="periods.fiscal">
      <Select
        aria-label={t('settings.periods.fiscal')}
        value={String(month ?? 1)}
        onChange={(v) => void save(Number(v), { key: 'settings.periods.fiscalSaved', params: { month: formatMonthName(Number(v)) } })}
        options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: formatMonthName(i + 1) }))}
      />
    </ControlRow>
  );
}

/**
 * El mes en curso del espacio, día por día, y dentro lo que Inicio suma: el mes, la quincena o la semana de hoy. Tocar un
 * día empieza ahí el mes; con teclado y lector eso se hace en su fila, que dice lo mismo.
 */
function MonthMap({ onStart }: { onStart: (day: number) => void }) {
  const t = useT();
  const { today, rules } = useSpaceClock();
  const { periodUnit } = useSpaceProfile();
  const day = today();
  const month = monthRange(monthKey(day, rules), rules);
  const now = periodUnit === 'week' ? weekRange(day, rules) : periodUnit === 'half_month' ? halfRange(day, rules) : month;
  const cells = enumeratePeriodKeys(weekRange(month.from, rules).from, weekRange(month.to, rules).to, 'day');
  return (
    <div className="set-cal">
      <p className="set-cal__now" aria-live="polite">
        <span className="set-cal__what">{t(`settings.periods.now.${periodUnit}`)}</span>
        <span className="set-cal__range num">{t('settings.periods.range', { from: formatDayMonth(now.from), to: formatDayMonth(now.to) })}</span>
      </p>
      <div className="set-cal__grid" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="set-cal__head">
            {formatWeekdayName(((rules.weekStart - 1 + i) % 7) + 1).slice(0, 2)}
          </span>
        ))}
        {cells.map((iso) => {
          const n = Number(iso.slice(8));
          return (
            <button
              key={iso}
              type="button"
              tabIndex={-1}
              disabled={n > LAST_MONTH_START}
              className={cx(
                'set-cal__day num',
                iso >= month.from && iso <= month.to && 'is-in',
                iso >= now.from && iso <= now.to && 'is-now',
                (iso === now.from || iso === month.from) && 'is-first',
                (iso === now.to || iso === month.to || iso === addDays(now.from, -1)) && 'is-last',
                iso === day && 'is-today',
              )}
              onClick={() => onStart(n)}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}
