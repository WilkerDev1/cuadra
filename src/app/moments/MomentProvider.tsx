// Conecta el escenario con la app: el libro que emite cambios, la región que lee el lector de pantalla y los avisos.
import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { announce } from '../../ui';
import { systemClock, type Id } from '../../core';
import { t } from '../../i18n';
import { useCuadra } from '../data/CuadraProvider';
import { useUiStore } from '../state/uiStore';
import { momentOf, type Moment, type MomentKind } from './momentOf';
import { createStage, type ClaimOptions } from './stage';

let region: HTMLElement | null = null;

const stage = createStage({
  announce: (m) => announce(t(m.announce, m.params), region),
  toast: (m) => void useUiStore.getState().pushToast({ message: m.announce, params: { ...m.params } }),
  today: () => systemClock.today(),
  after: (ms, fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
});

/** Va una vez, en la raíz: escucha el libro y tiene la región viva de los momentos. */
export function MomentProvider({ children }: { children: ReactNode }) {
  const cuadra = useCuadra();
  useEffect(
    () =>
      cuadra.subscribe((event) => {
        const m = momentOf(event, stage.context());
        if (m !== null) stage.play(m);
      }),
    [cuadra],
  );
  return (
    <>
      {children}
      <p
        ref={(el) => {
          region = el;
        }}
        className="visually-hidden"
        aria-live="polite"
      />
    </>
  );
}

/**
 * Para lo que solo sabe la pantalla: importar, respaldar, verificar, un lote que cuadra al escribirlo. Se llama en el
 * mismo turno en que la pantalla enseña el resultado. `fallback`: qué aviso sale si la persona ya no está ahí.
 */
export function playMoment(m: Moment, fallback?: () => void): void {
  stage.play(m, fallback);
}

function useClaim(kind: MomentKind, accepts: (subjectId: Id | null) => boolean, opts?: ClaimOptions): Moment | null {
  const [me] = useState(() => ({ shown: null as Moment | null }));
  const found = useSyncExternalStore(
    stage.subscribe,
    useCallback(() => stage.open(kind, accepts, me), [kind, accepts, me]),
  );
  const spoken = opts?.spoken === true;
  // Antes de pintar: si otro llegó primero, este no llega a moverse.
  useLayoutEffect(() => {
    if (found !== null && stage.claim(found, me, { spoken })) me.shown = found;
  }, [found, me, spoken]);
  // Llega otro momento y este sigue a la vista: no se corta a la mitad.
  return found ?? (me.shown !== null && me.shown.kind === kind && accepts(me.shown.subjectId) ? me.shown : null);
}

/**
 * ¿Este elemento se mueve o ya está puesto? `play` una sola vez, en quien lo enseña primero; al volver a la pantalla,
 * `still`. Quien recibe `play` habla por el momento: el aviso no sale.
 */
export function useMoment(kind: MomentKind, subjectId: Id | null, opts?: ClaimOptions): 'play' | 'still' {
  const accepts = useCallback((id: Id | null) => id === subjectId, [subjectId]);
  return useClaim(kind, accepts, opts) === null ? 'still' : 'play';
}

/** Lo que tarda una fila en entrar, con margen. Después ya es una fila más. */
const ENTER_MS = 1000;

/**
 * Lo mismo para una lista: cuál de estas filas acaba de entrar, o `null`. Se olvida enseguida: una lista larga desmonta y
 * vuelve a montar sus filas al desplazarse, y la fila no debe entrar otra vez.
 */
export function useMomentIn(kind: MomentKind, ids: ReadonlySet<Id>): Id | null {
  const accepts = useCallback((id: Id | null) => id !== null && ids.has(id), [ids]);
  const id = useClaim(kind, accepts)?.subjectId ?? null;
  const [entered, setEntered] = useState<Id | null>(null);
  useEffect(() => {
    if (id === null) return;
    const timer = setTimeout(() => setEntered(id), ENTER_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return id === entered ? null : id;
}
