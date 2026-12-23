import { useT } from '../../i18n';

/** Lo que una fila necesita saber de la selección. Lo da `useSelection().mark(id)`. */
export interface RowMarkState {
  checked: boolean;
  /** Se está eligiendo: las casillas quedan a la vista. */
  picking: boolean;
  /** `range`: con Mayús, desde la última tocada. */
  onToggle: (range: boolean) => void;
}

export interface RowMarkProps extends RowMarkState {
  /** Nombre de la fila: «Marcar Compra de cemento». */
  name: string;
}

/**
 * Casilla de una fila. Con ratón sale al pasar por encima; con el dedo, al mantener pulsado. Fuera de la selección no es
 * parada del tabulador: para eso está `X`.
 */
export function RowMark({ checked, picking, onToggle, name }: RowMarkProps) {
  const t = useT();
  return (
    <label className="ui-mark" data-mark="" onClick={(e) => e.stopPropagation()}>
      <input
        type="checkbox"
        className="ui-check"
        checked={checked}
        tabIndex={picking ? 0 : -1}
        aria-label={t('ui.mark.row', { name })}
        onChange={(e) => onToggle(e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey)}
      />
    </label>
  );
}
