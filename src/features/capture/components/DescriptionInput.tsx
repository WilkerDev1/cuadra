// Concepto con sugerencias de conceptos recientes (`transactions.suggestDescriptions`) como chips debajo.
import { forwardRef, useState, type ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Chip, Field, Input } from '../../../ui';
import type { DescriptionSuggestion } from '../../../core';
import { useSuggestions } from '../hooks';
import { visibleSuggestions } from '../logic/entry';

export interface DescriptionInputProps {
  value: string;
  onChange: (value: string) => void;
  onPick: (s: DescriptionSuggestion) => void;
  kind: 'income' | 'expense';
  label?: string;
  placeholder?: string;
  error?: string | null;
  aside?: ReactNode;
  /** Enter: en móvil devuelve el teclado propio. */
  onDone?: () => void;
  onFocusChange?: (focused: boolean) => void;
  /**
   * Mostrar sugerencias también sin foco ni texto (escritorio). En móvil salen al enfocar y se quedan mientras haya
   * texto: así salir del campo no mueve lo de abajo (el toque siguiente cae donde se ve).
   */
  suggestWhenIdle?: boolean;
}

export const DescriptionInput = forwardRef<HTMLInputElement, DescriptionInputProps>(function DescriptionInput(
  { value, onChange, onPick, kind, label, placeholder, error, aside, onDone, onFocusChange, suggestWhenIdle = true },
  ref,
) {
  const t = useT('capture');
  const [focused, setFocused] = useState(false);
  /** Ya dicho (se eligió una o se dio a Enter): las sugerencias dejan su sitio a las teclas hasta que se vuelva a escribir. */
  const [settled, setSettled] = useState(false);
  const all = useSuggestions(value, kind);
  const chips = suggestWhenIdle || (!settled && (focused || value.trim() !== '')) ? visibleSuggestions(all, value, 3) : [];
  // El foco cuenta para todo el bloque (campo + chips): con Tab se llega a las sugerencias sin que desaparezcan al
  // salir del campo (focusin/focusout sobre el contenedor, mirando a dónde va el foco).
  return (
    <div
      className="cap-desc"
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
      <Field label={label ?? t('description.label')} aside={aside} {...(error === null || error === undefined ? {} : { error })}>
        <Input
          ref={ref}
          value={value}
          placeholder={placeholder ?? t('description.placeholder')}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => {
            setSettled(false);
            onChange(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || onDone === undefined) return;
            e.preventDefault();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            setSettled(true);
            onDone();
          }}
        />
      </Field>
      {chips.length === 0 ? null : (
        <div className="cap-chips cap-chips--scroll" role="group" aria-label={t('description.suggestions')} data-focused={focused || undefined}>
          {chips.map((s) => (
            <Chip
              key={s.description}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setSettled(true);
                onPick(s);
              }}
              className="cap-chip--suggest"
            >
              {s.description}
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
});
