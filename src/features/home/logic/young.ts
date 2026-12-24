// Cuándo un libro acaba de empezar: con tres movimientos, las gráficas y las comparaciones no dicen nada, y lo poco que hay
// se enseña entero.
import type { TransactionRow } from '../../../core';
import { FEW } from '../../../ui';
import { RECENT } from './period';

/** Una transferencia trae sus dos lados: cuenta una vez. Y el saldo inicial no es algo que haya pasado. */
export const firstRows = (recent: readonly TransactionRow[]): TransactionRow[] => recent.filter((r) => r.kind !== 'opening' && (r.kind !== 'transfer' || r.direction === 'out'));

/** `recent` llega cortado: si viene lleno, puede haber más de los que se ven. */
export const isYoung = (recent: readonly TransactionRow[]): boolean => recent.length < RECENT && firstRows(recent).length <= FEW;
