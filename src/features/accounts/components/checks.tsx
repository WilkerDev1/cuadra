// Las veces que se contó o se concilió una cuenta, cada una con su ficha.
import { useMemo } from 'react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { entityIcon, entityPath } from '../../../app/registry/entities';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { AccountWithBalance, Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, List, ListItem } from '../../../ui';
import { checkOf, checksOf, type Check } from '../logic/accounts';

/** Conciliar se ofrece cuando exista `conciliaciones/:id`; hasta entonces no hay botón, ni aviso de retraso. */
export const reconciles = (ws: Id): boolean => entityPath(ws, 'reconciliation', 'x') !== null;
export const checkPath = (ws: Id, account: Pick<AccountWithBalance, 'id' | 'type'>): string | null =>
  checkOf(account.type) === 'count' ? `/e/${ws}/cuentas/${account.id}/contar` : reconciles(ws) ? `/e/${ws}/cuentas/${account.id}/conciliar` : null;

export function useChecks(accountId: Id): Check[] | undefined {
  const ws = useWorkspaceId();
  const counts = useCuadraQuery(queryDefs.cashCounts(ws, accountId)).data;
  const statements = useCuadraQuery(queryDefs.statements(ws, accountId)).data;
  return useMemo(() => (counts === undefined || statements === undefined ? undefined : checksOf(counts, statements)), [counts, statements]);
}

export function CheckList({ checks, card = false, label }: { checks: readonly Check[]; card?: boolean; label: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  return (
    <List label={label}>
      {checks.map((c) => {
        const kind = c.kind === 'count' ? 'count' : 'reconciliation';
        const to = entityPath(ws, kind, c.id);
        // En una tarjeta el saldo del banco es deuda: en positivo y dicho, como en la conciliación.
        const owed = card && c.kind === 'statement' && c.amountMinor < 0;
        return (
          <div role="listitem" key={c.id}>
            <ListItem
              icon={entityIcon(kind)}
              title={t(`accounts.check.${c.kind}`)}
              meta={
                <>
                  {t(c.kind === 'count' ? 'accounts.check.on' : 'accounts.check.through', { date: formatShortDate(c.date, today) })}
                  {' · '}
                  <span className={c.warn ? 'acc-warn' : undefined}>{t(`accounts.check.${c.outcome}`, { amount: money(Math.abs(c.differenceMinor)) })}</span>
                  {owed ? ` · ${t('reconciliation.done.owed')}` : null}
                </>
              }
              trailing={<AmountText minor={owed ? -c.amountMinor : c.amountMinor} currency={currency} neutral />}
              {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
            />
          </div>
        );
      })}
    </List>
  );
}
