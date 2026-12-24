// Fecha con su etiqueta asociada: `Field` pone el `<label for>` y el id (DateField lo toma del contexto), así el
// lector de pantalla anuncia «Fecha, 27/11/2026» y no solo «fecha». Es la de un movimiento: los días de un mes cerrado no se eligen.
import type { ReactNode } from 'react';
import { DateField, Field, type DateFieldProps } from '../../../ui';

export function DateGroup({ label, aside, error, ...props }: Omit<DateFieldProps, 'id' | 'error'> & { label: string; aside?: ReactNode; error?: string | null }) {
  return (
    <Field label={label} aside={aside} {...(error == null ? {} : { error })}>
      <DateField posting {...props} />
    </Field>
  );
}
