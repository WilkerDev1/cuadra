// Campos dinámicos del formulario (los cinco tipos) desde `useFormSchema`. Las listas buscan y crean en el sitio.
// Devuelve los campos sueltos: el `FieldGroup` lo pone quien los usa, junto a lo que vaya con ellos.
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
  /** Solo este campo. */
  only?: Id | undefined;
  /** Campos que no se pintan aquí (p. ej. la categoría, que ya va en su sitio). */
  exclude?: ReadonlySet<Id> | undefined;
  /** Campos que faltan, exigidos por el espacio. */
  missing?: ReadonlySet<Id>;
  /** Junto al rótulo de un campo de lista: «Dividir». */
  aside?: { fieldId: Id; node: ReactNode } | undefined;
  /** Lo que va a la derecha de un rótulo y debajo de su valor, si hay algo que decir de ese campo. */
  notes?: (fieldId: Id) => { aside?: ReactNode; help?: string };
}

export function FieldsPanel({ fields, values, onChange, today, kind, only, exclude, missing, aside, notes }: FieldsPanelProps) {
  const t = useT('capture');
  const shown = fields.filter((f) => f.active && (only === undefined || f.id === only) && exclude?.has(f.id) !== true);
  return shown.map((f) => {
    const value = values[f.id];
    const part = `field:${f.id}`;
    const note = { ...notes?.(f.id), ...(missing?.has(f.id) === true ? { error: t('fields.missing') } : {}) };
    return f.type === 'list' ? (
      <Field key={f.id} label={f.label} part={part} {...note} {...(aside?.fieldId === f.id ? { aside: aside.node } : {})}>
        <OptionPicker
          field={f}
          {...(kind === null ? {} : { kinds: [kind] })}
          value={value?.type === 'list' ? value.optionId : null}
          onChange={(optionId) => onChange(f.id, { type: 'list', optionId })}
          onClear={() => onChange(f.id, undefined)}
        />
      </Field>
    ) : (
      <FieldInput key={f.id} field={f} part={part} value={value} onChange={(v) => onChange(f.id, v)} today={today} {...note} />
    );
  });
}
