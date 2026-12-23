// Las veces que se contó o se concilió una cuenta, cada una con su ficha.
import { useMemo } from 'react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { entityIcon } from '../../../app/registry/entities';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, List, ListItem } from '../../../ui';
import { checksOf, type Check } from '../logic/accounts';

export function useChecks(accountId: Id): Check[] | undefined {
  const ws = useWorkspaceId();
  const counts = useCuadraQuery(queryDefs.cashCounts(ws, accountId)).data;
  const statements = useCuadraQuery(queryDefs.statements(ws, accountId)).data;
  return useMemo(() => (counts === undefined || statements === undefined ? undefined : checksOf(counts, statements)), [counts, statements]);
}

export function CheckList({ checks, label }: { checks: readonly Check[]; label: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  return (
    <List label={label}>
      {checks.map((c) => {
        const to = hrefFor({ type: c.kind, id: c.id }, ws);
        return (
          <div role="listitem" key={c.id}>
            <ListItem
              icon={entityIcon(c.kind === 'count' ? 'count' : 'reconciliation')}
              title={t(`accounts.check.${c.kind}`)}
              meta={
                <>
                  {t(c.kind === 'count' ? 'accounts.check.on' : 'accounts.check.through', { date: formatShortDate(c.date, today) })}
                  {' · '}
                  <span className={c.warn ? 'acc-warn' : undefined}>{t(`accounts.check.${c.outcome}`, { amount: money(Math.abs(c.differenceMinor)) })}</span>
                </>
              }
              trailing={<AmountText minor={c.amountMinor} currency={currency} neutral />}
              href={hrefOf(to)}
              onOpen={() => go(to)}
            />
          </div>
        );
      })}
    </List>
  );
}
