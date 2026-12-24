import { Money, monthRange, type EntityRef, type Id, type Minor } from '../../core';
import { formatPeriodParam, movementsHref, PARAM } from '../data/txFilterUrl';
import type { Scope } from './types';

/** Resuelve un destino del registro (relativo a su scope) a una ruta absoluta del router. */
export function resolveTo(scope: Scope, to: string, wsId: string | undefined): string {
  const base = scope === 'workspace' ? `/e/${wsId ?? ''}` : '';
  if (to === '') return base === '' ? '/' : base;
  return `${base}/${to}`;
}

/** El `href` real de una ruta (el router usa la almohadilla): para enlaces que no son `<Link>`. */
export function hrefOf(path: string): string {
  return `#${path}`;
}

/** La lista de Impuestos donde se pone lo que le falta a un mes, una cosa cada vez. */
export const taxFixPath = (ws: Id, month: string): string =>
  `/e/${ws}/impuestos/arreglar?${new URLSearchParams({ [PARAM.period]: formatPeriodParam(monthRange(month)) }).toString()}`;

/** Pagar una tarjeta es una transferencia hacia ella, con el monto ya puesto. */
export const payCardPath = (wsId: Id, accountId: Id, minor: Minor, minorDigits: number): string =>
  resolveTo('workspace', `transferencia?hacia=${accountId}&monto=${Money.toDecimalString(minor, minorDigits)}`, wsId);

/**
 * A dónde lleva una cosa de la libreta. Es el único sitio que conoce la ruta de cada una, y su `switch` no tiene
 * `default`: una nueva sin ruta no compila. Las pantallas que faltan usan estos mismos nombres al registrarse; mientras
 * no existan, `links.test.ts` las lista como pendientes.
 */
export function hrefFor(ref: EntityRef, wsId: Id): string {
  const to = (path: string) => resolveTo('workspace', path, wsId);
  const id = encodeURIComponent(ref.id);
  switch (ref.type) {
    case 'movement':
      return to(`movimientos/${id}`);
    case 'batch':
      return to(`lotes/${id}`);
    case 'account':
      return to(`cuentas/${id}`);
    case 'contact':
      return to(`personas/${id}`);
    case 'category':
      return movementsHref(wsId, { fields: [{ fieldId: ref.fieldId, op: 'any_of', optionIds: [ref.id] }] });
    case 'debt':
      return to(`deudas/${id}`);
    case 'invoice':
      return to(`facturas/${id}`);
    case 'schedule':
      return to(`fijos/${id}${ref.dueDate === undefined ? '' : `?fecha=${ref.dueDate}`}`);
    case 'statement':
      return to(`conciliaciones/${id}`);
    case 'goal':
      return to(`apartados/${id}`);
    case 'closing':
      return to(`cierres/${id}`);
    case 'count':
      return to(`arqueos/${id}`);
    case 'journal':
      return to(`asientos/${id}`);
    case 'ledger_account':
      return to(`mayor/${id}`);
    case 'view':
      return to(`informes/${id}`);
    case 'tax_month':
      return to(`impuestos?${new URLSearchParams({ [PARAM.period]: formatPeriodParam(monthRange(ref.id)) }).toString()}`);
    case 'signal':
      return to(`senales/${id}`);
  }
}
