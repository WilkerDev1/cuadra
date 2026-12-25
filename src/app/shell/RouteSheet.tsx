import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useLocation, useNavigate, type BlockerFunction } from 'react-router';
import { useT } from '../../i18n';
import { Dialog, enterFocus, Sheet } from '../../ui';
import { InspectorContext, InspectorPanel } from '../registry/inspector';
import { SheetContext, type SheetApi } from '../registry/sheet';
import { entryKey, type Trail } from '../registry/trail';
import type { RouteHandle } from '../registry/types';
import { elementScroller, find, locate, placeOf, remember, returnTo } from './placeMemory';
import { focusTitle, useDocumentTitle } from './useRouteEffects';
import { openAfterLeaving } from './leaveTo';

interface Meta {
  path: string;
  dirty: boolean;
  title: string | null;
}

/**
 * Hoja o inspector de las rutas `presentation: 'sheet'`: el shell pone el marco, el título, ‹ y ×. El marco es uno
 * mientras se va de ficha en ficha (persona → factura → cobro): solo se mueve el contenido, hacia dentro al avanzar y
 * hacia fuera al volver, y cada ficha recuerda su desplazamiento y su foco.
 */
export function RouteSheet({ trail, handle, main, children }: { trail: Trail; handle: RouteHandle | undefined; main: { current: HTMLElement | null }; children: ReactNode }) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname, key } = location;
  /** Cómo se recuerda esta ficha: su sitio y su foco. `key` es la del router, que es la que compara el bloqueador. */
  const entry = entryKey(location);
  const { mode } = useContext(InspectorContext);

  // Lo que dice cada ficha de sí misma. Una que ya se fue no puede tocar lo de la siguiente.
  const live = useRef(pathname);
  live.current = pathname;
  const [meta, setMeta] = useState<Meta>({ path: pathname, dirty: false, title: null });
  const { dirty, title } = meta.path === pathname ? meta : { dirty: false, title: null };
  // El bloqueador lee la referencia: `setDirty(false)` y salir en el mismo tic (guardar) no debe preguntar. Al salir de la
  // hoja entera se olvida: escondida, su pregunta no se vería y frenaría toda la app.
  const unsaved = useRef<string | null>(null);
  /** La entrada de la que ya se pidió salir: un segundo aviso del navegador no retrocede dos veces. */
  const leaving = useRef<string | null>(null);

  const [gone, setGone] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  const leave = useCallback(
    (whole: boolean) => {
      if (leaving.current === key) return;
      leaving.current = key;
      const steps = whole ? trail.below + (trail.linked ? 1 : 0) : trail.below > 0 || trail.linked ? 1 : 0;
      if (whole) unsaved.current = null;
      if (steps === 0) return void navigate(trail.bg, { replace: true });
      if (whole && !trail.linked) {
        // Enlace directo con fichas encima: se baja hasta la primera y se cambia por su lista, sin enseñarla.
        openAfterLeaving(key, trail.bg, true);
        setGone(true);
      }
      void navigate(-steps);
    },
    [key, navigate, trail],
  );
  const close = useCallback(() => leave(true), [leave]);
  const back = useCallback(() => leave(false), [leave]);
  const leaveTo = useCallback(
    (page: string) => {
      if (leaving.current === key) return;
      leaving.current = key;
      unsaved.current = null;
      // Con la página de detrás en el historial se vuelve a ella y la nueva va encima; si no, ocupa su sitio.
      const steps = trail.below + (trail.linked ? 1 : 0);
      if (steps === 0) return void navigate(page, { replace: true });
      openAfterLeaving(key, page, !trail.linked);
      setGone(true);
      void navigate(-steps);
    },
    [key, navigate, trail],
  );

  const api = useMemo<SheetApi>(() => {
    const patch = (part: Partial<Meta>) => {
      if (live.current === pathname) setMeta((m) => ({ ...(m.path === pathname ? m : { path: pathname, dirty: false, title: null }), ...part }));
    };
    return {
      depth: trail.below,
      mode,
      close,
      back,
      leaveTo,
      setDirty(value) {
        if (value) unsaved.current = pathname;
        else if (unsaved.current === pathname) unsaved.current = null;
        patch({ dirty: value });
      },
      setTitle: (value) => patch({ title: value }),
      slot,
    };
  }, [mode, close, back, leaveTo, pathname, trail.below, slot]);

  // Salir con cambios sin guardar por otro camino (barra lateral, cambio de espacio, Atrás del navegador) pregunta como
  // lo hace la ×. En las que guardan borrador (`keepsDraft`), también pedirle a la misma hoja otra cosa (?editar=…): lo
  // escrito era para lo anterior. Quien cambia de formulario llevándose el borrador lo dice antes con `setDirty(false)`.
  const keepsDraft = handle?.keepsDraft === true;
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      unsaved.current === currentLocation.pathname &&
      leaving.current !== currentLocation.key &&
      (currentLocation.pathname !== nextLocation.pathname || (keepsDraft && currentLocation.search !== nextLocation.search)),
    [keepsDraft],
  );
  const blocker = useBlocker(shouldBlock);
  const shownTitle = title ?? t(handle?.titleKey ?? 'common.sheet.default');
  // La página de detrás no cambia, pero la pestaña dice lo que está abierto («Nuevo movimiento · Cuadra»).
  useDocumentTitle(shownTitle);

  // Avanzar o volver entre fichas; sustituir una por otra (J y K en la lista) no se mueve hacia ningún lado.
  const steps = useRef({ entry, below: trail.below, way: 'none' as 'forward' | 'back' | 'none' });
  if (steps.current.entry !== entry) {
    const delta = trail.below - steps.current.below;
    steps.current = { entry, below: trail.below, way: delta > 0 ? 'forward' : delta < 0 ? 'back' : 'none' };
  }
  const { way } = steps.current;

  const content = useRef<HTMLDivElement>(null);
  const known = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = content.current;
    const body = el?.closest<HTMLElement>('.inspector__body, .ui-sheet__body');
    if (el === null || body === null || body === undefined) return;
    const scroller = elementScroller(body);
    const before = known.current;
    known.current = pathname;
    const place = placeOf(entry);
    let returning: ReturnType<typeof returnTo> | null = null;
    const focusTitle = () => enterFocus(el, body.parentElement?.querySelector<HTMLElement>('h1[tabindex], h2[tabindex]'));
    if (way === 'back' && place !== undefined) {
      returning = returnTo(place, el, scroller, { focus: true, onMissing: focusTitle });
      if (place.focus === null) focusTitle();
    } else if (before !== null && before !== pathname) {
      scroller.to(0);
      if (way !== 'none') focusTitle();
    }
    const onScroll = () => {
      if (returning?.done() !== false) remember(entry, { top: scroller.top() });
    };
    const onTouch = (e: Event) => {
      const focus = e.target instanceof Element ? locate(el, e.target) : null;
      if (focus !== null) remember(entry, { focus });
    };
    body.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('focusin', onTouch);
    el.addEventListener('click', onTouch, true);
    return () => {
      returning?.cancel();
      body.removeEventListener('scroll', onScroll);
      el.removeEventListener('focusin', onTouch);
      el.removeEventListener('click', onTouch, true);
    };
    // `mode`: al pasar de hoja a panel el contenido cambia de sitio en el documento.
  }, [entry, pathname, way, mode]);

  // Al cerrar, el foco vuelve a lo que abrió la hoja; si la lista se repintó entre tanto, a la misma fila.
  const opener = useRef<Element | null>(document.activeElement);
  const pageKey = useRef(trail.key);
  pageKey.current = trail.key;
  useEffect(
    () => () => {
      // Quien ya se fue a otra fila mientras se cerraba se queda en ella: la siguiente tecla es para esa.
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      const el = opener.current;
      if (el instanceof HTMLElement && el !== document.body && el.isConnected && el.checkVisibility()) {
        el.focus({ preventScroll: true });
        return;
      }
      if (main.current === null) return;
      const place = pageKey.current === null ? undefined : placeOf(pageKey.current);
      const row = place?.focus != null ? find(main.current, place.focus) : null;
      // Si ya no está lo que la abrió, al título: nunca se queda en ninguna parte.
      if (row === null || row === undefined) focusTitle(main.current);
      else row.focus({ preventScroll: true });
    },
    [main],
  );

  if (gone) return null;
  const body = (
    <div key={pathname} ref={content} className="sheet-step" data-way={way}>
      {children}
    </div>
  );
  const frame = { title: shownTitle, onClose: close, ...(trail.below > 0 ? { onBack: back } : {}), step: entry, dirty, slot: setSlot };
  return (
    <SheetContext.Provider value={api}>
      {handle?.presentation === 'task' ? (
        <Sheet open variant="full" {...frame}>
          {body}
        </Sheet>
      ) : (
        <InspectorPanel {...frame} height={handle?.sheetHeight ?? 'tall'}>
          {body}
        </InspectorPanel>
      )}
      <Dialog
        open={blocker.state === 'blocked'}
        variant="destructive"
        title={t('ui.unsaved.title')}
        description={t('ui.unsaved.body')}
        confirmLabel={t('ui.unsaved.discard')}
        cancelLabel={t('ui.unsaved.keep')}
        onClose={() => blocker.reset?.()}
        onConfirm={() => {
          leaving.current = key;
          blocker.proceed?.();
        }}
      />
    </SheetContext.Provider>
  );
}
