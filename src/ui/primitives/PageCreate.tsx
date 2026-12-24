import { useRef } from 'react';
import { ChevronDown, ChevronUp, Plus, type LucideIcon } from 'lucide-react';
import { useScrollingDown } from '../lib';
import { Button } from './Button';
import { Fab, type FabHandle, type FabMenuItem } from './Fab';
import { Menu } from './Overlay';
import { SplitButton } from './SplitButton';

/** Lo que se crea desde una pantalla: «Nuevo fijo». Una cosa; sus hermanas («Nueva cotización»), en `more`. */
export interface PageCreate {
  label: string;
  /** En el teléfono, junto al título: «Factura», «Fiar». Una palabra que esté dentro de `label`. */
  short?: string;
  /** Por defecto, un más. */
  icon?: LucideIcon;
  onSelect: () => void;
  more?: readonly FabMenuItem[];
  /** Nombre accesible de la flecha que abre `more`: «Otras formas de facturar». */
  moreLabel?: string;
  /** `title`: en ancho no flota, va en la línea del título. Donde la esquina taparía lo que se mira. */
  at?: 'corner' | 'title';
}

/**
 * El mismo botón según dónde cae: flotando en la esquina de abajo a la derecha (`float`), en la cabecera del
 * teléfono con su nombre corto (`bar`) o en la fila del título si no hay marco (`row`).
 */
export function PageCreateButton({ create, at }: { create: PageCreate; at: 'float' | 'bar' | 'row' }) {
  const { label, short = label, icon: Icon = Plus, onSelect, more = [], moreLabel = label } = create;
  const icon = Icon;
  const fab = useRef<FabHandle>(null);
  const down = useScrollingDown(at === 'float');
  if (at === 'bar')
    return (
      <span className="ui-own" data-split={more.length > 0 ? '' : undefined}>
        <button type="button" className="ui-own__main ui-state" aria-label={short === label ? undefined : label} onClick={onSelect}>
          <Icon aria-hidden="true" />
          <span>{short}</span>
        </button>
        {more.length === 0 ? null : (
          <Menu
            label={moreLabel}
            items={more}
            trigger={(props) => (
              <button type="button" className="ui-own__more ui-state" {...props}>
                <ChevronDown aria-hidden="true" />
              </button>
            )}
          />
        )}
      </span>
    );
  if (at === 'row')
    return more.length === 0 ? (
      <Button variant="secondary" icon={icon} onClick={onSelect}>
        {label}
      </Button>
    ) : (
      <SplitButton icon={icon} onClick={onSelect} menuLabel={moreLabel} items={more}>
        {label}
      </SplitButton>
    );
  return (
    <span className="ui-create" data-split={more.length > 0 ? '' : undefined}>
      <Fab ref={fab} className="ui-create__main" label={label} icon={icon} extended={!down} onPress={onSelect} items={more} menuLabel={moreLabel} />
      {more.length === 0 ? null : (
        <button type="button" className="ui-fab ui-create__more" aria-label={moreLabel} aria-haspopup="menu" onClick={() => fab.current?.openMenu()}>
          <ChevronUp aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
