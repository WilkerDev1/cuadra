// «Leído de…»: lo que llenó el formulario sin teclearlo (una frase o la foto de una factura) se dice en una pieza así, con
// el mismo gesto para cambiarlo o quitarlo.
import { Pencil, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Button, IconButton } from '../../../ui';

export interface ReadFromProps {
  /** Lo que va delante: el dibujo de la lectura o la miniatura del papel. */
  face?: ReactNode;
  children: ReactNode;
  keypad: boolean;
  /** Lo que se lee del botón de cambiar: «Cambiar el texto», «Cambiar la foto». */
  changeLabel: string;
  onChange: () => void;
  removeLabel: string;
  onRemove: () => void;
  /** Hay que mirarlo antes de anotar. */
  warn?: boolean;
  /** Se ha querido seguir sin mirarlo. */
  shake?: boolean;
}

export function ReadFrom({ face, children, keypad, changeLabel, onChange, removeLabel, onRemove, warn = false, shake = false }: ReadFromProps) {
  const t = useT('capture');
  return (
    <div className="cap-read" data-warn={warn || undefined} data-shake={shake || undefined}>
      {face}
      <div className="cap-read__body">{children}</div>
      {keypad ? (
        <Button variant="secondary" size="sm" aria-label={changeLabel} onClick={onChange}>
          {t('text.editShort')}
        </Button>
      ) : (
        <IconButton label={changeLabel} icon={Pencil} onClick={onChange} />
      )}
      <IconButton label={removeLabel} icon={X} onClick={onRemove} />
    </div>
  );
}
