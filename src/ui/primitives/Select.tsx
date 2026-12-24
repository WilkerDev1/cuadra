// Elegir una de varias. La lista cuelga del campo; en el móvil, si es larga, es una hoja. A partir de ocho se puede buscar.
// Con dos o tres opciones cortas no hace falta: `ButtonGroup` las enseña todas. Lo que se cuenta (un día del mes) va en
// rejilla (`columns`), como un calendario, y sin buscador.
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { useT } from '../../i18n';
import { closeTopLayer, cx, htmlAttrs, isCompact } from '../lib';
import { rankOptions } from './comboRank';
import { Input, OutsideField, useAnchor, useControlProps, useFieldControl } from './Form';
import { OptionBody, OptionMark, type SelectOption } from './options';
import { Sheet } from './Overlay';
import { normalizeForSearch } from './text';

/** Desde cuántas opciones hay buscador, y desde cuántas el móvil usa una hoja. */
const SEARCH_FROM = 8;
const SHEET_FROM = 7;

export interface SelectProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'value' | 'type'> {
  options: readonly SelectOption[];
  value: string;
  onChange: (value: string) => void;
  /** Muestra «Crear…» al final; se llama al elegirlo (el valor no cambia). */
  onCreate?: () => void;
  /** Texto de la opción vacía; si falta no hay opción vacía. */
  placeholder?: string;
  invalid?: boolean;
  /** `chip`: en una fila de filtros, sin `Field` y con `aria-label`. Vacío enseña `placeholder`; elegido, se entinta. */
  size?: 'field' | 'chip';
  /** Rejilla de tantas columnas (un día del mes): cada opción es una casilla con su `short`. */
  columns?: number;
  /** La lista la pone quien lo usa (un panel aparte, que sabe más: saldos, crear): el campo solo la abre y la cierra. */
  panel?: { open: boolean; toggle: () => void };
}

export function Select({ options, value, onChange, onCreate, placeholder, invalid, size = 'field', columns, panel, disabled = false, className, id, 'aria-describedby': describedBy, 'aria-label': name, ...rest }: SelectProps) {
  const t = useT();
  const field = useFieldControl();
  const control = useControlProps(id, describedBy, invalid);
  const own = useAnchor();
  const anchor = field?.anchor ?? own;
  const listId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<'pop' | 'sheet' | null>(null);
  const [query, setQuery] = useState('');
  const [moved, setMoved] = useState<number | null>(null);
  const typeahead = useRef({ text: '', at: 0 });
  const locked = disabled || field?.locked === true;

  const usable: SelectOption[] = [...(placeholder === undefined ? [] : [{ value: '', label: placeholder }]), ...options.filter((o) => o.inactive !== true)];
  const searchable = columns === undefined && usable.length >= SEARCH_FROM;
  const { rows, initial } = rankOptions(usable, query, { create: false, value });
  const total = rows.length + (onCreate === undefined ? 0 : 1);
  const active = moved === null ? initial : Math.min(moved, total - 1);
  const selected = options.find((o) => o.value === value);
  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = open !== null && active >= 0 ? optionId(active) : undefined;

  useEffect(() => {
    if (activeId !== undefined) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);
  useEffect(() => {
    if (open !== 'pop') return;
    const el = pop.current;
    if (el !== null && !el.matches(':popover-open')) el.showPopover();
    el?.querySelector<HTMLElement>('[data-control]')?.focus({ preventScroll: true });
  }, [open]);

  const show = () => {
    if (locked) return;
    setQuery('');
    setMoved(null);
    setOpen(isCompact() && usable.length >= SHEET_FROM ? 'sheet' : 'pop');
  };
  const hide = (refocus: boolean) => {
    if (open === 'pop') {
      if (refocus) button.current?.focus({ preventScroll: true });
      if (pop.current !== null) void closeTopLayer(pop.current).then(() => setOpen((o) => (o === 'pop' ? null : o)));
    } else setOpen(null);
  };
  const choose = (index: number) => {
    const option = rows[index];
    if (option === undefined && (onCreate === undefined || index !== rows.length)) return;
    hide(true);
    if (option === undefined) onCreate?.();
    else if (option.value !== value) onChange(option.value);
  };
  /** Sin buscador, las letras saltan a la opción que empieza así, como en cualquier lista del sistema. */
  const jump = (letter: string) => {
    const now = performance.now();
    const text = now - typeahead.current.at < 700 ? typeahead.current.text + letter : letter;
    typeahead.current = { text, at: now };
    const at = rows.findIndex((o) => normalizeForSearch(o.short ?? o.label).startsWith(normalizeForSearch(text)));
    if (at >= 0) setMoved(at);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey) return;
    const letter = !searchable && e.key.length === 1 && e.key !== ' ' && !e.altKey;
    if (open === null) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && !letter) return;
      e.preventDefault();
      show();
      if (letter) jump(e.key);
      return;
    }
    // En rejilla las flechas se mueven como en un calendario y no dan la vuelta.
    const moves =
      columns === undefined
        ? { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: Math.min(active + 8, total - 1), PageUp: Math.max(active - 8, 0) }
        : { ArrowRight: Math.min(active + 1, total - 1), ArrowLeft: Math.max(active - 1, 0), ArrowDown: Math.min(active + columns, total - 1), ArrowUp: active >= columns ? active - columns : active };
    const to = ({ ...moves, ...(searchable ? {} : { Home: 0, End: total - 1 }) } as Partial<Record<string, number>>)[e.key];
    if (to !== undefined) {
      e.preventDefault();
      if (total > 0) setMoved((to + total) % total);
    } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Tab' && open === 'pop') choose(active);
    else if (e.key === 'Escape' && open === 'pop') {
      e.preventDefault();
      e.stopPropagation();
      hide(true);
    } else if (letter) {
      e.preventDefault();
      jump(e.key);
    }
  };

  const listbox = (
    <div className="ui-options" data-tall={open === 'sheet' || undefined} onKeyDown={onKey}>
      {searchable ? (
        <OutsideField>
          <Input
            type="search"
            className="ui-options__search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-label={t('ui.select.search')}
            placeholder={t('ui.select.search')}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setMoved(null);
            }}
          />
        </OutsideField>
      ) : null}
      {/* El foco se queda donde estaba al tocar una fila. */}
      <div
        id={listId}
        role="listbox"
        tabIndex={open === 'sheet' ? 0 : -1}
        aria-label={name ?? t('ui.select.list')}
        aria-activedescendant={activeId}
        className="ui-options__list"
        data-grid={columns === undefined ? undefined : ''}
        style={columns === undefined ? undefined : ({ '--cols': columns } as CSSProperties)}
        onMouseDown={(e) => e.preventDefault()}
      >
        {rows.map((o, i) => (
          <div
            key={o.value}
            id={optionId(i)}
            role="option"
            aria-selected={o.value === value}
            aria-label={columns === undefined ? undefined : o.label}
            data-active={i === active || undefined}
            data-empty={o.value === '' || undefined}
            className={cx('ui-opt', columns !== undefined && 'ui-opt--cell')}
            style={o.span === undefined || columns === undefined ? undefined : { gridColumn: `span ${o.span}` }}
            onClick={() => choose(i)}
          >
            {columns === undefined ? <OptionBody option={o} /> : (o.short ?? o.label)}
          </div>
        ))}
        {onCreate === undefined ? null : (
          <div id={optionId(rows.length)} role="option" aria-selected={false} data-active={active === rows.length || undefined} className="ui-opt ui-opt--create" onClick={() => choose(rows.length)}>
            <Plus aria-hidden="true" className="ui-opt__icon" />
            <span className="ui-opt__text">{t('ui.select.create')}</span>
          </div>
        )}
        {rows.length === 0 ? <p className="ui-options__empty">{t('ui.select.empty')}</p> : null}
      </div>
    </div>
  );

  return (
    <span
      ref={root}
      className={cx('ui-select', size === 'chip' && 'ui-select--chip', className)}
      data-bare={field === null || size === 'chip' ? undefined : ''}
      data-chosen={(size === 'chip' && value !== '' && placeholder !== undefined) || undefined}
      style={field === null ? ({ anchorName: own } as CSSProperties) : undefined}
      onBlur={(e) => {
        if (open === 'pop' && !e.currentTarget.contains(e.relatedTarget)) hide(false);
      }}
    >
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={panel === undefined ? open !== null : panel.open}
        aria-controls={open === null ? undefined : listId}
        aria-activedescendant={open === 'pop' && !searchable ? activeId : undefined}
        aria-label={name}
        aria-disabled={field?.locked === true || undefined}
        disabled={disabled}
        className="ui-select__control"
        {...control}
        {...rest}
        onClick={() => {
          if (panel !== undefined) {
            if (!locked) panel.toggle();
          } else if (open === null) show();
          else hide(true);
        }}
        onKeyDown={panel === undefined ? onKey : rest.onKeyDown}
      >
        {selected === undefined ? null : <OptionMark option={selected} />}
        <span className="ui-select__value" data-empty={selected === undefined || undefined}>
          {selected === undefined ? (placeholder ?? t('ui.select.placeholder')) : selected.inactive === true ? t('ui.select.inactive', { label: selected.label }) : selected.label}
        </span>
        <ChevronDown aria-hidden="true" className="ui-select__chevron" />
      </button>
      {open === 'pop' ? (
        <div ref={pop} className="ui-pop ui-options__pop" style={{ positionAnchor: anchor } as CSSProperties} {...htmlAttrs({ popover: 'manual' })}>
          {listbox}
        </div>
      ) : null}
      {open === 'sheet' ? (
        <OutsideField>
          <Sheet open onClose={() => setOpen(null)} variant="bottom" height="auto" title={field?.label ?? name ?? t('ui.select.placeholder')}>
            {listbox}
          </Sheet>
        </OutsideField>
      ) : null}
    </span>
  );
}
