// Campos dinámicos del formulario (los cinco tipos) desde `useFormSchema`. Las listas buscan y crean en el sitio.
import { OptionPicker } from '../../../app/data/pickers';
import type { Field as FieldDef, FieldOption, FieldValue, FieldValues, Id } from '../../../core';
import { Field, FieldInput } from '../../../ui';
import type { EntryKind } from '../logic/entry';

export interface FieldsPanelProps {
  fields: ReadonlyArray<FieldDef & { options: FieldOption[] }>;
  values: FieldValues;
  onChange: (fieldId: Id, value: FieldValue | undefined) => void;
  today: string;
  /** Entrada o salida: lo más usado se cuenta por separado. `null`: todavía no se sabe. */
  kind: EntryKind | null;
  /** Campos que no se pintan aquí (p. ej. la categoría, que ya va en chips). */
  exclude?: ReadonlySet<Id>;
}

export function FieldsPanel({ fields, values, onChange, today, kind, exclude }: FieldsPanelProps) {
  const shown = fields.filter((f) => f.active && exclude?.has(f.id) !== true);
  if (shown.length === 0) return null;
  return (
    <div className="cap-fields">
      {shown.map((f) => {
        const value = values[f.id];
        return (
          <div key={f.id} data-part={`field:${f.id}`}>
            {f.type === 'list' ? (
              <Field label={f.label}>
                <OptionPicker
                  field={f}
                  {...(kind === null ? {} : { kinds: [kind] })}
                  value={value?.type === 'list' ? value.optionId : null}
                  onChange={(optionId) => onChange(f.id, { type: 'list', optionId })}
                  onClear={() => onChange(f.id, undefined)}
                />
              </Field>
            ) : (
              <FieldInput field={f} value={value} onChange={(v) => onChange(f.id, v)} today={today} />
            )}
          </div>
        );
      })}
    </div>
  );
}
