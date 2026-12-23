// Por qué una fecha no se puede anotar todavía. Lo dicen Por venir y Pendientes con las mismas palabras.
import { DomainError, type ErrorCode } from '../../core';
import type { TFunction } from '../../i18n';
import { errorMessage } from './errorMessage';

export const blockText = (t: TFunction, code: string): string =>
  code === 'paused' || code === 'debt_overpaid' ? t(`upcoming.block.${code}`) : errorMessage(new DomainError(code as ErrorCode), t);
