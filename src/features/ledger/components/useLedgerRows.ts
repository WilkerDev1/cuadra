import { useInfiniteTransactions } from '../../../app/data/hooks';
import type { TxFilter } from '../../../core';
import { ORDERS, type Order } from '../logic/order';

const PAGE = 200;

/** Las filas de Movimientos. Quien las pida, por aquí: con otro orden u otra página serían dos consultas, no una. */
export const useLedgerRows = (filter: TxFilter, order: Order) => useInfiniteTransactions(filter, { limit: PAGE, sort: ORDERS[order] });
