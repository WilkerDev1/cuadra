// Lo que el acceso lee por su cuenta.
import { def } from '../../app/data/queryDefs';
import type { Id, Timestamp } from '../../core';
import { notedSince } from './logic/loan';

export const authDefs = {
  /** Lo anotado mientras el aparato estaba prestado. */
  noted: (ws: Id, since: Timestamp | undefined) => def(['auth.noted', ws, since], ['transactions', 'audit_log'], (c) => notedSince(c, ws, since!)),
};
