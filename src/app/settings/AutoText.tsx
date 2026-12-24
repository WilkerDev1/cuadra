import { useEffect, useRef, useState } from 'react';
import { Field, Input, Textarea, type FieldProps, type InputProps } from '../../ui';

export interface AutoTextProps extends Omit<InputProps, 'value' | 'onChange' | 'defaultValue'> {
  label: string;
  help?: string;
  value: string;
  /** Qué está mal, o `null`. Con error no se guarda y lo escrito se queda. */
  check?: (value: string) => string | null;
  /** Guarda lo escrito, ya sin espacios sobrantes. `false`: no se pudo (el aviso lo da quien guarda). */
  onSave: (value: string) => Promise<boolean>;
  /** Cada letra, antes de guardar: para enseñar cómo va quedando. `null`: se dejó como estaba. */
  onDraft?: (value: string | null) => void;
  /** Media fila en un `FieldGroup`. */
  half?: FieldProps['half'];
  /** Varias líneas: Intro baja de línea y se guarda al salir. */
  multiline?: boolean;
  /** Un solo texto que no se corta: sigue en el renglón de abajo. Intro guarda, como en un campo de una línea. */
  wrap?: boolean;
}

interface AutoSave extends Pick<AutoTextProps, 'value' | 'onSave'> {
  check?: AutoTextProps['check'] | undefined;
  onKeyDown?: AutoTextProps['onKeyDown'] | undefined;
  onBlur?: AutoTextProps['onBlur'] | undefined;
  onDraft?: AutoTextProps['onDraft'] | undefined;
}

/** Lo que hace que un campo se guarde solo: al salir o con Intro. Esc deja lo que había. Para una fila sin `Field`. */
export function useAutoText({ value, check, onSave, onKeyDown, onBlur, onDraft }: AutoSave) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const editing = useRef(false);
  // Llegó otro valor (Deshacer, otra pestaña): se toma si no se está escribiendo encima.
  useEffect(() => {
    if (!editing.current) setDraft(value);
  }, [value]);

  const commit = async () => {
    editing.current = false;
    const next = draft.trim();
    if (next === value) {
      setDraft(value);
      setError(null);
      return;
    }
    const wrong = check?.(next) ?? null;
    setError(wrong);
    if (wrong === null && !(await onSave(next))) setDraft(value);
  };

  const write = (text: string) => {
    editing.current = true;
    setDraft(text);
    setError(null);
    onDraft?.(text);
  };
  const reset = () => {
    editing.current = false;
    setDraft(value);
    setError(null);
    onDraft?.(null);
  };

  const input: Pick<InputProps, 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'autoComplete' | 'enterKeyHint'> = {
    autoComplete: 'off',
    enterKeyHint: 'done',
    value: draft,
    onChange: (e) => write(e.target.value),
    onBlur: (e) => {
      void commit();
      onBlur?.(e);
    },
    onKeyDown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void commit();
      } else if (e.key === 'Escape' && draft !== value) {
        e.preventDefault();
        reset();
      }
      onKeyDown?.(e);
    },
  };
  return { error, input, write, commit, reset };
}

/** Un texto que se guarda solo: al salir del campo o con Intro. Esc deja lo que había. */
export function AutoText({ label, help, value, check, onSave, onDraft, half, multiline = false, wrap = false, onKeyDown, onBlur, ...rest }: AutoTextProps) {
  const { error, input, write, commit, reset } = useAutoText({ value, check, onSave, onKeyDown, onBlur, onDraft });
  return (
    <Field label={label} help={help} error={error ?? undefined} {...(half === undefined ? {} : { half })}>
      {wrap ? (
        <Textarea
          className="ui-textarea--wrap"
          value={input.value}
          maxLength={rest.maxLength}
          autoComplete={rest.autoComplete ?? 'off'}
          enterKeyHint="done"
          onChange={(e) => write(e.currentTarget.value.replace(/\s*\n\s*/g, ' '))}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            } else if (e.key === 'Escape' && input.value !== value) {
              e.preventDefault();
              reset();
            }
          }}
        />
      ) : multiline ? (
        <Textarea
          value={input.value}
          maxLength={rest.maxLength}
          placeholder={rest.placeholder}
          onChange={(e) => write(e.currentTarget.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || input.value === value) return;
            e.preventDefault();
            reset();
          }}
        />
      ) : (
        <Input {...input} {...rest} />
      )}
    </Field>
  );
}
