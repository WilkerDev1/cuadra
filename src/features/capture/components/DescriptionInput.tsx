// Concepto: el mismo `Combobox` de texto libre que en el resto de la app. Sugiere los recientes en una lista bajo el campo,
// sin mover nada de sitio.
import { useState, type ReactNode } from 'react';
import type { DescriptionSuggestion } from '../../../core';
import { useT } from '../../../i18n';
import { Combobox, Field, type FieldProps } from '../../../ui';
import { useSuggestions } from '../hooks';
import { visibleSuggestions } from '../logic/entry';

export interface DescriptionInputProps {
  value: string;
  onChange: (value: string) => void;
  onPick: (s: DescriptionSuggestion) => void;
  kind: 'income' | 'expense';
  label?: string;
  error?: FieldProps['error'];
  help?: FieldProps['help'];
  /** Junto al rótulo: de dónde salió. */
  aside?: ReactNode;
  /** Enter sin haber elegido: en el móvil devuelve el teclado propio. */
  onDone?: () => void;
  onFocusChange?: (focused: boolean) => void;
  /** Cuántas sugerencias como mucho: en el teléfono, las que caben sobre el teclado. */
  limit?: number;
}

export function DescriptionInput({ value, onChange, onPick, kind, label, error, help, aside, onDone, onFocusChange, limit = 6 }: DescriptionInputProps) {
  const t = useT('capture');
  const [focused, setFocused] = useState(false);
  const all = useSuggestions(value, kind);
  const shown = visibleSuggestions(all, value, limit);
  return (
    <Field label={label ?? t('description.label')} part="description" error={error} help={help} aside={aside}>
      <div
        onFocus={() => {
          if (focused) return;
          setFocused(true);
          onFocusChange?.(true);
        }}
        onBlur={(e) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          setFocused(false);
          onFocusChange?.(false);
        }}
      >
        <Combobox
          // Ya vienen por uso: que la lista no las reordene.
          options={shown.map((s, i) => ({ value: s.description, label: s.description, uses: shown.length - i }))}
          value={null}
          text={value}
          onText={onChange}
          onChange={(description) => {
            const s = shown.find((x) => x.description === description);
            if (s !== undefined) onPick(s);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || onDone === undefined) return;
            e.preventDefault();
            onDone();
          }}
        />
      </div>
    </Field>
  );
}
