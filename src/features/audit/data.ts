// Lo que Historial lee: solo el historial.
import type { PagedQueryDef } from '../../app/data/useCuadraQuery';
import type { AuditEntry, Cuadra, Id, Page } from '../../core';

export const auditDefs = {
  history: (ws: Id, query: NonNullable<Parameters<Cuadra['audit']['list']>[1]>, limit: number): PagedQueryDef<Page<AuditEntry>> => ({
    key: ['audit.infinite', ws, query],
    tables: ['audit_log'],
    fn: (c, cursor) => c.audit.list(ws, { ...query, limit, ...(cursor === undefined ? {} : { cursor }) }),
  }),
};
