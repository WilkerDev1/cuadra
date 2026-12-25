// Buscar en el concepto y las notas: filtra 300 ms después de dejar de teclear, o ya mismo con Enter o al salir del campo.
import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { useT } from '../../../i18n';
import { Input } from '../../../ui';

export interface SearchBoxProps {
  value: string;
  onChange: (text: string) => void;
  ref?: Ref<HTMLInputElement>;
}

export function SearchBox({ value, onChange, ref }: SearchBoxProps) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState(value);
  const last = useRef(value);
  const send = useRef(onChange);
  send.current = onChange;
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value);
    }
  }, [value]);
  const flush = (now: string) => {
    if (now === last.current) return;
    last.current = now;
    send.current(now);
  };
  useEffect(() => {
    if (text === last.current) return;
    const timer = window.setTimeout(() => flush(text), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <search className="lg-search">
      <label className="visually-hidden" htmlFor={id}>
        {t('ledger.search.label')}
      </label>
      <Input
        ref={ref}
        id={id}
        type="search"
        value={text}
        placeholder={t('ledger.search.placeholder')}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={(e) => flush(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          // El navegador vacía un campo de búsqueda con Esc: aquí Esc suelta el campo, y lo buscado se queda.
          e.preventDefault();
          e.currentTarget.blur();
        }}
        enterKeyHint="search"
      />
    </search>
  );
}
