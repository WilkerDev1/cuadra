// Una fecha: se escribe como se escribiría a mano, o se elige en el mes. En ancho el calendario cuelga del campo; en el
// móvil es una hoja. Lo de casi siempre (hoy, ayer, en quince días, fin de mes) está a un toque.
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, CalendarSearch, ChevronDown, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { addDays, shiftMonth, type IsoDate } from '../../core/dates';
import { useT } from '../../i18n';
import { dayDiff, formatDate, formatLongDay, formatMonthName, formatRelativeDay, formatShortDate, formatWeekday, formatWeekdayName } from '../../i18n/format';
import { htmlAttrs, isCompact } from '../lib';
import { dateShortcuts, dayProblem, maskDate, monthWeeks, moveDay, readDate, typedDate, wholeDate, type DateLimits } from './dateText';
import { FieldNote, OutsideField, useAnchor, useControlProps, useFieldControl } from './Form';
import { Sheet } from './Overlay';
import { Shelf } from './Shelf';

export interface DateRules {
  /** 1: lunes; 7: domingo. */
  weekStart: 1 | 7;
  /** Último día de lo ya cerrado, o `null`. */
  closedThrough: IsoDate | null;
}
const DateRulesContext = createContext<DateRules>({ weekStart: 1, closedThrough: null });
/** Lo que el espacio dice de las fechas, para todos los calendarios de dentro. */
export const DateRulesProvider = DateRulesContext.Provider;

export interface DateFieldProps {
  /** Fecha ISO `YYYY-MM-DD`, o vacía. */
  value: string;
  onChange: (iso: string) => void;
  /** Hoy en ISO (lo da el reloj del núcleo; la UI no inventa la fecha). */
  today: string;
  /** Un botón en el propio campo para saltar a hoy, o a ayer si ya es hoy. */
  quick?: boolean;
  /** `ok`: aquí lo normal es una fecha por venir (un próximo cobro): no se avisa, y los atajos van hacia delante. */
  future?: 'warn' | 'ok';
  /** Es la fecha de un movimiento: lo de un periodo cerrado sale con candado y no se elige. */
  posting?: boolean;
  /** Se puede dejar sin fecha, y el calendario lo ofrece. */
  clearable?: boolean;
  /** Vacía dice «Sin fecha» también con el foco puesto: al editar en el sitio, que nace enfocado. */
  keepNone?: boolean;
  id?: string;
  min?: string | undefined;
  max?: string | undefined;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  /** `chip`: en una fila de filtros, sin `Field` y con `aria-label`, que es lo que se lee mientras no hay fecha. */
  size?: 'field' | 'chip';
  /** Nombre accesible si no va dentro de un `Field`. */
  'aria-label'?: string;
  'aria-describedby'?: string;
}

/** Más lejos, «en 214 días» no dice nada. */
const NEAR_DAYS = 60;

export function DateField({
  value, onChange, today, quick = true, future: ahead = 'warn', posting = false, clearable = false, keepNone = false, id, min, max, invalid, disabled = false, autoFocus = false, size = 'field', 'aria-label': name, 'aria-describedby': describedBy,
}: DateFieldProps) {
  const t = useT();
  const field = useFieldControl();
  const { closedThrough, weekStart } = useContext(DateRulesContext);
  const own = useAnchor();
  const noteId = useId();
  const popId = useId();
  const [open, setOpen] = useState<'pop' | 'sheet' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [picks, setPicks] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const control = useControlProps(id, [describedBy, note === null ? undefined : noteId].filter(Boolean).join(' '), invalid === true || note !== null);
  const limits: DateLimits = { min, max, closed: posting ? closedThrough : null };
  const locked = disabled || field?.locked === true;
  const label = name ?? (typeof field?.label === 'string' ? field.label : t('ui.date.pick'));

  useEffect(() => {
    const el = pop.current;
    if (open !== 'pop' || el === null) return;
    if (!el.matches(':popover-open')) el.showPopover();
    // El botón del calendario no se lleva el foco al pulsarlo: sin él aquí dentro, Esc cerraría la hoja y no el mes.
    if (!root.current?.contains(document.activeElement)) el.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus({ preventScroll: true });
  }, [open]);
  // Lo que se dijo de una fecha deja de valer al poner otra.
  useEffect(() => setNote(null), [value]);

  const why = (iso: IsoDate): string | null => {
    const problem = dayProblem(iso, limits);
    if (problem === null) return null;
    const limit = problem === 'closed' ? (closedThrough ?? '') : problem === 'min' ? (min ?? '') : (max ?? '');
    return t(`ui.date.${problem}`, { date: formatShortDate(limit, today) });
  };
  /** Pone la fecha si vale; si no, la deja como estaba y dice por qué. */
  const take = (iso: IsoDate): boolean => {
    const problem = why(iso);
    setNote(problem);
    if (problem === null && iso !== value) onChange(iso);
    return problem === null;
  };
  const show = () => {
    if (!locked) setOpen(isCompact() ? 'sheet' : 'pop');
  };
  const close = (refocus: boolean) => {
    if (refocus && open === 'pop') (input.current ?? trigger.current)?.focus({ preventScroll: true });
    setOpen(null);
  };
  const pick = (iso: IsoDate) => {
    if (!take(iso)) return;
    setPicks((n) => n + 1);
    close(true);
  };

  const diff = value === '' ? null : dayDiff(value, today);
  const late = ahead === 'warn' && diff !== null && diff > 0;
  const echo = diff === null || Math.abs(diff) > NEAR_DAYS ? null : Math.abs(diff) < 2 ? formatRelativeDay(value, today) : t(diff > 0 ? 'ui.date.inDays' : 'ui.date.daysAgo', { n: Math.abs(diff) });
  const quickDay = value === today ? addDays(today, -1) : today;
  const chip = size === 'chip';
  /** Para escribirla donde el campo no está a mano: en la hoja y al abrir una ficha. */
  const typed = (
    <span className="ui-input ui-cal__typed">
      <DateText optional={clearable} value={value} picks={picks} today={today} name={t('ui.date.type')} control={{ 'data-control': '' }} onTake={take} onEmpty={() => (clearable ? onChange('') : undefined)} onUnread={(text) => setNote(t('ui.date.unread', { text }))} onDone={() => close(true)} />
    </span>
  );
  const calendar = (
    <Calendar
      value={value}
      today={today}
      limits={limits}
      weekStart={weekStart}
      ahead={ahead === 'ok'}
      from={ahead === 'ok' && min !== undefined && min > today ? min : today}
      onPick={pick}
      {...(clearable && value !== ''
        ? {
            onClear: () => {
              onChange('');
              setPicks((n) => n + 1);
              close(true);
            },
          }
        : {})}
    />
  );

  return (
    <span
      ref={root}
      className={chip ? 'ui-select ui-select--chip' : 'ui-date'}
      data-chosen={(chip && value !== '') || undefined}
      data-bare={field === null ? undefined : ''}
      style={field === null ? ({ anchorName: own } as CSSProperties) : undefined}
      onBlur={(e) => {
        if (open === 'pop' && !e.currentTarget.contains(e.relatedTarget)) setOpen(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || open !== 'pop') return;
        // Esc cierra el calendario, no la hoja que lo contiene.
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }}
    >
      {chip ? (
        <button ref={trigger} type="button" className="ui-select__control" aria-haspopup="dialog" aria-expanded={open !== null} aria-label={value === '' ? label : `${label}: ${formatDate(value)}`} disabled={disabled} {...control} onClick={() => (open === null ? show() : close(true))}>
          <CalendarDays aria-hidden="true" className="ui-opt__icon" />
          <span className="ui-select__value num">{value === '' ? label : formatShortDate(value, today)}</span>
          <ChevronDown aria-hidden="true" className="ui-select__chevron" />
        </button>
      ) : (
        <span className="ui-input" data-bare={field === null ? undefined : ''}>
          <DateText
            optional={clearable}
            keepNone={keepNone}
            ref={input}
            value={value}
            picks={picks}
            today={today}
            control={control}
            name={name}
            disabled={disabled}
            readOnly={field?.locked === true}
            autoFocus={autoFocus}
            compact
            onTake={take}
            onEmpty={() => onChange('')}
            onUnread={(text) => setNote(t('ui.date.unread', { text }))}
            onClick={() => (open === null ? show() : undefined)}
            onDown={() => {
              if (open === null) show();
              requestAnimationFrame(() => pop.current?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus());
            }}
          />
          {quick && !locked ? (
            <button type="button" className="ui-date__quick" onMouseDown={(e) => e.preventDefault()} onClick={() => take(quickDay) && setPicks((n) => n + 1)}>
              {t(value === today ? 'ui.date.yesterday' : 'ui.date.today')}
            </button>
          ) : null}
          <button
            type="button"
            className="ui-input__tool"
            aria-label={t('ui.date.open', { label })}
            aria-expanded={open !== null}
            aria-controls={open === 'pop' ? popId : undefined}
            disabled={locked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (open === null ? show() : close(true))}
          >
            <CalendarDays aria-hidden="true" />
          </button>
        </span>
      )}
      {echo === null || field?.slot == null ? null : createPortal(<span className="ui-date__echo" data-late={late || undefined}>{echo}</span>, field.slot)}
      {note === null || chip ? null : <FieldNote id={noteId}>{note}</FieldNote>}
      {late && note === null && !chip ? <FieldNote>{t('ui.date.future')}</FieldNote> : null}
      {open === 'pop' ? (
        <div ref={pop} id={popId} role="dialog" aria-label={label} className="ui-pop ui-cal__pop" style={{ positionAnchor: field?.anchor ?? own } as CSSProperties} {...htmlAttrs({ popover: 'manual' })}>
          <OutsideField>
            {chip ? typed : null}
            {chip && note !== null ? <FieldNote>{note}</FieldNote> : null}
            {calendar}
          </OutsideField>
        </div>
      ) : null}
      {open === 'sheet' ? (
        <OutsideField>
          <Sheet open onClose={() => setOpen(null)} variant="bottom" height="auto" title={field?.label ?? label}>
            {typed}
            {note === null ? null : <FieldNote>{note}</FieldNote>}
            {calendar}
          </Sheet>
        </OutsideField>
      ) : null}
    </span>
  );
}

// ── Los últimos días ────────────────────────────────────────────────────────────────────

export interface DayShelfProps extends Pick<DateFieldProps, 'value' | 'onChange' | 'today' | 'posting' | 'min' | 'max'> {
  /** De qué fecha se trata: nombra el grupo y la hoja del calendario. */
  label: string;
}

/** La última semana a un toque y, detrás de la última pieza, el calendario: anotar es casi siempre de hoy o de hace nada. */
export function DayShelf({ value, onChange, today, posting = false, min, max, label }: DayShelfProps) {
  const t = useT();
  const { closedThrough, weekStart } = useContext(DateRulesContext);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [picks, setPicks] = useState(0);
  const limits: DateLimits = { min, max, closed: posting ? closedThrough : null };
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, -i));
  const away = value !== '' && !days.includes(value);
  const take = (iso: IsoDate): boolean => {
    const problem = dayProblem(iso, limits);
    setNote(problem === null ? null : t(`ui.date.${problem}`, { date: formatShortDate((problem === 'closed' ? closedThrough : problem === 'min' ? min : max) ?? '', today) }));
    if (problem !== null) return false;
    setPicks((n) => n + 1);
    setOpen(false);
    onChange(iso);
    return true;
  };
  return (
    <>
      <Shelf
        label={label}
        value={value}
        onChange={onChange}
        items={days.map((iso, i) => {
          const closed = dayProblem(iso, limits) !== null;
          return {
            value: iso,
            label: i === 0 ? t('ui.date.today') : i === 1 ? t('ui.date.yesterday') : capital(formatWeekday(iso)),
            name: `${i < 2 ? `${t(i === 0 ? 'ui.date.today' : 'ui.date.yesterday')}, ` : ''}${formatLongDay(iso)}${closed ? `, ${t('ui.date.closedDay')}` : ''}`,
            mark: <span className="ui-shelf__num num">{Number(iso.slice(8))}</span>,
            off: closed,
          };
        })}
        more={{ label: away ? formatShortDate(value, today) : t('ui.date.another'), icon: CalendarSearch, chosen: away, expanded: open, onPress: () => setOpen(true) }}
      />
      {open ? (
        <OutsideField>
          <Sheet open onClose={() => setOpen(false)} variant="bottom" height="auto" title={label}>
            <span className="ui-input ui-cal__typed">
              <DateText value={value} picks={picks} today={today} name={t('ui.date.type')} control={{ 'data-control': '' }} onTake={(iso) => (iso === value ? true : take(iso))} onEmpty={() => undefined} onUnread={(text) => setNote(t('ui.date.unread', { text }))} onDone={() => setOpen(false)} />
            </span>
            {note === null ? null : <FieldNote>{note}</FieldNote>}
            <Calendar value={value} today={today} limits={limits} weekStart={weekStart} ahead={false} from={today} onPick={(iso) => void take(iso)} />
          </Sheet>
        </OutsideField>
      ) : null}
    </>
  );
}

interface DateTextProps {
  ref?: React.Ref<HTMLInputElement>;
  value: string;
  /** Cuántas veces se ha elegido fuera del texto, aunque saliera la misma fecha. */
  picks: number;
  today: string;
  control: object;
  name?: string | undefined;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  /** En el teléfono, tocarlo abre la hoja: que no salga además el teclado. */
  compact?: boolean;
  /** Se puede quedar sin fecha: vacía lo dice, en lugar de pedir un día. */
  optional?: boolean;
  keepNone?: boolean;
  /** `false`: no vale, y se queda la de antes. */
  onTake: (iso: IsoDate) => boolean;
  onEmpty: () => void;
  onUnread: (text: string) => void;
  onClick?: () => void;
  onDown?: () => void;
  onDone?: () => void;
}

/** El texto de la fecha: en reposo se lee, al entrar se escribe. */
function DateText({ ref, value, picks, today, control, name, disabled, readOnly, autoFocus, compact = false, optional = false, keepNone = false, onTake, onEmpty, onUnread, onClick, onDown, onDone }: DateTextProps) {
  const t = useT();
  /** Lo que se está escribiendo; `null`: en reposo. */
  const [typed, setTyped] = useState<string | null>(null);
  // La fecha también cambia sin salir del campo (el calendario, «Hoy»): lo que había escrito es de la de antes, y al
  // salir la devolvería.
  const [seen, setSeen] = useState(`${picks} ${value}`);
  if (seen !== `${picks} ${value}`) {
    setSeen(`${picks} ${value}`);
    if (typed !== null && wholeDate(typed) !== value) setTyped(typedDate(value));
  }
  const settle = (): boolean => {
    if (typed === null) return true;
    const clean = typed.trim();
    setTyped(null);
    if (clean === typedDate(value)) return true;
    if (clean === '') {
      if (value !== '') onEmpty();
      return true;
    }
    const iso = readDate(clean, today);
    if (iso !== null) return onTake(iso);
    onUnread(clean);
    return false;
  };
  return (
    <input
      ref={ref}
      type="text"
      className="ui-input__control num"
      inputMode={compact && isCompact() ? 'none' : 'numeric'}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="done"
      placeholder={t(optional && (typed === null || keepNone) ? 'ui.date.none' : typed === null ? 'ui.date.choose' : 'ui.date.placeholder')}
      aria-label={name}
      disabled={disabled}
      readOnly={readOnly}
      autoFocus={autoFocus}
      {...control}
      value={typed ?? (value === '' ? '' : formatShortDate(value, today))}
      onFocus={(e) => {
        const text = typedDate(value);
        setTyped(text);
        e.currentTarget.value = text;
        e.currentTarget.select();
      }}
      onBlur={() => void settle()}
      onClick={onClick}
      onChange={(e) => {
        const text = maskDate(e.currentTarget.value, typed ?? '');
        setTyped(text);
        const iso = wholeDate(text);
        if (iso !== null) onTake(iso);
      }}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'ArrowDown' && onDown !== undefined) {
          e.preventDefault();
          onDown();
        } else if (e.key === 'Enter') {
          // Con algo a medio escribir, Enter lo lee; el siguiente ya guarda el formulario.
          const pending = typed !== null && typed.trim() !== typedDate(value);
          if (pending) e.preventDefault();
          if (settle() && pending) setTyped(null);
          if (onDone !== undefined) {
            e.preventDefault();
            onDone();
          }
        }
      }}
    />
  );
}

// ── El mes ──────────────────────────────────────────────────────────────────────────────

interface CalendarProps {
  value: string;
  today: IsoDate;
  limits: DateLimits;
  weekStart: 1 | 7;
  ahead: boolean;
  /** Desde qué día se cuentan los atajos hacia delante. */
  from: IsoDate;
  onPick: (iso: IsoDate) => void;
  onClear?: () => void;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Calendar({ value, today, limits, weekStart, ahead, from, onPick, onClear }: CalendarProps) {
  const t = useT();
  const titleId = useId();
  const grid = useRef<HTMLDivElement>(null);
  /** El día en el que está el teclado; su mes es el que se ve. */
  const [cursor, setCursor] = useState<IsoDate>(value === '' ? from : value);
  const [months, setMonths] = useState(false);
  const follow = useRef(false);
  useEffect(() => {
    if (value !== '') setCursor(value);
  }, [value]);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [cursor]);

  const month = cursor.slice(0, 7);
  const year = Number(month.slice(0, 4));
  const title = months ? String(year) : `${capital(formatMonthName(Number(month.slice(5))))} ${year}`;
  const turn = (dir: 1 | -1) => setCursor(`${shiftMonth(month, months ? dir * 12 : dir)}-01`);
  const shortcuts = dateShortcuts(ahead, today, from, limits);
  const closedHere = limits.closed != null && `${month}-01` <= limits.closed;
  return (
    <div className="ui-cal" onMouseDown={(e) => e.preventDefault()}>
      {shortcuts.length === 0 && onClear === undefined ? null : (
        <div className="ui-cal__quick" role="group" aria-label={t('ui.date.shortcuts')}>
          {shortcuts.map((s) => (
            <button key={s.id} type="button" className="ui-cal__jump" aria-pressed={s.iso === value} onClick={() => onPick(s.iso)}>
              <span>{t(`ui.date.${s.id}`)}</span>
              <span className="ui-cal__jumpday num">{formatShortDate(s.iso, today)}</span>
            </button>
          ))}
          {onClear === undefined ? null : (
            <button type="button" className="ui-cal__jump" onClick={onClear}>
              {t('ui.date.clear')}
            </button>
          )}
        </div>
      )}
      <div className="ui-cal__bar">
        <button type="button" className="ui-cal__title" aria-expanded={months} onClick={() => setMonths((m) => !m)}>
          <span id={titleId} aria-live="polite">
            {title}
          </span>
          <ChevronDown aria-hidden="true" />
        </button>
        <button type="button" className="ui-iconbtn ui-iconbtn--ghost" aria-label={t(months ? 'ui.date.prevYear' : 'ui.date.prevMonth')} onClick={() => turn(-1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
        <button type="button" className="ui-iconbtn ui-iconbtn--ghost" aria-label={t(months ? 'ui.date.nextYear' : 'ui.date.nextMonth')} onClick={() => turn(1)}>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      {months ? (
        <div className="ui-cal__months" role="group" aria-labelledby={titleId}>
          {Array.from({ length: 12 }, (_, i) => {
            const id = `${year}-${String(i + 1).padStart(2, '0')}`;
            return (
              <button
                key={id}
                type="button"
                className="ui-cal__month"
                aria-pressed={value.startsWith(id)}
                aria-current={today.startsWith(id) ? 'date' : undefined}
                onClick={() => {
                  setCursor(`${id}-01`);
                  setMonths(false);
                }}
              >
                {capital(formatMonthName(i + 1))}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          ref={grid}
          role="grid"
          aria-labelledby={titleId}
          className="ui-cal__grid"
          onKeyDown={(e) => {
            const to = moveDay(cursor, e.key, e.shiftKey, weekStart);
            if (to === null || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            follow.current = true;
            setCursor(to);
          }}
        >
          <div role="row" className="ui-cal__week">
            {Array.from({ length: 7 }, (_, i) => {
              const day = formatWeekdayName(((weekStart - 1 + i) % 7) + 1);
              return (
                <span key={day} role="columnheader" aria-label={day} className="ui-cal__head">
                  {day.charAt(0).toUpperCase()}
                </span>
              );
            })}
          </div>
          {monthWeeks(month, weekStart).map((week, w) => (
            <div key={`${month}-${w}`} role="row" className="ui-cal__week">
              {week.map((iso, d) => {
                if (iso === null) return <span key={d} role="gridcell" />;
                const problem = dayProblem(iso, limits);
                return (
                  <button
                    key={iso}
                    type="button"
                    role="gridcell"
                    className="ui-cal__day num"
                    aria-label={`${formatLongDay(iso, { year: true })}${problem === 'closed' ? `, ${t('ui.date.closedDay')}` : ''}`}
                    aria-selected={iso === value}
                    aria-current={iso === today ? 'date' : undefined}
                    aria-disabled={problem !== null || undefined}
                    data-closed={problem === 'closed' || undefined}
                    tabIndex={iso === cursor ? 0 : -1}
                    onClick={() => onPick(iso)}
                  >
                    {Number(iso.slice(8))}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {closedHere && !months ? (
        <p className="ui-field__help ui-field__lock">
          <Lock aria-hidden="true" />
          <span>{t('ui.date.closedThrough', { date: formatShortDate(limits.closed ?? '', today) })}</span>
        </p>
      ) : null}
    </div>
  );
}
