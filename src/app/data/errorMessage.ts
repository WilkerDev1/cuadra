// Mensaje legible de un error para avisos: los DomainError se traducen con `errors.<code>`; cualquier otro fallo
// (adaptador, red, bug) cae en un texto genérico que no enseña detalles técnicos.
import { isDomainError } from '../../core';
import { hasKey, type TFunction, type TranslateParams } from '../../i18n';
import { formatPeriod } from '../../i18n/format';
import { hrefFor } from '../registry/links';
import type { Toast } from '../state/uiStore';

export const UNKNOWN_ERROR_KEY = 'common.error.unknown';

function isMissing(key: string, translated: string): boolean {
  return translated === key || translated.startsWith('⟦');
}

function paramsOf(details: Record<string, unknown> | undefined): TranslateParams {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(details ?? {})) {
    if (typeof v === 'string' || typeof v === 'number') out[k] = k === 'month' && /^\d{4}-\d{2}$/.test(String(v)) ? formatPeriod(`${v}-01`, 'month') : v;
  }
  return out;
}

export function errorMessage(error: unknown, t: TFunction): string {
  if (isDomainError(error)) {
    // Un motivo concreto (`details.reason`) puede tener su propio texto: `errors.<code>.<reason>`.
    const reason = error.details?.['reason'];
    if (typeof reason === 'string' && hasKey(`errors.${error.code}.${reason}`)) {
      return t(`errors.${error.code}.${reason}`, paramsOf(error.details));
    }
    const key = `errors.${error.code}`;
    const translated = t(key, paramsOf(error.details));
    if (!isMissing(key, translated)) return translated;
  }
  return t(UNKNOWN_ERROR_KEY);
}

/** El aviso de un error y, cuando lo que lo impide es otro movimiento, el botón que lleva a él. */
export function errorToast(error: unknown, t: TFunction): Omit<Toast, 'id'> {
  const toast = { message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' as const };
  if (!isDomainError(error) || error.code !== 'movement_moved') return toast;
  const { workspaceId, transactionId } = error.details as { workspaceId: string; transactionId: string };
  return { ...toast, action: { label: 'ledger.lock.open.transaction', run: () => void (window.location.hash = hrefFor({ type: 'movement', id: transactionId }, workspaceId)) } };
}
