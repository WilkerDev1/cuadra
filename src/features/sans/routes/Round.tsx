import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useAsked } from '../../../app/data/useAsked';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Checkbox, Skeleton } from '../../../ui';
import '../sans.css';

/** Quien lo organiza marca quién puso en una ronda. */
export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const { sanId = '', round: raw = '' } = useParams();
  const n = Number(raw);
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { setTitle } = useSheet();
  const q = useCuadraQuery(queryDefs.san(ws, sanId));
  const setPaid = useCuadraMutation((c, i: { number: number; paid: boolean }) => c.sans.setPaid(sanId, { round: n, ...i }));
  const put = useAsked((number: number, paid: boolean) => setPaid.mutateAsync({ number, paid }), q.refetch);
  const san = q.data;
  const round = san?.board?.rounds[n - 1];
  const title = round === undefined ? null : t('sans.round.title', { n, date: formatShortDate(round.date, today) });
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);
  if (q.isError || (san !== undefined && round === undefined)) return <Banner tone="info">{t('sans.missing')}</Banner>;
  if (san === undefined || round === undefined) return <Skeleton rows={6} />;
  const labelOf = (i: number) => (san.turns[i - 1]!.mine ? t('sans.turn.you') : (san.turns[i - 1]!.name ?? t('sans.turn.number', { n: i })));
  const prior = n <= san.terms.priorRounds;
  const missing = new Set(round.missing);
  return (
    <div className="san-round">
      <header className="san-round__head">
        <p className="t-body-sm">{t('sans.round.takes', { name: labelOf(n) })}</p>
        <AmountText minor={round.collectedMinor} currency={currency} size="l" neutral animate />
        <p className="t-body-sm">{t('sans.round.of', { amount: money(san.board!.potMinor) })}</p>
      </header>
      {prior ? (
        <Banner tone="info">{t('sans.round.prior')}</Banner>
      ) : (
        <fieldset className="san-round__who" disabled={san.closedAt !== null}>
          <legend className="t-title">{t('sans.round.who')}</legend>
          {san.turns.map((m) => (
            <Checkbox key={m.number} label={labelOf(m.number)} {...(m.mine ? { description: t('sans.round.yours'), disabled: true } : m.name !== null ? { description: t('sans.turn.number', { n: m.number }) } : {})} checked={put.shown(m.number, !missing.has(m.number))} onChange={(paid) => void put.ask(m.number, paid)} />
          ))}
        </fieldset>
      )}
    </div>
  );
}
