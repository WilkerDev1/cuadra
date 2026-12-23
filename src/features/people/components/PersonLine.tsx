import type { ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Button, PersonMark } from '../../../ui';

export interface PersonLineProps {
  /** De quién es la marca: su id o, si la deuda no es de nadie, el de la deuda. */
  id: string;
  name: string;
  /** Cuánto falta y cuándo vence; mientras se teclea, en cuánto quedará. */
  children?: ReactNode;
  /** A la derecha: lo que falta. */
  aside?: ReactNode;
  onChange?: () => void;
}

/** Con quién se está haciendo cuentas: encabeza el formulario de fiar, cobrar y pagar. */
export function PersonLine({ id, name, children, aside, onChange }: PersonLineProps) {
  const t = useT();
  return (
    <div className="ui-field ppl-person">
      <PersonMark id={id} name={name} />
      <p className="ppl-person__text">
        <strong>{name}</strong>
        <span role="status">{children}</span>
      </p>
      {aside}
      {onChange === undefined ? null : (
        <Button size="sm" variant="ghost" onClick={onChange}>
          {t('contacts.change')}
        </Button>
      )}
    </div>
  );
}
