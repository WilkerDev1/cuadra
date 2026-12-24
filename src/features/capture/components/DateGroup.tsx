// Fecha con su etiqueta asociada: `Field` pone el `<label for>` y el id (DateField lo toma del contexto), así el
// lector de pantalla anuncia «Fecha, 27/11/2026» y no solo «fecha». Es la de un movimiento: los días de un mes cerrado no se eligen.
import { DateField, Field, type DateFieldProps, type FieldProps } from '../../../ui';

export function DateGroup({ label, part, half, ...props }: Omit<DateFieldProps, 'id'> & { label: string } & Pick<FieldProps, 'part' | 'half'>) {
  return (
    <Field label={label} part={part} {...(half === undefined ? {} : { half })}>
      <DateField posting {...props} />
    </Field>
  );
}
