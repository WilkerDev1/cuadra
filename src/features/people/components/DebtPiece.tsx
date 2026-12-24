// Una deuda con sitio de sobra: lo que falta, cuánto va pagado, su cuenta línea a línea y el siguiente paso.
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { thingMark } from '../../../app/registry/marks';
import { useToday } from '../../../app/state/day';
import type { DebtStatus } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, LeafRows, Meter, Piece, TintMark } from '../../../ui';
import { debtLineLabel, debtStanding, debtWhen } from '../logic/people';
import { sideWord, usePlace } from '../use';

/** Lo último de su cuenta; lo demás está en su ficha. */
const LINES = 3;

export function DebtPiece({ d }: { d: DebtStatus }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const { go, open } = usePlace();
  const lines = useCuadraQuery(queryDefs.debt(ws, d.id)).data?.entries.filter((e) => !e.voided).slice(-LINES);
  const { icon, tint } = thingMark('debt');
  const left = Math.max(d.balanceMinor, 0);
  const { href, onOpen } = open(`deudas/${d.id}`);
  return (
    <Piece
      tint={tint}
      mark={<TintMark tint={tint} icon={icon} />}
      name={d.name}
      href={href}
      onOpen={onOpen}
      amount={<AmountText minor={left} currency={currency} size="m" neutral animate />}
      of={sideWord(d.side)}
      meta={[debtWhen(d, today, t, money)].filter((x) => x !== '')}
      warn={debtStanding(d) === 'overdue'}
      drawing={
        <div className="ui-piece__page">
          <LeafRows
            label={t('debts.lines', { name: d.name })}
            rows={(lines ?? []).map((e) => ({
              id: e.id,
              title: debtLineLabel(e, t),
              meta: formatShortDate(e.date, today),
              amount: <AmountText minor={e.kind === 'payment' ? -e.amountMinor : e.amountMinor} currency={currency} neutral />,
              ...(e.transactionId === null ? {} : open(`movimientos/${e.transactionId}`)),
            }))}
            // Mientras llega, los renglones en blanco: la pieza no cambia de tamaño al llenarse.
            blank={LINES - (lines?.length ?? 0)}
          />
        </div>
      }
      actions={
        left === 0 ? null : (
          <Button size="sm" variant="secondary" aria-label={t(d.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: d.name })} onClick={() => go(`personas/cobrar?deuda=${d.id}`)}>
            {t(d.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
          </Button>
        )
      }
    >
      {d.paidMinor === 0 || d.chargedMinor === 0 ? null : (
        <Meter label={t(d.side === 'owed' ? 'debts.collected' : 'debts.paid')} value={d.paidMinor / d.chargedMinor} detail={t('contacts.limit.used', { amount: money(d.paidMinor), limit: money(d.chargedMinor) })} />
      )}
    </Piece>
  );
}
