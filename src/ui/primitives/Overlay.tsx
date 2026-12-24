import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Ellipsis, Info, X, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { closeTopLayer, cx, enterFocus, htmlAttrs, lightDismissFallback } from '../lib';
import { morphTo } from '../motion';
import { useInBarMenu } from './barItems';
import { Button } from './Button';

// Un `<dialog>` avisa igual (`cancel`) con Esc, al tocar fuera y con el gesto o el botón Atrás del teléfono. Los dos
// primeros cierran; Atrás retrocede un paso. Se distinguen por lo que acaba de pasar: Esc y el toque dejan su evento.
let lastInput = -Infinity;
if (typeof window !== 'undefined') {
  const note = () => (lastInput = performance.now());
  window.addEventListener('keydown', (e) => (e.key === 'Escape' ? note() : undefined), true);
  window.addEventListener('pointerup', note, true);
  window.addEventListener('click', note, true);
}
const isBackGesture = () => performance.now() - lastInput > 300;

/** Abre o cierra un `<dialog>` modal según `open`, con salida animada y clic fuera de respaldo. `step`: qué enseña. */
function useModal(open: boolean, onRequestClose: () => void, step?: string) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  /** Quién tenía el foco al abrir: si el diálogo se desmonta sin `close()`, el navegador no restaura el foco solo. */
  const opener = useRef<HTMLElement | null>(open && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (open && !el.open) {
      if (opener.current === null && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
      el.showModal();
    } else if (!open) {
      opener.current = null;
      if (el.open) void closeTopLayer(el);
    }
    // Atrás puede cerrar el diálogo sin preguntar; si queda otra ficha debajo, se vuelve a abrir con ella.
  }, [open, step]);
  useEffect(
    () => () => {
      const back = opener.current;
      if (back === null || !back.isConnected) return;
      const active = document.activeElement;
      if (active === null || active === document.body) back.focus({ preventScroll: true });
    },
    [],
  );
  useEffect(() => (ref.current === null ? undefined : lightDismissFallback(ref.current, () => closeRef.current())), []);
  return ref;
}

/**
 * Esc cierra solo este diálogo: que el atajo de cerrar de la pantalla de debajo no lo reciba también. Va en `onKeyDown`
 * y no como escucha del `<dialog>`: así lo ven antes sus campos (una lista abierta, un texto a medias).
 */
function keepEscape(e: KeyboardEvent): void {
  if (e.key === 'Escape') e.stopPropagation();
}

// ── Sheet ───────────────────────────────────────────────────────────────────────────────

export interface SheetProps {
  open: boolean;
  /** Se llama al pedir cierre (×, Esc, tocar fuera; también Atrás si no hay `onBack`). El padre pone `open=false`. */
  onClose: () => void;
  /** Un paso atrás sin cerrar la hoja: enseña ‹ en la cabecera, y el gesto o el botón Atrás vienen aquí. */
  onBack?: () => void;
  /** Cambia cuando la misma hoja pasa a enseñar otra cosa (de una ficha a otra). */
  step?: string;
  title: ReactNode;
  /** `bottom` hoja inferior (compacta), `side` hoja lateral derecha, `full` pantalla completa, `auto` bottom < 600px y side encima. */
  variant?: 'bottom' | 'side' | 'full' | 'auto';
  /** Altura de la hoja inferior: 50 / 85 / 100dvh, o lo que mida lo que lleva dentro. */
  height?: 'half' | 'tall' | 'full' | 'auto';
  /** Hay cambios sin guardar: Esc/Atrás/fuera piden confirmación antes de cerrar. */
  dirty?: boolean;
  /** Lo que se pregunta entonces, cuando lo que se pierde no son «cambios sin guardar». */
  unsaved?: { title: string; body: string; discard: string; keep: string };
  /** Acción a la derecha de la barra superior, antes de la ×. */
  headerAction?: ReactNode;
  /** Un hueco en el sitio del título. Mientras lleva algo, el título solo se lee; si no caben, van en dos renglones. */
  slot?: (el: HTMLElement | null) => void;
  /** Pie fijo (acciones). */
  footer?: ReactNode;
  /** Tinte del tipo de movimiento (`var(--c-out-container)`): se mezcla con el fondo de la hoja. */
  tint?: string;
  /** Oculta el título visualmente (sigue siendo el nombre accesible). */
  hideTitle?: boolean;
  children?: ReactNode;
  className?: string;
}

/** Hoja sobre `<dialog>` + `showModal()`; entra con muelle, sale con fundido, guarda cambios sin guardar. */
export function Sheet({ open, onClose, onBack, step, title, variant = 'auto', height = 'tall', dirty = false, unsaved, headerAction, slot, footer, tint, hideTitle, children, className }: SheetProps) {
  const t = useT();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** Lo que se pidió con cambios sin guardar, a la espera de la respuesta. */
  const [pending, setPending] = useState<(() => void) | null>(null);
  const request = (leave: () => void) => {
    if (dirty) setPending(() => leave);
    else leave();
  };
  const ref = useModal(open, () => request(onClose), step);
  useEffect(() => {
    if (open) {
      setPending(null);
      requestAnimationFrame(() => enterFocus(ref.current?.querySelector('.ui-sheet__body'), titleRef.current));
    }
  }, [open]);
  useEffect(() => setPending(null), [step]);
  // La fila tocada se convierte en esta hoja: entonces la hoja no hace además su propia entrada.
  useEffect(() => {
    const el = ref.current;
    if (!open || !morphTo(el)) return;
    el?.setAttribute('data-morph', '');
    const timer = window.setTimeout(() => el?.removeAttribute('data-morph'), 700);
    return () => window.clearTimeout(timer);
  }, [open, ref]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cx('ui-sheet', `ui-sheet--${variant}`, `ui-sheet--h-${height}`, className)}
      style={tint === undefined ? undefined : ({ '--sheet-tint': tint } as CSSProperties)}
      onKeyDown={keepEscape}
      // React propaga `cancel` y `close` por su árbol: los de un diálogo abierto dentro de la hoja no son de la hoja.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        request(onBack !== undefined && isBackGesture() ? onBack : onClose);
      }}
      onClose={(e) => {
        if (!open || e.target !== e.currentTarget) return;
        // El navegador puede cerrar sin admitir un «espera»: con cambios sin guardar se vuelve a abrir para preguntar.
        if (dirty) {
          setPending((p) => p ?? onClose);
          e.currentTarget.showModal();
        } else onClose();
      }}
      {...htmlAttrs({ closedby: 'any' })}
    >
      <div className="ui-sheet__handle" aria-hidden="true" />
      <header className="ui-sheet__bar">
        {onBack === undefined ? null : (
          <button type="button" className="ui-iconbtn ui-iconbtn--ghost ui-sheet__back" aria-label={t('ui.back')} onClick={() => request(onBack)}>
            <ArrowLeft aria-hidden="true" />
          </button>
        )}
        <h1 id={titleId} ref={titleRef} tabIndex={-1} className={cx('ui-sheet__title', hideTitle === true && 'visually-hidden')}>
          {title}
        </h1>
        {slot === undefined ? null : <div className="ui-sheet__slot" ref={slot} />}
        {headerAction === undefined ? null : <div className="ui-sheet__action">{headerAction}</div>}
        <button type="button" className="ui-iconbtn ui-iconbtn--ghost ui-sheet__close" aria-label={t('ui.close')} onClick={() => request(onClose)}>
          <X aria-hidden="true" />
        </button>
      </header>
      <div className="ui-sheet__body">{children}</div>
      {footer === undefined ? null : <footer className="ui-sheet__footer">{footer}</footer>}
      {pending !== null ? (
        <div className="ui-sheet__guard" role="alertdialog" aria-labelledby={`${titleId}-g`} aria-describedby={`${titleId}-gd`}>
          <p id={`${titleId}-g`} className="ui-sheet__guard-title">
            {unsaved?.title ?? t('ui.unsaved.title')}
          </p>
          <p id={`${titleId}-gd`} className="ui-sheet__guard-body">
            {unsaved?.body ?? t('ui.unsaved.body')}
          </p>
          <div className="ui-sheet__guard-actions">
            <Button variant="danger" onClick={pending}>
              {unsaved?.discard ?? t('ui.unsaved.discard')}
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPending(null)}>
              {unsaved?.keep ?? t('ui.unsaved.keep')}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

// ── Dialog ──────────────────────────────────────────────────────────────────────────────

/** El botón de guardar de un formulario largo: siempre a la vista al pie de la hoja, sobre su mismo fondo. */
export function SheetSave({ children }: { children: ReactNode }) {
  return <div className="ui-sheet__save">{children}</div>;
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** `confirm` normal, `destructive` (el botón peligroso nunca enfocado por defecto), `info` solo cerrar. */
  variant?: 'confirm' | 'destructive' | 'info';
  /** Nombra la consecuencia: «¿Anular este movimiento?». */
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  /** Contenido extra (p. ej. un Field «Motivo (opcional)»). */
  children?: ReactNode;
  confirmLoading?: boolean;
}

/** Diálogo centrado de confirmación, máx. 28rem. */
export function Dialog({ open, onClose, variant = 'confirm', title, description, confirmLabel, cancelLabel, onConfirm, children, confirmLoading }: DialogProps) {
  const t = useT();
  const titleId = useId();
  const ref = useModal(open, onClose);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description === undefined ? undefined : `${titleId}-d`}
      className={cx('ui-dialog', `ui-dialog--${variant}`)}
      onKeyDown={keepEscape}
      onClose={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
      {...htmlAttrs({ closedby: 'any' })}
    >
      <h1 id={titleId} className="ui-dialog__title">
        {title}
      </h1>
      {description === undefined ? null : (
        <p id={`${titleId}-d`} className="ui-dialog__desc">
          {description}
        </p>
      )}
      {children === undefined ? null : <div className="ui-dialog__body">{children}</div>}
      <div className="ui-dialog__actions">
        {variant === 'info' ? (
          <Button variant="secondary" autoFocus onClick={onClose}>
            {cancelLabel ?? t('ui.close')}
          </Button>
        ) : (
          <>
            <Button variant="secondary" autoFocus={variant === 'destructive'} onClick={onClose}>
              {cancelLabel ?? t('ui.cancel')}
            </Button>
            <Button
              variant={variant === 'destructive' ? 'danger' : 'primary'}
              autoFocus={variant === 'confirm'}
              loading={confirmLoading === true}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </>
        )}
      </div>
    </dialog>
  );
}

// ── Popovers anclados ───────────────────────────────────────────────────────────────────

function useAnchorName(): string {
  return `--a${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

export interface InfoTipProps {
  /** Explicación breve. Las explicaciones van aquí, no en cajas de colores. */
  children: ReactNode;
  /** Nombre accesible del botón (por defecto «Más información»). */
  label?: string;
  /** `warn` tiñe el icono de aviso. */
  tone?: 'info' | 'warn';
  className?: string;
}

/** Icono de 16 px que abre un popover anclado con la explicación. */
export function InfoTip({ children, label, tone = 'info', className }: InfoTipProps) {
  const t = useT();
  const id = useId();
  const anchor = useAnchorName();
  return (
    <span className={cx('ui-infotip', `ui-infotip--${tone}`, className)}>
      <button
        type="button"
        className="ui-infotip__btn"
        aria-label={label ?? t('ui.info')}
        style={{ anchorName: anchor } as CSSProperties}
        popoverTarget={id}
      >
        <Info aria-hidden="true" />
      </button>
      <span id={id} role="tooltip" className="ui-pop ui-infotip__pop" style={{ positionAnchor: anchor } as CSSProperties} {...htmlAttrs({ popover: 'auto' })}>
        {children}
      </span>
    </span>
  );
}

export interface MenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** `danger` en tinta de salida (Anular). */
  tone?: 'default' | 'danger';
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuProps {
  /** Nombre accesible del disparador: «Más acciones de Compra de cemento». */
  label: string;
  items: readonly MenuItem[];
  /** Icono del disparador (por defecto ⋯). */
  icon?: LucideIcon;
  /** Disparador propio en lugar del IconButton (recibe los atributos a esparcir). */
  trigger?: (props: { [attr: string]: string | CSSProperties; style: CSSProperties }) => ReactNode;
  className?: string;
}

/** Menú de acciones en popover anclado; flechas para moverse, Esc para cerrar. Un ⋯ en la cabecera del teléfono se junta con los demás. */
export function Menu({ label, items, icon: Icon = Ellipsis, trigger, className }: MenuProps) {
  const id = useId();
  const anchor = useAnchorName();
  const popRef = useRef<HTMLDivElement>(null);
  const inBar = useInBarMenu(label, items, 0, trigger === undefined && Icon === Ellipsis);
  const triggerProps: Record<string, string> = { popoverTarget: id, 'aria-haspopup': 'menu' };
  const move = (dir: number) => {
    const buttons = Array.from(popRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + dir + buttons.length) % buttons.length]?.focus();
  };
  if (inBar) return null;
  return (
    <span className={cx('ui-menu', className)}>
      {trigger === undefined ? (
        <button type="button" className="ui-iconbtn ui-iconbtn--ghost" aria-label={label} title={label} style={{ anchorName: anchor } as CSSProperties} {...triggerProps}>
          <Icon aria-hidden="true" />
        </button>
      ) : (
        trigger({ ...triggerProps, 'aria-label': label, style: { anchorName: anchor } as CSSProperties })
      )}
      <div
        ref={popRef}
        id={id}
        role="menu"
        aria-label={label}
        className="ui-pop ui-menu__pop"
        style={{ positionAnchor: anchor } as CSSProperties}
        {...htmlAttrs({ popover: 'auto' })}
        onToggle={(e) => {
          if ((e as unknown as ToggleEvent).newState === 'open') requestAnimationFrame(() => move(1));
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            move(1);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            move(-1);
          }
        }}
      >
        {items.map((item) => {
          const ItemIcon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={cx('ui-menu__item', item.tone === 'danger' && 'ui-menu__item--danger')}
              onClick={() => {
                popRef.current?.hidePopover();
                item.onSelect();
              }}
            >
              {ItemIcon === undefined ? null : <ItemIcon aria-hidden="true" />}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </span>
  );
}
