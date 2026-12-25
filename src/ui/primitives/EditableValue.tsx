// Editar en el sitio: tocar el valor lo convierte en campo, en la misma letra y el mismo lugar. Enter o salir guarda,
// Esc deshace. En fichas y en celdas de tabla.
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, CircleAlert, Pencil } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';
import { DateField } from './DateField';

export interface EditableValueProps {
  /** Qué es: «Concepto». Nombre accesible del botón y del campo. */
  label: string;
  /** Lo que se edita, en texto. */
  value: string;
  /** Cómo se lee cuando no se edita (`AmountText`, una fecha larga). Por defecto, `value`. */
  display?: ReactNode;
  /** Qué se ve vacío: «Añadir nota». */
  placeholder?: string;
  /** Si rechaza, el campo se queda abierto con el motivo (`errorText`). */
  onSave: (value: string) => void | Promise<unknown>;
  /** Motivo por el que no vale, ya traducido; `null` si vale. */
  validate?: (value: string) => string | null;
  /** El fallo al guardar, dicho para una persona. */
  errorText?: (error: unknown) => string;
  type?: 'text' | 'date' | 'decimal' | 'multiline';
  /** Con `type="date"`: hoy, para los atajos y para leer «ayer». */
  today?: string;
  /**
   * Otro editor en lugar del campo de texto: un `Combobox`, un `DateField`. Llama a `save` al elegir y a `cancel` para
   * dejarlo como estaba.
   */
  editor?: (api: { save: (value: string) => void; cancel: () => void }) => ReactNode;
  align?: 'start' | 'end';
  className?: string;
  /** Al tocarlo se elige de una lista: lleva flecha, siempre a la vista. */
  picks?: boolean;
  /** Se acaba de pedir desde otro sitio («Añadir teléfono»): nace abierto y con el foco. */
  startOpen?: boolean;
  /** Con `startOpen`: lo que trae escrito, si no es lo guardado. Se guarda con Enter o al salir, como si se hubiera tecleado. */
  startText?: string;
}

type Phase = { type: 'rest' } | { type: 'edit'; text: string; error: string | null } | { type: 'saving'; text: string };

/** La siguiente celda o dato editable del mismo grupo (`data-editables`), para pasar con Tab como en una hoja de cálculo. */
function neighbour(from: HTMLElement | null, back: boolean): HTMLElement | null {
  const group = from?.closest('[data-editables]');
  if (from == null || group == null) return null;
  const all = [...group.querySelectorAll<HTMLElement>('[data-editable]')];
  const at = all.findIndex((el) => el === from || from.contains(el) || el.contains(from));
  return at < 0 ? null : (all[at + (back ? -1 : 1)] ?? null);
}

export function EditableValue({ label, value, display, placeholder, onSave, validate, errorText, type = 'text', today, editor: given, align = 'start', className, picks = false, startOpen = false, startText }: EditableValueProps) {
  const t = useT();
  const errorId = useId();
  // Una fecha se edita con la misma pieza que en un formulario: escribir o elegir el día ya la guarda.
  const editor: EditableValueProps['editor'] =
    given ?? (type === 'date' ? ({ save }) => <DateField aria-label={label} value={value} today={today ?? value} quick={false} future="ok" clearable={placeholder !== undefined} keepNone onChange={save} /> : undefined);
  const root = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [phase, setPhase] = useState<Phase>(startOpen ? { type: 'edit', text: startText ?? value, error: null } : { type: 'rest' });
  /** Al volver a leer, el foco va al botón, salvo que la persona ya se haya ido a otro sitio. */
  const refocus = useRef(false);
  const settling = useRef(false);
  /** Ya se cerró: el `blur` que llega al quitar el campo no guarda nada. */
  const closed = useRef(!startOpen);

  useLayoutEffect(() => {
    if (phase.type === 'edit') {
      const el = input.current;
      if (el !== null && document.activeElement !== el) {
        el.focus();
        if (type === 'text' || type === 'decimal') el.select();
      } else if (el === null && !root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    } else if (refocus.current) {
      refocus.current = false;
      root.current?.querySelector<HTMLElement>('[data-editable]')?.focus();
    }
  }, [phase.type, type]);

  const open = () => {
    closed.current = false;
    setPhase({ type: 'edit', text: value, error: null });
  };
  const rest = (focus: boolean) => {
    closed.current = true;
    refocus.current = focus;
    setPhase({ type: 'rest' });
  };
  const commit = async (text: string, focus: boolean): Promise<boolean> => {
    if (settling.current || closed.current) return false;
    const next = type === 'multiline' ? text.trimEnd() : text.trim();
    if (next === value) {
      rest(focus);
      return true;
    }
    const problem = validate?.(next) ?? null;
    if (problem !== null) {
      setPhase({ type: 'edit', text, error: problem });
      return false;
    }
    settling.current = true;
    refocus.current = focus;
    setPhase({ type: 'saving', text: next });
    try {
      await onSave(next);
      closed.current = true;
      setPhase({ type: 'rest' });
      return true;
    } catch (error) {
      setPhase({ type: 'edit', text, error: errorText?.(error) ?? t('ui.edit.failed') });
      return false;
    } finally {
      settling.current = false;
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      // Deshace el valor, no cierra la ficha que lo contiene.
      e.preventDefault();
      e.stopPropagation();
      rest(true);
    } else if (e.key === 'Enter' && (type !== 'multiline' || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void commit(e.currentTarget.value, true);
    } else if (e.key === 'Tab') {
      const next = neighbour(root.current, e.shiftKey);
      if (next === null) return;
      e.preventDefault();
      void commit(e.currentTarget.value, false).then((ok) => {
        if (ok) next.click();
      });
    }
  };

  if (phase.type === 'edit' && editor !== undefined) {
    return (
      <span
        ref={root}
        className={cx('ui-edit', 'ui-edit--open', className)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return;
          e.preventDefault();
          e.stopPropagation();
          rest(true);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && !settling.current && !closed.current) rest(false);
        }}
      >
        {editor({ save: (next) => void commit(next, true), cancel: () => rest(true) })}
        {phase.error === null ? null : <EditError id={errorId}>{phase.error}</EditError>}
      </span>
    );
  }

  if (phase.type === 'edit') {
    const common = {
      ref: input,
      className: cx('ui-edit__input', type === 'decimal' && 'num'),
      'aria-label': label,
      'aria-invalid': phase.error === null ? undefined : true,
      'aria-describedby': phase.error === null ? undefined : errorId,
      value: phase.text,
      placeholder,
      autoComplete: 'off',
      onKeyDown: onKey,
      onChange: (e: { currentTarget: { value: string } }) => setPhase({ type: 'edit', text: e.currentTarget.value, error: null }),
      onBlur: (e: { currentTarget: { value: string } }) => void commit(e.currentTarget.value, false),
    } as const;
    return (
      <span ref={root} className={cx('ui-edit', 'ui-edit--open', align === 'end' && 'ui-edit--end', className)}>
        {type === 'multiline' ? (
          <textarea {...common} rows={3} />
        ) : (
          <input {...common} type="text" enterKeyHint="done" {...(type === 'decimal' ? { inputMode: 'decimal' as const } : {})} />
        )}
        {phase.error === null ? null : <EditError id={errorId}>{phase.error}</EditError>}
      </span>
    );
  }

  const saving = phase.type === 'saving';
  // Mientras se guarda se ve lo nuevo: nadie espera para saber qué escribió.
  const text = saving ? phase.text : value;
  const empty = text === '';
  return (
    <span ref={root} className={cx('ui-edit', align === 'end' && 'ui-edit--end', className)}>
      <button type="button" className="ui-edit__value" data-editable="" data-empty={empty || undefined} aria-label={t(empty ? 'ui.edit.add' : 'ui.edit.change', { label, value: text })} aria-busy={saving || undefined} onClick={saving ? undefined : open}>
        <span className="ui-edit__text">{empty ? (placeholder ?? label) : saving && type !== 'date' ? text : (display ?? text)}</span>
        {picks ? <ChevronDown aria-hidden="true" className="ui-edit__picks" /> : <Pencil aria-hidden="true" className="ui-edit__pencil" />}
      </button>
    </span>
  );
}

function EditError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} role="alert" className="ui-edit__error">
      <CircleAlert aria-hidden="true" />
      {children}
    </span>
  );
}
