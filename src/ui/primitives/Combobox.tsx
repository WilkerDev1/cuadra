// Buscar o crear al vuelo: la misma pieza para persona, categoría, cuenta y cualquier lista. Escribir filtra; Enter
// elige; si no existe, la última fila la crea. Nunca abre un diálogo.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import { useT } from '../../i18n';
import { cx, htmlAttrs, supports } from '../lib';
import { exactOption, rankOptions } from './comboRank';
import { useAnchor, useControlProps, useFieldControl } from './Form';
import { OptionBody, OptionMark, type SelectOption } from './options';

export interface ComboOption extends SelectOption {
  /** Cuántas veces se ha usado: lo más usado sale primero. */
  uses?: number;
  /** Otros nombres por los que se la busca; `hint` ocupa la segunda línea cuando es por él que sale. */
  aliases?: readonly { text: string; hint?: ReactNode }[];
}

export interface ComboboxProps {
  options: readonly ComboOption[];
  value: string | null;
  onChange: (value: string) => void;
  /** Con él se puede dejar vacío (× o borrar el texto). */
  onClear?: () => void;
  /** Ofrece «Crear «X»» si no hay ninguna igual. Mientras la promesa no termine, el texto se queda. */
  onCreate?: (label: string) => void | Promise<unknown>;
  /** Nombre accesible si no va dentro de un `Field`. */
  label?: string;
  placeholder?: string;
  /**
   * `popover`: la lista se abre bajo el campo. `inline`: la lista está siempre a la vista, para el hueco del teclado o
   * una hoja; el buscador va encima y no saca el teclado hasta que se toca.
   */
  layout?: 'popover' | 'inline';
  /** Con `inline`: cuántas de las más usadas salen como piezas grandes, al alcance del pulgar, antes que las demás. */
  featured?: number;
  /**
   * Texto libre que además sugiere (el concepto de una factura): lo escrito es el valor y vale tal cual. Elegir una
   * sugerencia llama a `onChange` con ella, y Enter sin haber elegido queda para quien escucha `onKeyDown`.
   */
  text?: string;
  onText?: (text: string) => void;
  maxLength?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  invalid?: boolean;
  className?: string;
  'aria-describedby'?: string;
}

export function Combobox({
  options, value, onChange, onClear, onCreate, label, placeholder, layout = 'popover', featured = 0, text: written = '', onText, maxLength, onKeyDown, disabled = false, autoFocus = false, id, invalid, className, 'aria-describedby': describedBy,
}: ComboboxProps) {
  const t = useT();
  const control = useControlProps(id, describedBy, invalid);
  const listId = useId();
  const field = useFieldControl();
  const own = useAnchor();
  const anchor = field?.anchor ?? own;
  const locked = disabled || field?.locked === true;
  const inline = layout === 'inline';
  const free = onText !== undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);
  /** Lo que se está escribiendo; `null`: el campo enseña lo elegido. */
  const [typed, setTyped] = useState<string | null>(null);
  /** Lo recién creado, mientras la lista llega con ello. */
  const [created, setCreated] = useState('');
  const creating = useRef(false);
  const [open, setOpen] = useState(false);
  const [moved, setMoved] = useState<number | null>(null);
  const resting = free ? written : inline ? '' : (selected?.short ?? selected?.label ?? (value === null || value === '' ? '' : created));
  const text = typed ?? resting;
  const { rows, canCreate, initial } = rankOptions(options, free ? written : (typed ?? ''), { create: onCreate !== undefined, value });
  const total = rows.length + (canCreate ? 1 : 0);
  // Sin nada que sugerir, o si lo único es lo ya escrito, no se abre nada.
  const shown = inline || (open && !(free && (total === 0 || (total === 1 && rows[0]?.label === written.trim()))));
  const active = moved === null ? (free ? -1 : initial) : Math.min(moved, total - 1);
  const optionId = (i: number) => `${listId}-${i}`;

  const show = () => {
    if (locked) return;
    setOpen(true);
    const el = listRef.current;
    if (!inline && el !== null && !el.matches(':popover-open')) el.showPopover();
  };
  const hide = () => {
    setOpen(false);
    setMoved(null);
    const el = listRef.current;
    if (!inline && el !== null && el.matches(':popover-open')) el.hidePopover();
  };
  const pick = (option: ComboOption) => {
    if (option.value !== value) onChange(option.value);
    setTyped(null);
    hide();
  };
  const create = () => {
    const name = (typed ?? '').trim();
    if (onCreate === undefined || name === '' || creating.current) return;
    creating.current = true;
    setCreated(name);
    hide();
    void Promise.resolve(onCreate(name))
      .catch(() => undefined)
      .finally(() => {
        creating.current = false;
        setTyped(null);
      });
  };
  const choose = (index: number) => {
    const option = rows[index];
    if (option !== undefined) pick(option);
    else if (canCreate && index === rows.length) create();
  };
  /** Salir sin elegir: vale lo que coincide justo; vacío, vacía; lo demás se descarta, que nada se crea sin querer. */
  const leave = () => {
    if (typed !== null && !creating.current) {
      const same = exactOption(options, typed);
      if (same !== undefined) pick(same);
      else if (typed.trim() === '' && !inline && value !== null) onClear?.();
      setTyped(null);
    }
    hide();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    pressed(e);
    if (!e.defaultPrevented) onKeyDown?.(e);
  };
  const pressed = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown) show();
      else if (total > 0) setMoved(active < 0 ? (e.key === 'ArrowDown' ? 0 : total - 1) : (active + (e.key === 'ArrowDown' ? 1 : -1) + total) % total);
    } else if (e.key === 'Enter' && shown && active >= 0 && (!inline || typed !== null || moved !== null)) {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Tab' && !e.shiftKey && typed !== null && typed.trim() !== '' && active >= 0) {
      // Escribir y pasar al campo siguiente es elegir: lo mismo que Enter, sin quedarse.
      choose(active);
    } else if (e.key === 'Escape' && (free ? shown : open || typed !== null)) {
      // Esc cierra la lista, no la hoja que la contiene.
      e.preventDefault();
      e.stopPropagation();
      setTyped(null);
      hide();
    }
  };

  const activeId = shown && active >= 0 ? optionId(active) : undefined;
  useEffect(() => {
    if (activeId !== undefined && (open || moved !== null)) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, open, moved]);

  const clearable = onClear !== undefined && selected !== undefined && !locked && !inline;
  const rowProps = (i: number) => ({
    id: optionId(i),
    role: 'option',
    'data-active': (i === active && (open || typed !== null || moved !== null)) || undefined,
    onClick: () => choose(i),
  });
  const row = (o: ComboOption, i: number, className: string) => (
    <div key={o.value} {...rowProps(i)} aria-selected={o.value === value} className={className}>
      <OptionBody option={o} />
    </div>
  );
  const big = inline && (typed ?? '').trim() === '' ? Math.min(featured, rows.length) : 0;
  const list = (
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={label ?? t('ui.select.list')}
      className={cx(!inline && 'ui-pop ui-options__pop', 'ui-options__list')}
      // El foco se queda en el campo al tocar una fila; con el dedo, la lista se desplaza sin elegir.
      onMouseDown={(e) => e.preventDefault()}
      {...(inline ? {} : { style: { positionAnchor: anchor } as CSSProperties, 'data-anchored': supports.anchor() || undefined, ...htmlAttrs({ popover: 'manual' }) })}
    >
      {!shown ? null : (
        <>
          {big === 0 ? null : (
            <div role="presentation" className="ui-options__tiles">
              {rows.slice(0, big).map((o, i) => row(o, i, 'ui-opt ui-opt--tile'))}
            </div>
          )}
          {rows.slice(big).map((o, i) => row(o, i + big, 'ui-opt'))}
          {canCreate ? (
            <div {...rowProps(rows.length)} aria-selected={false} className="ui-opt ui-opt--create">
              <Plus aria-hidden="true" className="ui-opt__icon" />
              <span className="ui-opt__text">{t('ui.select.createNamed', { name: (typed ?? '').trim() })}</span>
            </div>
          ) : null}
          {total === 0 ? (
            <p className="ui-options__empty">{onCreate !== undefined && options.length === 0 ? t('ui.select.first') : t('ui.select.empty')}</p>
          ) : null}
        </>
      )}
    </div>
  );

  return (
    <span className={cx('ui-combobox', inline && 'ui-combobox--inline', className)} style={field === null ? ({ anchorName: own } as CSSProperties) : undefined}>
      <span className="ui-input" data-bare={field === null || inline ? undefined : ''} data-search={inline || undefined}>
        {inline ? <Search aria-hidden="true" className="ui-opt__icon" /> : selected !== undefined && typed === null ? <OptionMark option={selected} /> : null}
        <input
          ref={inputRef}
          className="ui-input__control"
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-label={label}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          disabled={disabled}
          readOnly={field?.locked === true}
          autoFocus={autoFocus}
          // Con el dedo no: el teclado taparía la lista que se acaba de abrir.
          data-autofocus={autoFocus && window.matchMedia('(hover: hover)').matches ? '' : undefined}
          value={text}
          maxLength={maxLength}
          placeholder={free ? placeholder : placeholder ?? t(onCreate !== undefined ? 'ui.select.searchOrCreate' : inline ? 'ui.select.search' : 'ui.select.placeholder')}
          onChange={(e) => {
            if (free) onText(e.currentTarget.value);
            else setTyped(e.currentTarget.value);
            setMoved(null);
            show();
          }}
          onClick={() => {
            if (!shown && !free) inputRef.current?.select();
            show();
          }}
          onBlur={leave}
          onKeyDown={onKey}
          {...control}
          data-control={inline ? undefined : ''}
        />
        {clearable ? (
          <button
            type="button"
            className="ui-input__tool"
            aria-label={t('ui.remove', { name: selected.label })}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setTyped(null);
              onClear();
              inputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </button>
        ) : inline || free ? null : (
          <ChevronDown aria-hidden="true" className="ui-select__chevron" />
        )}
      </span>
      {list}
    </span>
  );
}
