// La ficha de un conteo: lo que había, lo que decía el libro y, si se anotó algo, ese movimiento.
import { RotateCw } from 'lucide-react';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { entityIcon } from '../../../app/registry/entities';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { formatLongDay, getLocale } from '../../../i18n/format';
import { AmountText, Banner, Detail, DetailData, DetailSection, Skeleton, Stamp, type DetailRow } from '../../../ui';
import { outcomeOf } from '../logic/accounts';
import { pieceText } from '../logic/count';
import '../accounts.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { countId = '' } = useParams();
  const count = useCuadraQuery(queryDefs.cashCount(ws, countId));
  const around = useCuadraQuery(queryDefs.relations(ws, { type: 'count', id: countId }));
  const accounts = useAccounts({ includeArchived: true });
  const account = accounts.data?.find((a) => a.id === count.data?.accountId);
  // La hoja se llama como su cuenta; qué es lo dice la ficha.
  const name = account?.name;
  const { setTitle } = useSheet();
  useEffect(() => {
    if (name !== undefined) setTitle(name);
  }, [name, setTitle]);
  if (count.isError || (count.data !== undefined && count.data.workspaceId !== ws)) return <Banner tone="info">{t('cash.missing')}</Banner>;
  if (count.data === undefined || around.data === undefined || accounts.data === undefined) return <Skeleton rows={6} />;

  const c = count.data;
  const noted = around.data.related.find((r) => r.ref.type === 'movement');
  const outcome = outcomeOf(c);
  const Icon = entityIcon('count');
  const rows: DetailRow[] = [
    ...(account === undefined ? [] : [{ id: 'account', label: t('cash.data.account'), value: account.name, href: hrefOf(hrefFor({ type: 'account', id: account.id }, ws)) }]),
    // Al cerrar el día el libro se pone igual a lo contado: decirlo dos veces no añade nada.
    ...(outcome === 'matched' || outcome === 'sold' ? [] : [{ id: 'expected', label: t('cash.data.expected'), value: <AmountText minor={c.expectedMinor} currency={currency} neutral /> }]),
    ...(noted === undefined
      ? []
      : [{
          id: 'noted',
          label: t(noted.voided ? 'cash.data.notedVoided' : 'cash.data.noted'),
          value: noted.amountMinor === null ? noted.label : <AmountText minor={Math.abs(noted.amountMinor)} currency={currency} neutral voided={noted.voided} />,
          href: hrefOf(hrefFor(noted.ref, ws)),
        }]),
    ...(c.note === '' ? [] : [{ id: 'note', label: t('cash.note'), value: c.note }]),
    { id: 'at', label: t('cash.data.at'), value: <time dateTime={c.createdAt}>{new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(c.createdAt))}</time> },
  ];
  return (
    <Detail
      badge={<Icon aria-hidden="true" className="acc-badge" />}
      kind={t('cash.one')}
      title={t(`accounts.check.${outcome}`, { amount: money(Math.abs(c.differenceMinor)) })}
      amount={<AmountText minor={c.countedMinor} currency={currency} size="l" neutral />}
      {...(outcome === 'matched' ? { stamp: <Stamp /> } : {})}
      meta={formatLongDay(c.date, { year: true })}
      {...(account === undefined || account.archivedAt !== null ? {} : { actions: [{ id: 'again', label: t('cash.again'), icon: RotateCw, onSelect: () => go(`/e/${ws}/cuentas/${c.accountId}/contar`) }] })}
    >
      <DetailData rows={rows} />
      {c.breakdown === null || c.breakdown.length === 0 ? null : (
        <DetailSection title={t('cash.data.pieces')}>
          <DetailData
            label={t('cash.data.pieces')}
            rows={c.breakdown.map((p) => ({
              id: String(p.valueMinor),
              label: t('cash.data.quantity', { quantity: p.quantity, value: pieceText(p, currency, getLocale()) }),
              value: <AmountText minor={p.valueMinor * p.quantity} currency={currency} neutral />,
            }))}
          />
        </DetailSection>
      )}
    </Detail>
  );
}
