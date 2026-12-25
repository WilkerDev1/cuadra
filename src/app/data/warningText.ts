// Cómo se dice un aviso suave. Lo usan el formulario y lo que una IA deja en propuesta: la misma frase.
import type { Account, Warning } from '../../core';
import type { TFunction } from '../../i18n';
import { formatDate } from '../../i18n/format';

/** `t`: la de `capture`. */
export function warningText(w: Warning, t: TFunction, ctx: { accounts: readonly Account[]; money: (minor: number) => string }): string | null {
  switch (w.code) {
    case 'zero_amount':
      return null; // el visor ya pide el monto
    case 'possible_duplicate':
      return t('warn.duplicate', { seq: String(w.seq).padStart(4, '0') });
    case 'negative_balance': {
      const name = ctx.accounts.find((a) => a.id === w.accountId)?.name ?? '';
      return t('warn.negative', { account: name, amount: ctx.money(w.balanceAfterMinor) });
    }
    case 'far_date':
      return w.days > 0 ? t('warn.future', { n: w.days }) : t('warn.past', { n: -w.days });
    case 'before_opening':
      return t('warn.beforeOpening', { date: formatDate(w.openingDate) });
    default:
      return t(`errors.warning.${w.code}`);
  }
}
