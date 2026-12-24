// Ranura del inspector (DESIGN §5). A partir de 1280 px el detalle va en un panel fijo de 380 px a la derecha
// (no modal); en anchos menores, el mismo contenido sale como hoja (inferior en móvil, lateral desde 600 px).
//
// Las rutas con `presentation: 'sheet'` ya van aquí sin hacer nada (las envuelve el shell). Una feature que quiera
// mostrar detalle SIN cambiar de ruta (por ejemplo, al seleccionar una fila) renderiza el panel mientras esté seleccionado:
//
//   {selected !== null && (
//     <InspectorPanel title={t('ledger.detail')} onClose={() => setSelected(null)}>
//       <TransactionDetail id={selected} />
//     </InspectorPanel>
//   )}
import { ArrowLeft, X } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { Dialog, enterFocus, IconButton, morphTo, Sheet } from '../../ui';

export interface InspectorContextValue {
  mode: 'sheet' | 'inspector';
  /** Elemento del shell donde se pinta el panel cuando `mode === 'inspector'`. */
  target: HTMLElement | null;
  /** Reserva la columna del inspector mientras haya un panel; devuelve la función que la libera. */
  claim(): () => void;
  /** La ruta de la ficha que hay encima de la página, o `null`. La página no la ve en su propia dirección (`PageAt`). */
  open: string | null;
}

export const InspectorContext = createContext<InspectorContextValue>({
  mode: 'sheet',
  target: null,
  claim: () => () => undefined,
  open: null,
});

/** La ficha abierta sobre la página, para señalar su fila: `/e/…/movimientos/…`. Solo con el panel al lado. */
export function useOpenDetail(): string | null {
  const { mode, open } = useContext(InspectorContext);
  return mode === 'inspector' ? open : null;
}

export interface InspectorPanelProps {
  title: ReactNode;
  /** Se llama al pedir cierre (×, Esc en hoja, tocar fuera). El que lo monta debe dejar de renderizarlo. */
  onClose: () => void;
  /** Un paso atrás dentro del panel: enseña ‹ en la cabecera, y el gesto o el botón Atrás vienen aquí. */
  onBack?: () => void;
  /** Cambia cuando el mismo panel pasa a enseñar otra cosa (de una ficha a otra). */
  step?: string;
  /** Cambios sin guardar: cerrar pide confirmación. */
  dirty?: boolean;
  /** Altura de la hoja inferior en móvil. Por defecto `tall`. */
  height?: 'half' | 'tall' | 'full';
  headerAction?: ReactNode;
  /** Un hueco en el sitio del título (`SheetBar`). */
  slot?: (el: HTMLElement | null) => void;
  footer?: ReactNode;
  children?: ReactNode;
}

/**
 * Lo que enseña el sitio del panel cuando no hay ninguna ficha abierta: lo que toca hoy, no un hueco. La página lo pinta y
 * se aparta solo al abrir una ficha, así que la lista no cambia de ancho. Donde la ficha es una hoja (< 1280 px) no sale:
 * lo que diga tiene que estar también en la página, o ir en ella misma (`inline`), con la clase que se le dé.
 */
/** `fit`: el panel mide lo que lleva dentro. Para lo que son unas pocas filas, que a toda altura serían una losa vacía. */
export function RestPanel({ title, inline, fit = false, children }: { title: string; inline?: string; fit?: boolean; children: ReactNode }) {
  const { mode, target, claim, open } = useContext(InspectorContext);
  const titleId = useId();
  const fits = mode === 'inspector' && target !== null;
  useEffect(() => (fits ? claim() : undefined), [fits, claim]);
  if (!fits) return mode === 'inspector' || inline === undefined ? null : <section className={inline} aria-labelledby={titleId}><h2 id={titleId} className="t-title-lg">{title}</h2>{children}</section>;
  return createPortal(
    <section className={fit ? 'inspector__panel inspector__rest inspector__rest--fit' : 'inspector__panel inspector__rest'} aria-labelledby={titleId} hidden={open !== null}>
      <header className="inspector__bar">
        <h2 id={titleId} className="inspector__title">{title}</h2>
      </header>
      <div className="inspector__body">{children}</div>
    </section>,
    target,
  );
}

/** Un nodo suelto que cambia de sitio en el documento con lo que lleva dentro. */
function looseNode(): HTMLElement {
  const node = document.createElement('div');
  node.className = 'inspector__loose';
  return node;
}
/** Solo al cambiar de marco: volver a colgarlo en cada repintado le quitaría el foco al campo que se está escribiendo. */
const Seat = ({ node }: { node: HTMLElement }) => <div className="inspector__loose" ref={(el) => (node.parentNode === el ? undefined : el?.append(node))} />;

/**
 * Contenido del inspector: portal al panel fijo si hay sitio; hoja en caso contrario. El contenido vive en su propio nodo y
 * solo cambia de marco: estrechar la ventana o subir el zoom a mitad de un formulario no borra lo escrito.
 */
export function InspectorPanel({ title, onClose, onBack, step, dirty = false, height = 'tall', headerAction, slot, footer, children }: InspectorPanelProps) {
  const { mode, target, claim } = useContext(InspectorContext);
  const inspector = mode === 'inspector' && target !== null;
  const [node] = useState(looseNode);
  /** Pedir el cierre del panel fijo, con su pregunta si hay cambios. */
  const leave = useRef<(() => void) | null>(null);
  // El contenido no cuelga del marco en el árbol de React: Esc se atiende aquí como lo haría cada uno.
  const onEscape = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (!inspector) e.stopPropagation();
    else if (!e.defaultPrevented) leave.current?.();
  };
  const content = createPortal(<div className="inspector__loose" onKeyDown={onEscape}>{children}</div>, node);

  useEffect(() => (inspector ? claim() : undefined), [inspector, claim]);

  // Ancho amplio, pero el panel fijo aún no está montado (primer render): esperar en lugar de parpadear como hoja.
  if (mode === 'inspector' && target === null) return null;
  // El marco va antes: cuando el contenido se monta y pide el foco, su nodo ya está en el documento.
  if (!inspector) {
    return (
      <>
        <Sheet
          open
          onClose={onClose}
          title={title}
          variant="auto"
          height={height}
          dirty={dirty}
          {...(onBack === undefined ? {} : { onBack })}
          {...(step === undefined ? {} : { step })}
          {...(headerAction === undefined ? {} : { headerAction })}
          {...(slot === undefined ? {} : { slot })}
          {...(footer === undefined ? {} : { footer })}
        >
          <Seat node={node} />
        </Sheet>
        {content}
      </>
    );
  }
  return (
    <>
      {createPortal(
        <InspectorFrame title={title} onClose={onClose} {...(onBack === undefined ? {} : { onBack })} dirty={dirty} headerAction={headerAction} {...(slot === undefined ? {} : { slot })} footer={footer} leave={leave}>
          <Seat node={node} />
        </InspectorFrame>,
        target,
      )}
      {content}
    </>
  );
}

function InspectorFrame({ title, onClose, onBack, dirty, headerAction, slot, footer, leave, children }: InspectorPanelProps & { leave: RefObject<(() => void) | null> }) {
  const t = useT();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** Lo que se pidió con cambios sin guardar, a la espera de la respuesta. */
  const [pending, setPending] = useState<(() => void) | null>(null);
  const panel = useRef<HTMLElement>(null);
  // La fila tocada se convierte en el panel.
  useLayoutEffect(() => void morphTo(panel.current), []);

  // Al abrir, el foco entra como en las hojas; al cerrar vuelve a donde estaba.
  // El panel se hace visible un instante después de montarse (la columna se abre al reclamarla): se enfoca en el
  // fotograma siguiente, cuando el título ya se puede enfocar.
  useEffect(() => {
    const previous = document.activeElement;
    const frame = requestAnimationFrame(() => enterFocus(panel.current?.querySelector('.inspector__body'), titleRef.current));
    return () => {
      cancelAnimationFrame(frame);
      const free = document.activeElement === null || document.activeElement === document.body;
      if (free && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const request = (leave: () => void) => {
    if (dirty === true) setPending(() => leave);
    else leave();
  };
  // Sin el foco en ninguna parte (recién abierto, o se fue lo que lo tenía), Esc también cierra el panel.
  leave.current = () => request(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement === document.body && document.querySelector('dialog:modal') === null) leave.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leave]);
  return (
    <section
      ref={panel}
      className="inspector__panel"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) request(onClose);
      }}
    >
      <header className="inspector__bar">
        {onBack === undefined ? null : <IconButton label={t('ui.back')} icon={ArrowLeft} onClick={() => request(onBack)} />}
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="inspector__title">
          {title}
        </h2>
        {slot === undefined ? null : <div className="inspector__slot" ref={slot} />}
        {headerAction}
        <IconButton label={t('common.inspector.close')} icon={X} onClick={() => request(onClose)} />
      </header>
      <div className="inspector__body">{children}</div>
      {footer === undefined ? null : <footer className="inspector__footer">{footer}</footer>}
      <Dialog
        open={pending !== null}
        variant="destructive"
        title={t('ui.unsaved.title')}
        description={t('ui.unsaved.body')}
        confirmLabel={t('ui.unsaved.discard')}
        cancelLabel={t('ui.unsaved.keep')}
        onClose={() => setPending(null)}
        onConfirm={() => {
          setPending(null);
          pending?.();
        }}
      />
    </section>
  );
}
