import { useRef } from 'react';
import { ChevronUp, Plus, type LucideIcon } from 'lucide-react';
import { useScrollingDown } from '../lib';
import { Button, IconButton } from './Button';
import { Fab, type FabHandle, type FabMenuItem } from './Fab';
import { Menu } from './Overlay';
import { SplitButton } from './SplitButton';

/** Lo que se crea desde una pantalla: «Nuevo fijo». Una cosa; sus hermanas («Nueva cotización»), en `more`. */
export interface PageCreate {
  label: string;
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
 * El mismo botón según dónde cae: flotando en la esquina de abajo a la derecha (`float`), con su icono en la barra del
 * teléfono (`bar`), donde esa esquina es de «Anotar», o en la fila del título si no hay marco (`row`).
 */
export function PageCreateButton({ create, at }: { create: PageCreate; at: 'float' | 'bar' | 'row' }) {
  const { label, icon = Plus, onSelect, more = [], moreLabel = label } = create;
  const fab = useRef<FabHandle>(null);
  const down = useScrollingDown(at === 'float');
  if (at === 'bar')
    return more.length === 0 ? (
      <IconButton icon={icon} label={label} onClick={onSelect} />
    ) : (
      <Menu icon={icon} label={moreLabel} items={[{ id: 'main', label, icon, onSelect }, ...more]} />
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
