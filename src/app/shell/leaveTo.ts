// Salir de una ficha hacia otra página (`leaveTo`) son dos pasos: volver a la de detrás y abrir la nueva. La segunda la
// abre el marco, que sigue montado, cuando la vuelta ya se ha pintado: pedirla antes deja la dirección en una pantalla y
// lo que se ve en otra.
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

let pending: { from: string; page: string; replace: boolean } | null = null;

export function openAfterLeaving(from: string, page: string, replace: boolean): void {
  pending = { from, page, replace };
}

export function useArrival(): void {
  const navigate = useNavigate();
  const { key } = useLocation();
  useEffect(() => {
    if (pending === null || pending.from === key) return;
    const { page, replace } = pending;
    pending = null;
    void navigate(page, { replace });
  }, [key, navigate]);
}
