import type { QueryClient } from '@tanstack/react-query';

/** Tope de espera: si una lectura tarda más, lo demás no se queda parado por ella. */
const PATIENCE_MS = 2_000;

/**
 * Espera a que las pantallas tengan sus datos. SQLite atiende de una en una: sin esto, registrar lo vencido al abrir
 * se pondría delante del saldo de Inicio. Con la caché vacía espera a la primera lectura.
 */
export function readsSettled(client: QueryClient, patience = PATIENCE_MS): Promise<void> {
  const cache = client.getQueryCache();
  const quiet = () => client.isFetching() === 0 && cache.getAll().some((q) => q.state.status !== 'pending');
  return new Promise((resolve) => {
    if (quiet()) {
      resolve();
      return;
    }
    const finish = () => {
      off();
      clearTimeout(limit);
      resolve();
    };
    const limit = setTimeout(finish, patience);
    const off = cache.subscribe(() => {
      if (quiet()) finish();
    });
  });
}
