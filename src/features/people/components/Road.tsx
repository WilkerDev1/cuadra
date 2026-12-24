// El camino a cero: todas las deudas con cuotas sobre la misma línea de meses. Cada barra va del día en que empezó al de la
// última cuota, con un tramo por cuota y llena hasta las pagadas.
import type { CSSProperties, ReactNode } from 'react';
import { useCurrency, useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { DebtPlan, IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, cx, tap } from '../../../ui';
import { countText, endText, nextText, roadScale, type RoadScale } from '../logic/debts';
import { sideWord, usePlace } from '../use';
import { WhoMark } from './WhoMark';

/** Con más, los tramos no se distinguen: la barra va lisa. */
const TICKED = 60;

/** Cómo quedaría una poniendo más en cada cuota. */
export interface RoadPreview {
  debtId: string;
  end: IsoDate;
  left: number;
}

const x = (n: number) => `${(n * 100).toFixed(2)}%`;

function Bar({ p, scale, preview }: { p: DebtPlan; scale: RoadScale; preview: RoadPreview | null }) {
  const end = preview?.end ?? p.end;
  const total = preview === null ? p.total : p.done + preview.left;
  const [from, to] = [scale.place(p.startDate), end === null ? 1 : scale.place(end)];
  // Sin última fecha no hay tramos que contar: si ya se pagó algo, se ve lo recorrido hasta hoy, y lo demás se pierde.
  const paid = total === null ? (p.done === 0 ? 0 : scale.today - from) / Math.max(to - from, 0.01) : p.done / total;
  return (
    <span className="ppl-road__track" aria-hidden="true">
      {preview === null || p.end === null ? null : <span className="ppl-road__was" style={{ insetInlineStart: x(from), inlineSize: x(scale.place(p.end) - from) }} />}
      <span
        className="ppl-road__bar"
        data-open={end === null || undefined}
        data-ticked={(total !== null && total <= TICKED) || undefined}
        style={{ insetInlineStart: x(from), inlineSize: x(to - from), '--n': total ?? 1, '--paid': x(paid), '--late': total === null ? '0%' : x(p.late / total) } as CSSProperties}
      />
      {end === null ? null : <b className="ppl-road__zero" style={{ insetInlineStart: x(to) }}>0</b>}
    </span>
  );
}

function Axis({ scale }: { scale: RoadScale }) {
  const t = useT();
  return (
    <div className="ppl-road__axis" aria-hidden="true">
      {scale.ticks.map((k) => <span key={k.at} style={{ insetInlineStart: x(k.at) }}>{k.label}</span>)}
      <strong style={{ insetInlineStart: x(scale.today) }}>{t('ui.date.today')}</strong>
    </div>
  );
}

export function Road({ plans, preview = null, opened = null, children }: { plans: readonly DebtPlan[]; preview?: RoadPreview | null; opened?: string | null; /** Lo de poner más. `bar`: la barra de una, en esta misma escala, para verla moverse sin subir a su fila. */ children?: (bar: (p: DebtPlan) => ReactNode) => ReactNode }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const { go, open } = usePlace();
  const scale = roadScale(plans, today);
  return (
    <div className="ppl-road" style={{ '--today': x(scale.today) } as CSSProperties}>
      <Axis scale={scale} />
      <ol aria-label={t('debts.plans')}>
        {plans.map((p) => {
          const { href, onOpen } = open(`deudas/${p.debtId}`);
          const next = nextText(p, today, t, money);
          return (
            <li key={p.debtId} data-row={p.debtId} className={cx('ppl-road__row', opened === p.debtId && 'is-open')}>
              <WhoMark contactId={p.contactId} name={p.name} />
              <a className="ppl-road__name" href={href} onClick={tap(onOpen)}>{p.name}</a>
              <span className="ppl-road__sum"><AmountText minor={p.balanceMinor} currency={currency} neutral /><small>{sideWord(p.side)}</small></span>
              <Button size="sm" aria-label={t(p.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: p.name })} onClick={() => go(`personas/cobrar?deuda=${p.debtId}`)}>{t(p.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}</Button>
              <Bar p={p} scale={scale} preview={preview?.debtId === p.debtId ? preview : null} />
              <span className="ppl-road__what">{countText(p, t)}{next === null ? null : <span data-late={p.late > 0 || undefined}>{next}</span>}</span>
              <span className="ppl-road__end" data-gap={p.why ?? undefined}>{endText(p, today, t, money)}</span>
            </li>
          );
        })}
      </ol>
      {children?.((p) => <Bar p={p} scale={scale} preview={preview} />)}
    </div>
  );
}

/** El de una sola, en su ficha. */
export function OwnRoad({ p, preview, children }: { p: DebtPlan; preview: RoadPreview | null; children?: ReactNode }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const scale = roadScale([p], today);
  const next = nextText(p, today, t, money);
  return (
    <div className="ppl-road ppl-road--own" style={{ '--today': x(scale.today) } as CSSProperties}>
      <Axis scale={scale} />
      <div className="ppl-road__row">
        <Bar p={p} scale={scale} preview={preview} />
        <span className="ppl-road__what">{countText(p, t)}{next === null ? null : <span data-late={p.late > 0 || undefined}>{next}</span>}</span>
        <span className="ppl-road__end" data-gap={p.why ?? undefined}>{endText(p, today, t, money)}</span>
      </div>
      {children}
    </div>
  );
}
