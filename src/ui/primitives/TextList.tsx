// Una lista de textos, uno por renglón. Siempre hay un renglón en blanco al final; Enter baja al siguiente, borrar uno
// vacío sube al de antes y pegar varias líneas las reparte. Nunca «escribe una por línea» en un solo campo.
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import { EditableRows } from './EditableRows';
import { FieldNote, Input, OutsideField } from './Form';
import { normalizeForSearch } from './text';

export interface TextListProps {
  /** Qué lista es: «Opciones». */
  label: string;
  /** Sin vacíos ni repetidos. */
  values: readonly string[];
  onChange: (values: string[]) => void;
  /** Lo que se lee en el renglón en blanco: «Escribe una opción». */
  placeholder: string;
  maxLength?: number;
  autoFocus?: boolean;
}

interface Row {
  id: string;
  name: string;
}
let made = 0;
const fresh = (name = ''): Row => ({ id: `r${(made += 1)}`, name });

/** Lo que se guarda: sin vacíos y cada texto una vez. */
export function cleanList(texts: readonly string[]): string[] {
  const seen = new Set<string>();
  return texts.flatMap((text) => {
    const clean = text.trim().replace(/\s+/g, ' ');
    const key = normalizeForSearch(clean);
    if (key === '' || seen.has(key)) return [];
    seen.add(key);
    return [clean];
  });
}

export function TextList({ label, values, onChange, placeholder, maxLength, autoFocus = false }: TextListProps) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>(() => values.map(fresh));
  const [blank, setBlank] = useState<Row>(() => fresh());
  const sent = useRef(values.join('\n'));
  // Si la lista cambia desde fuera, manda la de fuera.
  if (values.join('\n') !== sent.current) {
    sent.current = values.join('\n');
    setRows(values.map(fresh));
  }

  const put = (next: Row[]) => {
    setRows(next);
    const clean = cleanList(next.map((r) => r.name));
    sent.current = clean.join('\n');
    onChange(clean);
  };
  const write = (row: Row, text: string) => {
    if (row.id !== blank.id) put(rows.map((r) => (r.id === row.id ? { ...r, name: text } : r)));
    else if (text !== '') {
      put([...rows, { ...row, name: text }]);
      setBlank(fresh());
    }
  };
  /** Los renglones se recorren como están en la página. */
  const go = (from: HTMLElement, step: 1 | -1) => {
    const all = [...(root.current?.querySelectorAll<HTMLInputElement>('.ui-rowedit input') ?? [])];
    const to = all[all.indexOf(from as HTMLInputElement) + step];
    to?.focus();
    to?.setSelectionRange(to.value.length, to.value.length);
    return to !== undefined;
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>, row: Row) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const el = e.currentTarget;
    if (e.key === 'Enter' && el.value.trim() !== '') {
      e.preventDefault();
      go(el, 1);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (go(el, e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
    } else if (e.key === 'Backspace' && el.value === '') {
      e.preventDefault();
      go(el, -1);
      if (row.id !== blank.id) put(rows.filter((r) => r.id !== row.id));
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, row: Row) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
    if (lines.length < 2) return;
    e.preventDefault();
    const at = rows.findIndex((r) => r.id === row.id);
    const [first = '', ...more] = lines;
    const base = at < 0 ? [...rows, { ...row, name: first }] : rows.map((r) => (r.id === row.id ? { ...r, name: `${r.name}${first}` } : r));
    put(base.toSpliced(at < 0 ? base.length : at + 1, 0, ...more.map(fresh)));
    if (at < 0) setBlank(fresh());
  };

  return (
    <OutsideField>
      <div ref={root}>
        <EditableRows label={label} rows={rows} blank={blank} onChange={put}>
          {(row, i) => {
            const key = normalizeForSearch(row.name);
            const repeated = key !== '' && rows.slice(0, i).some((r) => normalizeForSearch(r.name) === key);
            return (
              <>
                <Input
                  className="ui-input--line"
                  aria-label={row.id === blank.id ? placeholder : t('ui.rows.nth', { label, n: i + 1 })}
                  placeholder={row.id === blank.id ? placeholder : undefined}
                  value={row.name}
                  maxLength={maxLength}
                  autoComplete="off"
                  enterKeyHint="next"
                  autoFocus={autoFocus && i === 0}
                  onChange={(e) => write(row, e.currentTarget.value)}
                  onKeyDown={(e) => onKey(e, row)}
                  onPaste={(e) => onPaste(e, row)}
                  onBlur={(e) => {
                    if (row.id !== blank.id && e.currentTarget.value.trim() === '') put(rows.filter((r) => r.id !== row.id));
                  }}
                />
                {repeated ? <FieldNote>{t('ui.rows.repeated')}</FieldNote> : null}
              </>
            );
          }}
        </EditableRows>
      </div>
    </OutsideField>
  );
}
