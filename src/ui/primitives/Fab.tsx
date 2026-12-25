import { forwardRef, useId, useImperativeHandle, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, htmlAttrs, useLongPress } from '../lib';

export interface FabMenuItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Tecla rápida que se enseña a la derecha. */
  shortcut?: string;
  onSelect: () => void;
}

export interface FabProps {
  label: string;
  icon: LucideIcon;
  /** Con el texto a la vista (por defecto sí). Sin él, solo el icono. */
  extended?: boolean;
  /** Tocar el botón. Sin `onPress`, tocar abre el menú. */
  onPress?: () => void;
  /** De dos a seis acciones hermanas. Con `onPress` se abren manteniendo pulsado, con clic derecho o con la flecha arriba. */
  items?: readonly FabMenuItem[];
  menuLabel?: string;
  /** Dónde se abre el menú: encima del botón (por defecto) o al lado, para el riel. */
  menuAt?: 'above' | 'beside';
  /** Sin sombra: cuando va dentro del riel y no flota. */
  flat?: boolean;
  /** Atajo que anuncia el lector de pantalla. */
  shortcut?: string;
  className?: string;
}

export interface FabHandle {
  openMenu: () => void;
}

/** Acción flotante. Lima, solo «Anotar»; la de crear algo en una pantalla la pone `PageHeader create`. */
export const Fab = forwardRef<FabHandle, FabProps>(function Fab({ label, icon: Icon, extended = true, onPress, items, menuLabel, menuAt = 'above', flat, shortcut, className }, ref) {
  const id = useId();
  const anchor = `--fab${id.replace(/[^a-zA-Z0-9]/g, '')}`;
  const popRef = useRef<HTMLDivElement>(null);
  const hasMenu = items !== undefined && items.length > 0;
  const openMenu = () => {
    const pop = popRef.current;
    if (pop === null || pop.matches(':popover-open')) return;
    pop.showPopover();
    requestAnimationFrame(() => pop.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus());
  };
  useImperativeHandle(ref, () => ({ openMenu }));
  const press = useLongPress(hasMenu ? openMenu : undefined);
  const move = (e: KeyboardEvent, dir: number) => {
    e.preventDefault();
    const buttons = Array.from(popRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + dir + buttons.length) % buttons.length]?.focus();
  };
  const button = (
    <button
      type="button"
      className={cx('ui-fab', extended && 'ui-fab--extended', flat === true && 'ui-fab--flat')}
      aria-label={extended ? undefined : label}
      aria-keyshortcuts={shortcut}
      aria-haspopup={hasMenu ? 'menu' : undefined}
      style={{ anchorName: anchor } as CSSProperties}
      {...press.handlers}
      onClick={() => {
        if (press.consumed()) return;
        if (onPress === undefined) openMenu();
        else onPress();
      }}
      onKeyDown={(e) => {
        if (hasMenu && e.key === 'ArrowUp') {
          e.preventDefault();
          openMenu();
        }
      }}
    >
      <Icon aria-hidden="true" />
      {extended ? <span>{label}</span> : null}
    </button>
  );
  return (
    <span className={cx('ui-fabmenu', className)}>
      {button}
      {hasMenu ? (
        <div
          ref={popRef}
          id={id}
          role="menu"
          aria-label={menuLabel ?? label}
          className={cx('ui-fabmenu__pop', menuAt === 'beside' && 'ui-fabmenu__pop--beside')}
          style={{ positionAnchor: anchor } as CSSProperties}
          {...htmlAttrs({ popover: 'auto' })}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') move(e, 1);
            else if (e.key === 'ArrowUp') move(e, -1);
          }}
        >
          {items.map((item, i) => {
            const ItemIcon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className="ui-fabmenu__item"
                style={{ '--i': menuAt === 'beside' ? i : items.length - 1 - i } as CSSProperties}
                onClick={() => {
                  popRef.current?.hidePopover();
                  item.onSelect();
                }}
              >
                <ItemIcon aria-hidden="true" />
                <span>{item.label}</span>
                {item.shortcut === undefined ? null : <kbd aria-hidden="true">{item.shortcut}</kbd>}
              </button>
            );
          })}
        </div>
      ) : null}
    </span>
  );
});

export interface ToolbarProps {
  /** Nombre accesible: «Acciones de los movimientos marcados». */
  label: string;
  /** Texto a la izquierda: «3 marcados». */
  lead?: ReactNode;
  /** `IconButton` y como mucho un `Button`. */
  children: ReactNode;
  /** Fija abajo, sobre la barra de destinos. */
  floating?: boolean;
  className?: string;
}

/** Acciones sobre lo que está marcado o abierto. Aparece cuando hace falta y se va sola. */
export function Toolbar({ label, lead, children, floating, className }: ToolbarProps) {
  return (
    <div role="toolbar" aria-label={label} className={cx('ui-toolbar', floating === true && 'ui-toolbar--floating', className)}>
      {lead === undefined ? null : <span className="ui-toolbar__label">{lead}</span>}
      {children}
    </div>
  );
}
