// Campos dinámicos del formulario (los cinco tipos) desde `useFormSchema`. Las listas buscan y crean en el sitio.
import type { ReactNode } from 'react';
import { OptionPicker } from '../../../app/data/pickers';
import type { Field as FieldDef, FieldOption, FieldValue, FieldValues, Id } from '../../../core';
import { useT } from '../../../i18n';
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
  /** Campos que faltan, exigidos por el espacio. */
  missing?: ReadonlySet<Id>;
  /** Campos que rellenó la costumbre, y no la persona. */
  usual?: ReadonlySet<Id>;
  /** Lo que va a la derecha de un rótulo y debajo de su valor, si hay algo que decir de ese campo. */
  notes?: (fieldId: Id) => { aside?: ReactNode; help?: string };
}

export function FieldsPanel({ fields, values, onChange, today, kind, exclude, missing, usual, notes }: FieldsPanelProps) {
  const t = useT('capture');
  const shown = fields.filter((f) => f.active && exclude?.has(f.id) !== true);
  if (shown.length === 0) return null;
  return (
    <div className="cap-fields">
      {shown.map((f) => {
        const value = values[f.id];
        const note = { ...notes?.(f.id), ...(missing?.has(f.id) === true ? { error: t('fields.missing') } : {}), ...(usual?.has(f.id) === true ? { help: t('fill.usual') } : {}) };
        return (
          <div key={f.id} data-part={`field:${f.id}`}>
            {f.type === 'list' ? (
              <Field label={f.label} {...note}>
                <OptionPicker
                  field={f}
                  {...(kind === null ? {} : { kinds: [kind] })}
                  value={value?.type === 'list' ? value.optionId : null}
                  onChange={(optionId) => onChange(f.id, { type: 'list', optionId })}
                  onClear={() => onChange(f.id, undefined)}
                />
              </Field>
            ) : (
              <FieldInput field={f} value={value} onChange={(v) => onChange(f.id, v)} today={today} {...note} />
            )}
          </div>
        );
      })}
    </div>
  );
}
