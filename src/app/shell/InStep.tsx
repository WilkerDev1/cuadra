// Lo que se ve es la dirección en la que se está. React Router pinta al momento un cambio sin animar; si antes había uno
// animado esperando su turno, lo pinta después y tapa al nuevo: la dirección dice una pantalla y se ve la anterior. Pasa al
// tocar dos cosas seguidas, o «atrás» mientras algo se cierra. Aquí se nota y se vuelve a pintar la última.
import { useEffect } from 'react';
import { Outlet, useLocation, type DataRouter } from 'react-router';

export interface Painted {
  /** ¿Lo último que se pidió lleva animación? Entonces React Router ya guarda el turno. */
  animated: boolean;
  /** La dirección en la que está el router, por su clave. */
  latest: () => string | null;
  /** Se la dice otra vez a quien pinta, el proveedor. */
  again: () => void;
}

export const paintedBy = (): Painted => ({ animated: false, latest: () => null, again: () => undefined });

/** Apunta en `painted` lo último que pidió este router, para poder pintarlo otra vez. */
export function keepLatest(router: DataRouter, painted: Painted): DataRouter {
  const subscribe = router.subscribe.bind(router);
  painted.latest = () => router.state.location.key;
  router.subscribe = (fn) => {
    painted.again = () => fn(router.state, { deletedFetchers: [], newErrors: null, flushSync: false });
    return subscribe((state, opts) => {
      painted.animated = opts.viewTransitionOpts !== undefined;
      fn(state, opts);
    });
  };
  return router;
}

export function InStep({ painted }: { painted: Painted }) {
  const { key } = useLocation();
  useEffect(() => {
    if (!painted.animated && painted.latest() !== key) painted.again();
  }, [key, painted]);
  return <Outlet />;
}
