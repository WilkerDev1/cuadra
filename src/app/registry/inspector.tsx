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
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { Dialog, IconButton, morphTo, Sheet } from '../../ui';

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
  footer?: ReactNode;
  children?: ReactNode;
}

/** Contenido del inspector: portal al panel fijo si hay sitio; hoja en caso contrario. */
export function InspectorPanel({ title, onClose, onBack, step, dirty = false, height = 'tall', headerAction, footer, children }: InspectorPanelProps) {
  const { mode, target, claim } = useContext(InspectorContext);
  const inspector = mode === 'inspector' && target !== null;

  useEffect(() => (inspector ? claim() : undefined), [inspector, claim]);

  // Ancho amplio, pero el panel fijo aún no está montado (primer render): esperar en lugar de parpadear como hoja.
  if (mode === 'inspector' && target === null) return null;
  if (!inspector) {
    return (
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
        {...(footer === undefined ? {} : { footer })}
      >
        {children}
      </Sheet>
    );
  }
  return createPortal(
    <InspectorFrame title={title} onClose={onClose} {...(onBack === undefined ? {} : { onBack })} dirty={dirty} headerAction={headerAction} footer={footer}>
      {children}
    </InspectorFrame>,
    target,
  );
}

function InspectorFrame({ title, onClose, onBack, dirty, headerAction, footer, children }: InspectorPanelProps) {
  const t = useT();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  /** Lo que se pidió con cambios sin guardar, a la espera de la respuesta. */
  const [pending, setPending] = useState<(() => void) | null>(null);
  const panel = useRef<HTMLElement>(null);
  // La fila tocada se convierte en el panel.
  useLayoutEffect(() => void morphTo(panel.current), []);

  // Al abrir, el foco pasa al título (como en las hojas); al cerrar vuelve a donde estaba.
  // El panel se hace visible un instante después de montarse (la columna se abre al reclamarla): se enfoca en el
  // fotograma siguiente, cuando el título ya se puede enfocar.
  useEffect(() => {
    const previous = document.activeElement;
    // Como en las hojas: si hay algo que rellenar ya (`autoFocus`), eso, y lo que ya tomó el foco dentro se lo queda.
    // Llevárselo al título dejaría lo que se teclea suelto, y la «e» de un comprobante es un atajo.
    const frame = requestAnimationFrame(() => {
      const el = panel.current;
      if (el?.querySelector('.inspector__body')?.contains(document.activeElement) === true) return;
      (el?.querySelector<HTMLElement>('[data-autofocus]') ?? titleRef.current)?.focus({ preventScroll: true });
    });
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
  const leave = useRef(() => {});
  leave.current = () => request(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement === document.body && document.querySelector('dialog:modal') === null) leave.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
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
