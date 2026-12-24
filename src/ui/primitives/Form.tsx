// El renglón: un campo es un trozo de papel con su rótulo dentro y una línea donde se escribe. Donde hay renglón, se
// escribe; donde hay flecha, se elige; donde hay candado, no se toca y dice por qué. Varios juntos son un bloque.
import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { CircleAlert, Eye, EyeOff, Lock, Search, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { withThousands } from '../domain/amountText';
import { cx } from '../lib';
import { formatProblem, tidy, whileTyping, type DataFormat } from './formats';

// ── Field ───────────────────────────────────────────────────────────────────────────────

interface FieldCtx {
  id: string;
  label: ReactNode;
  describedBy: string | undefined;
  invalid: boolean;
  locked: boolean;
  /** Ancla del segmento entero: la lista o el calendario cuelgan de él y no del texto. */
  anchor: string;
  /** Hueco a la derecha del rótulo, para lo que el control sabe de su valor: «en 15 días». */
  slot: HTMLElement | null;
}
const FieldContext = createContext<FieldCtx | null>(null);

/** Ids que un control dentro de `Field` debe usar (los toma solo: Input, Textarea, Select…). */
export function useFieldControl(): FieldCtx | null {
  return useContext(FieldContext);
}
/** Lo que se abre desde un campo (una hoja, un calendario) no está en el campo: sus controles tienen nombre propio. */
export function OutsideField({ children }: { children: ReactNode }) {
  return <FieldContext.Provider value={null}>{children}</FieldContext.Provider>;
}

export const useAnchor = (): string => `--f${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

export interface FieldProps {
  /** Rótulo siempre visible, dentro del campo (nunca solo placeholder). */
  label: ReactNode;
  /** Ayuda, bajo el valor. */
  help?: ReactNode;
  /** Error con icono; se enlaza con aria-describedby. */
  error?: ReactNode;
  /** A la derecha del rótulo («opcional», un InfoTip…). */
  aside?: ReactNode;
  /** id del control; si falta se genera. */
  id?: string;
  /** Solo si se reconoce antes que el rótulo, y en todos los campos del bloque o en ninguno. */
  icon?: LucideIcon;
  /** El protagonista del formulario: el valor en cifra grande. Uno como mucho. */
  lead?: boolean;
  /** Media fila dentro de un `FieldGroup`. `wide`: solo si hay sitio de sobra. Siempre de dos en dos. */
  half?: boolean | 'wide';
  /** No se puede cambiar, y por qué: «Mes cerrado hasta el 30 nov». */
  lock?: ReactNode;
  /** Nombre del trozo (`data-part`), para poder llevar a él el foco sin envolverlo. */
  part?: string | undefined;
  children: ReactNode;
  className?: string;
}

const given = (node: ReactNode): boolean => node !== undefined && node !== null && node !== false && node !== '';

/** Un campo: rótulo, control, ayuda y error en el mismo papel. Tocar cualquier parte es tocar el control. */
export function Field({ label, help, error, aside, id, icon: Icon, lead = false, half = false, lock, part, children, className }: FieldProps) {
  const auto = useId();
  const anchor = useAnchor();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const controlId = id ?? auto;
  const helpId = given(help) ? `${controlId}-help` : undefined;
  const errorId = given(error) ? `${controlId}-err` : undefined;
  const lockId = given(lock) ? `${controlId}-lock` : undefined;
  const describedBy = [errorId, lockId, helpId].filter(Boolean).join(' ') || undefined;
  const ctx = useMemo(
    () => ({ id: controlId, label, describedBy, invalid: errorId !== undefined, locked: lockId !== undefined, anchor, slot }),
    [controlId, label, describedBy, errorId, lockId, anchor, slot],
  );
  return (
    <div
      className={cx('ui-field', lead && 'ui-field--lead', errorId !== undefined && 'ui-field--invalid', lockId !== undefined && 'ui-field--locked', className)}
      data-half={half === false ? undefined : half === true ? 'always' : half}
      data-part={part}
      style={{ anchorName: anchor } as CSSProperties}
    >
      {Icon === undefined ? null : <Icon aria-hidden="true" className="ui-field__icon" />}
      <div className="ui-field__head">
        <label className="ui-field__label" htmlFor={controlId}>
          {label}
        </label>
        <span className="ui-field__aside" ref={setSlot}>
          {aside}
        </span>
      </div>
      <FieldContext.Provider value={ctx}>{children}</FieldContext.Provider>
      {errorId === undefined ? null : <FieldNote id={errorId}>{error}</FieldNote>}
      {lockId === undefined ? null : (
        <p id={lockId} className="ui-field__help ui-field__lock">
          <Lock aria-hidden="true" />
          <span>{lock}</span>
        </p>
      )}
      {helpId === undefined ? null : (
        <p id={helpId} className="ui-field__help">
          {help}
        </p>
      )}
    </div>
  );
}

/** Lo que hay que mirar en un campo, con su icono. */
export function FieldNote({ id, children }: { id?: string | undefined; children: ReactNode }) {
  return (
    <p id={id} className="ui-field__error" {...(id === undefined ? { role: 'status' } : {})}>
      <CircleAlert aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export interface FieldGroupProps {
  /** De qué va el bloque, si el formulario tiene más de uno. */
  title?: ReactNode;
  aside?: ReactNode;
  /** Los campos van en fila mientras quepan: lo que vale para todo un lote o una tabla. */
  row?: boolean;
  children: ReactNode;
  className?: string;
}

/** Campos de lo mismo, en un solo bloque: juntos por dentro, redondos por fuera. Caben también interruptores y casillas. */
export function FieldGroup({ title, aside, row = false, children, className }: FieldGroupProps) {
  const id = useId();
  const titled = given(title);
  return (
    <div className={cx('ui-fields', row && 'ui-fields--row', className)} {...(titled ? { role: 'group', 'aria-labelledby': id } : {})}>
      {titled ? (
        <div className="ui-fields__head">
          <p id={id} className="ui-fields__title">
            {title}
          </p>
          {given(aside) ? <span className="ui-field__aside">{aside}</span> : null}
        </div>
      ) : null}
      <div className="ui-fields__box">{children}</div>
    </div>
  );
}

/** Una acción sobre el campo, junto a su rótulo: «Dividir». No es un botón de formulario. */
export function FieldAction({ className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={cx('ui-field__action', 'ui-state', className)} {...rest} />;
}

/** Lo que un control toma del `Field` que lo envuelve. */
export function useControlProps(id: string | undefined, describedBy: string | undefined, invalid: boolean | undefined) {
  const ctx = useFieldControl();
  return {
    // Manda el del `Field`: con otro, su etiqueta no nombraría a nadie.
    id: ctx?.id ?? id,
    'aria-describedby': [ctx?.describedBy, describedBy].filter(Boolean).join(' ') || undefined,
    'aria-invalid': invalid === true || ctx?.invalid === true ? true : undefined,
    'data-control': '',
  };
}

// ── Input ───────────────────────────────────────────────────────────────────────────────

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Texto fijo a la izquierda dentro del campo: `RD$`. Con `inputMode="decimal"` es dinero, y al salir del campo se lee con sus miles. */
  prefix?: string;
  /** Texto o resultado a la derecha (el `amount` muestra aquí el resultado de la aritmética). */
  suffix?: ReactNode;
  invalid?: boolean;
  /** Se ordena solo y avisa si le falta algo. `type="tel"` y `type="email"` ya lo traen. `taxId`: RNC o cédula. */
  format?: DataFormat;
}

/** Cambia el texto como si lo hubiera escrito la persona: a quien escucha `onChange` le llega igual. */
export function retype(el: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Texto de una línea. Dentro de `Field` toma id y descripciones solo; suelto lleva su propio papel. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { prefix, suffix, invalid, format: asked, className, id, 'aria-describedby': describedBy, value, onFocus, onBlur, onChange, readOnly, ...rest },
  ref,
) {
  const t = useT();
  const field = useFieldControl();
  const noteId = useId();
  const format = asked ?? (rest.type === 'tel' ? 'phone' : rest.type === 'email' ? 'email' : undefined);
  // Mientras se escribe, tal cual: poner los miles movería el cursor.
  const [writing, setWriting] = useState(false);
  const shown = prefix !== undefined && rest.inputMode === 'decimal' && !writing && typeof value === 'string' ? withThousands(value, getLocale()) : value;
  const problem = format === undefined || writing || field === null || field.invalid || typeof value !== 'string' ? null : formatProblem(format, value);
  const control = useControlProps(id, [describedBy, problem === null ? undefined : noteId].filter(Boolean).join(' '), invalid);
  return (
    <>
      <span className={cx('ui-input', className)} data-bare={field === null ? undefined : ''}>
        {rest.type === 'search' && field === null && suffix === undefined ? <Search aria-hidden="true" className="ui-opt__icon" /> : null}
        {prefix === undefined ? null : (
          <span className="ui-input__prefix" aria-hidden="true">
            {prefix}
          </span>
        )}
        <input
          ref={ref}
          className="ui-input__control"
          {...(format === 'taxId' ? { inputMode: 'numeric' as const, autoComplete: 'off' } : {})}
          {...control}
          {...(rest.autoFocus === true ? { 'data-autofocus': '' } : {})}
          {...rest}
          readOnly={readOnly === true || field?.locked === true}
          {...(shown === undefined ? {} : { value: shown })}
          onChange={(e) => {
            const el = e.currentTarget;
            // Solo al escribir por el final: en medio, o borrando, movería el cursor.
            if (format !== undefined && typeof value === 'string' && el.value.length > value.length && el.selectionStart === el.value.length) {
              const next = whileTyping(format, el.value);
              if (next !== el.value) el.value = next;
            }
            onChange?.(e);
          }}
          onFocus={(e) => {
            setWriting(true);
            // Ya, y no en el siguiente pintado. Cambiar el texto suelta la selección: si estaba todo marcado sigue así, o lo
            // que se teclee se añadiría a lo que había y 500 sobre 1,200 serían 1200500. Cuando el foco no llega del ratón ni
            // de Tab, el cursor está al principio: también se marca todo. Un clic lo recoloca después donde se tocó.
            const el = e.currentTarget;
            if (typeof value === 'string' && el.value !== value) {
              const all = el.selectionStart === 0 && (el.selectionEnd === 0 || el.selectionEnd === el.value.length);
              el.value = value;
              if (all) el.select();
            }
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setWriting(false);
            const el = e.currentTarget;
            const tidied = format === undefined ? el.value : tidy(format, el.value);
            if (tidied !== el.value) retype(el, tidied);
            onBlur?.(e);
          }}
        />
        {suffix === undefined ? null : <span className="ui-input__suffix">{suffix}</span>}
      </span>
      {problem === null ? null : <FieldNote id={noteId}>{t(`ui.format.${problem}`)}</FieldNote>}
    </>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

/** Texto de varias líneas, sobre papel rayado. Crece con lo escrito (`field-sizing: content`, respaldo `rows`). */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, className, id, rows = 2, readOnly, 'aria-describedby': describedBy, ...rest },
  ref,
) {
  const control = useControlProps(id, describedBy, invalid);
  const field = useFieldControl();
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={cx('ui-textarea', className)}
      data-bare={field === null ? undefined : ''}
      {...control}
      {...(rest.autoFocus === true ? { 'data-autofocus': '' } : {})}
      {...rest}
      readOnly={readOnly === true || field?.locked === true}
    />
  );
});

// ── PasswordInput ───────────────────────────────────────────────────────────────────────

/** Contraseña con su «Mostrar» al final del renglón, sin hacer crecer el campo. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'suffix' | 'prefix' | 'format'>>(function PasswordInput({ disabled, ...rest }, ref) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const label = t(shown ? 'ui.password.hide' : 'ui.password.show');
  const Icon = shown ? EyeOff : Eye;
  return (
    <Input
      ref={ref}
      disabled={disabled}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      {...rest}
      type={shown ? 'text' : 'password'}
      suffix={
        <button
          type="button"
          className="ui-input__tool"
          aria-label={label}
          title={label}
          aria-pressed={shown}
          disabled={disabled}
          // Sin robar el foco: en el teléfono, el teclado se queda abierto.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown((v) => !v)}
        >
          <Icon aria-hidden="true" />
        </button>
      }
    />
  );
});
