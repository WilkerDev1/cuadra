// Lo que el acceso lee por su cuenta.
import { def, TX_ONE_TABLES } from '../../app/data/queryDefs';
import type { Id, Timestamp } from '../../core';
import { notedSince } from './logic/loan';

export const authDefs = {
  /** Lo anotado mientras el aparato estaba prestado. */
  noted: (ws: Id, since: Timestamp | undefined) => def(['auth.noted', ws, since], [...TX_ONE_TABLES, 'audit_log', 'settings', 'workspaces'], (c) => notedSince(c, ws, since!)),
};
