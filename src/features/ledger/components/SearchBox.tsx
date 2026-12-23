// Buscar en el concepto y las notas: filtra 300 ms después de dejar de teclear.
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
    const timer = window.setTimeout(() => {
      last.current = text;
      send.current(text);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <search className="lg-search">
      <Search aria-hidden="true" className="lg-search__icon" />
      <label className="visually-hidden" htmlFor={id}>
        {t('ledger.search.label')}
      </label>
      <Input id={id} type="search" value={text} placeholder={t('ledger.search.placeholder')} onChange={(e) => setText(e.currentTarget.value)} enterKeyHint="search" />
    </search>
  );
}
