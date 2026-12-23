import { useEffect, useRef, useState } from 'react';
import { Field, Input, type InputProps } from '../../ui';

export interface AutoTextProps extends Omit<InputProps, 'value' | 'onChange' | 'defaultValue'> {
  label: string;
  help?: string;
  value: string;
  /** Qué está mal, o `null`. Con error no se guarda y lo escrito se queda. */
  check?: (value: string) => string | null;
  /** Guarda lo escrito, ya sin espacios sobrantes. `false`: no se pudo (el aviso lo da quien guarda). */
  onSave: (value: string) => Promise<boolean>;
}

/** Un texto que se guarda solo: al salir del campo o con Intro. Esc deja lo que había. */
export function AutoText({ label, help, value, check, onSave, onKeyDown, onBlur, ...rest }: AutoTextProps) {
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

  return (
    <Field label={label} help={help} error={error ?? undefined}>
      <Input
        autoComplete="off"
        enterKeyHint="done"
        {...rest}
        value={draft}
        onChange={(e) => {
          editing.current = true;
          setDraft(e.target.value);
          setError(null);
        }}
        onBlur={(e) => {
          void commit();
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void commit();
          } else if (e.key === 'Escape' && draft !== value) {
            e.preventDefault();
            editing.current = false;
            setDraft(value);
            setError(null);
          }
          onKeyDown?.(e);
        }}
      />
    </Field>
  );
}
