// En qué orden sale la lista. Por fecha va en días; por lo demás, seguida. En la dirección, `orden=mayor`.
import type { TxSort } from '../../../core';

export const ORDERS = {
  recientes: { by: 'date', dir: 'desc' },
  antiguos: { by: 'date', dir: 'asc' },
  mayor: { by: 'amount', dir: 'desc' },
  menor: { by: 'amount', dir: 'asc' },
  anotados: { by: 'recorded_at', dir: 'desc' },
} as const satisfies Record<string, TxSort>;
export type Order = keyof typeof ORDERS;

export const parseOrder = (value: string | null): Order => (value !== null && Object.hasOwn(ORDERS, value) ? (value as Order) : 'recientes');
export const byDays = (order: Order): boolean => ORDERS[order].by === 'date';
