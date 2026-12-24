// Lo que se vio, dibujado: los dos repetidos lado a lado, el que se sale contra lo habitual, lo que era y lo que quedó.
// Tonos neutros: enseña, no acusa.
import type { CSSProperties } from 'react';
import type { Signal } from '../../../core';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, tap } from '../../../ui';
import { barWidths } from '../logic';

function Bars({ rows }: { rows: readonly { id: string; label: string; minor: number; width: number; main?: boolean; struck?: boolean }[] }) {
  const currency = useCurrency();
  return (
    <dl className="sig-bars">
      {rows.map((r) => (
        <div key={r.id} data-main={r.main === true || undefined}>
          <dt>{r.label}</dt>
          <dd>
            <span className="sig-bars__track" aria-hidden="true">
              <span style={{ '--w': r.width } as CSSProperties} />
            </span>
            {r.struck === true ? <s><AmountText minor={r.minor} currency={currency} neutral /></s> : <AmountText minor={r.minor} currency={currency} neutral />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Line({ from, to, gap }: { from: { label: string; date: string }; to: { label: string; date: string }; gap: string }) {
  const today = useToday();
  return (
    <ol className="sig-line">
      <li>
        <small>{from.label}</small>
        <b>{formatShortDate(from.date, today)}</b>
      </li>
      <li className="sig-line__gap">
        <span>{gap}</span>
      </li>
      <li>
        <small>{to.label}</small>
        <b>{formatShortDate(to.date, today)}</b>
      </li>
    </ol>
  );
}

function Pair({ s }: { s: Signal }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const currency = useCurrency();
  const f = s.facts;
  const side = (id: string, seq: number, date: string) => {
    const to = hrefFor({ type: 'movement', id }, ws);
    return (
      <a className="sig-pair__side ui-state" href={hrefOf(to)} onClick={tap(() => go(to))}>
        <span className="sig-pair__id">
          <small>{t('signals.seq', { seq })}</small>
          <b>{formatShortDate(date, today)}</b>
        </span>
        <AmountText minor={Number(f['amountMinor'])} currency={currency} neutral />
      </a>
    );
  };
  return (
    <div className="sig-pair">
      <div className="sig-pair__row">
        {side(String(f['otherId']), Number(f['otherSeq']), String(f['otherDate']))}
        <span className="sig-pair__eq" aria-hidden="true">
          =
        </span>
        {side(s.transactionId!, Number(f['seq']), s.date)}
      </div>
    </div>
  );
}

/** Días entre dos fechas `AAAA-MM-DD`. */
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export function Drawing({ s }: { s: Signal }) {
  const t = useT();
  const f = s.facts;
  const num = (k: string) => Number(f[k] ?? 0);
  switch (s.rule) {
    case 'unusual_amount': {
      const [usual, this_] = barWidths(num('usualMinor'), num('amountMinor'));
      return (
        <Bars
          rows={[
            { id: 'usual', label: t('signals.usual'), minor: num('usualMinor'), width: usual },
            { id: 'this', label: t('signals.this'), minor: num('amountMinor'), width: this_, main: true },
          ]}
        />
      );
    }
    case 'duplicate':
      return <Pair s={s} />;
    case 'lowered': {
      const [before, now] = barWidths(num('originalMinor'), num('amountMinor'));
      return (
        <Bars
          rows={[
            { id: 'before', label: t('signals.before'), minor: num('originalMinor'), width: before, struck: true },
            { id: 'now', label: t('signals.now'), minor: num('amountMinor'), width: now, main: true },
          ]}
        />
      );
    }
    case 'count_difference': {
      const [book, counted] = barWidths(num('expectedMinor'), num('countedMinor'));
      return (
        <Bars
          rows={[
            { id: 'book', label: t('signals.book'), minor: num('expectedMinor'), width: book },
            { id: 'counted', label: t('signals.counted'), minor: num('countedMinor'), width: counted, main: true },
          ]}
        />
      );
    }
    case 'late_void':
      return <Line from={{ label: t('signals.dated'), date: s.date }} to={{ label: t('signals.voided'), date: String(f['on']) }} gap={t('signals.days', { n: num('days') })} />;
    case 'backdated':
      return <Line from={{ label: t('signals.dated'), date: s.date }} to={{ label: t('signals.written'), date: String(f['on']) }} gap={t('signals.days', { n: num('days') })} />;
    case 'changed_after_count':
      // Anotado después: lo que cuenta es que su fecha era anterior al conteo. Cambiado: cuánto después del conteo.
      return f['change'] === 'add' ? (
        <Line from={{ label: t('signals.dated'), date: s.date }} to={{ label: t('signals.countedOn'), date: String(f['countDate']) }} gap={t('signals.days', { n: Math.max(0, days(s.date, String(f['countDate']))) })} />
      ) : (
        <Line
          from={{ label: t('signals.countedOn'), date: String(f['countDate']) }}
          to={{ label: t(`signals.change.${String(f['change'])}`), date: String(f['on']) }}
          gap={t('signals.days', { n: Math.max(0, days(String(f['countDate']), String(f['on']))) })}
        />
      );
  }
}
