// Una opción de una lista, igual en `Select` y en `Combobox`: marca, nombre, segunda línea, dato a la derecha y ✓.
import type { ReactNode } from 'react';
import { Check, type LucideIcon } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  /** Opción desactivada: no se ofrece al crear, pero se muestra en gris con «(inactiva)» si es el valor actual. */
  inactive?: boolean;
  icon?: LucideIcon;
  /** En lugar del icono: la inicial con su color, un logo. */
  mark?: ReactNode;
  /** Segunda línea: qué es o cuándo fue la última vez. */
  hint?: ReactNode;
  /** A la derecha, alineado: el saldo de la cuenta, un conteo. */
  detail?: ReactNode;
  /** Lo que se ve donde no cabe entero: su casilla en una rejilla (`Select columns`) o el `Combobox` una vez elegida. El nombre sigue siendo `label`. */
  short?: string;
  /** En una rejilla: cuántas casillas ocupa. */
  span?: number;
}

export function OptionMark({ option }: { option: SelectOption }) {
  if (option.mark !== undefined) return <span className="ui-opt__mark" aria-hidden="true">{option.mark}</span>;
  return option.icon === undefined ? null : <option.icon aria-hidden="true" className="ui-opt__icon" />;
}

export function OptionBody({ option }: { option: SelectOption }) {
  return (
    <>
      <OptionMark option={option} />
      <span className="ui-opt__text">
        <span className="ui-opt__label">{option.label}</span>
        {option.hint === undefined ? null : <span className="ui-opt__hint">{option.hint}</span>}
      </span>
      {option.detail === undefined ? null : <span className="ui-opt__detail">{option.detail}</span>}
      <Check aria-hidden="true" className="ui-opt__check" />
    </>
  );
}
