import { useEffect, useState } from 'react';
import { useT } from '../../../i18n';
import { ago } from '../logic';

const TICK_MS = 30_000;

/** «hace un momento», «hace 5 minutos», y se pone al día solo. */
export function useAgo(): (at: string) => string {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // Lo que llega entre dos vueltas del reloj es de ahora mismo.
  return (at) => ago(at, Math.max(now, Date.parse(at))) ?? t('connections.now');
}
