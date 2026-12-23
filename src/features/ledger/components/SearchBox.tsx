// Buscar en el concepto y las notas: filtra 300 ms después de dejar de teclear, o ya mismo con Enter o al salir del campo.
import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useT } from '../../../i18n';
import { Input } from '../../../ui';

export function SearchBox({ value, onChange }: { value: string; onChange: (text: string) => void }) {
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
  useEffect(() => {
    if (text === last.current) return;
    const timer = window.setTimeout(() => flush(text), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  // En la hoja, tocar «Ver» la cierra: lo recién escrito no se puede quedar esperando.
  const flush = (now: string) => {
    if (now === last.current) return;
    last.current = now;
    send.current(now);
  };
  return (
    <search className="lg-search">
      <Search aria-hidden="true" className="lg-search__icon" />
      <label className="visually-hidden" htmlFor={id}>
        {t('ledger.search.label')}
      </label>
      <Input
        id={id}
        type="search"
        value={text}
        placeholder={t('ledger.search.placeholder')}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={(e) => flush(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') flush(e.currentTarget.value);
        }}
        enterKeyHint="search"
      />
    </search>
  );
}
