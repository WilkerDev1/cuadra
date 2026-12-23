// Buscar en el concepto y las notas: filtra 300 ms después de dejar de teclear, o ya mismo con Enter o al salir del campo.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useT } from '../../../i18n';
import { Input } from '../../../ui';

export interface SearchBoxProps {
  value: string;
  onChange: (text: string) => void;
  /** Con el foco puesto. En el teléfono, además, ocupa la fila de los filtros. */
  open: boolean;
  /** `byKey`: cerrado con Enter o Esc, y el foco tiene que ir a algún sitio. */
  onOpen: (open: boolean, byKey?: boolean) => void;
}

export function SearchBox({ value, onChange, open, onOpen }: SearchBoxProps) {
  const t = useT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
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
  // Antes de pintar: el teclado del teléfono solo sale dentro del mismo toque.
  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <search className="lg-search">
      <Search aria-hidden="true" className="lg-search__icon" />
      <label className="visually-hidden" htmlFor={id}>
        {t('ledger.search.label')}
      </label>
      <Input
        ref={input}
        id={id}
        type="search"
        value={text}
        placeholder={t('ledger.search.placeholder')}
        onChange={(e) => setText(e.currentTarget.value)}
        onFocus={() => onOpen(true)}
        onBlur={(e) => {
          flush(e.currentTarget.value);
          onOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          // El navegador vacía un campo de búsqueda con Esc: aquí Esc cierra, y lo buscado se queda.
          e.preventDefault();
          flush(e.currentTarget.value);
          onOpen(false, true);
        }}
        enterKeyHint="search"
      />
    </search>
  );
}
