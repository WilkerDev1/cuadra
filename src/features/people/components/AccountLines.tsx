import type { ContactStatementLine, Currency, DebtLine, Id, IsoDate, Minor } from '../../../core';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, LeafRows, List, ListItem, type RowAction } from '../../../ui';
import { debtLineLabel, statementLabel } from '../logic/people';
import { usePlace } from '../use';

interface Line {
  key: string;
  title: string;
  meta: string;
  /** Baja la cuenta. */
  down: boolean;
  minor: Minor;
  leftMinor: Minor;
  voided?: boolean;
  /** Lo que la hizo: la factura, el movimiento o la deuda. */
  to: string | null;
  actions?: readonly RowAction[];
}

/** Lo que sube o baja la cuenta, con su signo. */
function Move({ minor, down, currency, voided = false }: { minor: Minor; down: boolean; currency: Currency; voided?: boolean }) {
  return (
    <span className="ppl-line" data-down={down || undefined}>
      <span aria-hidden="true">{down ? '−' : '+'}</span>
      <AmountText minor={minor} currency={currency} neutral voided={voided} />
    </span>
  );
}

/** Una cuenta línea a línea: qué, cuándo, cuánto subió o bajó y cuánto quedó. */
function Lines({ lines, currency, label }: { lines: readonly Line[]; currency: Currency; label: string }) {
  const t = useT();
  const money = useMoneyFormat();
  const { open } = usePlace();
  return (
    <List label={label}>
      {lines.map((l) => (
        <ListItem
          key={l.key}
          wrap
          title={l.title}
          meta={l.meta}
          voided={l.voided === true}
          trailing={
            <Move minor={l.minor} down={l.down} currency={currency} voided={l.voided === true} />
          }
          {...(l.voided === true ? {} : { trailingMeta: l.leftMinor < 0 ? t('contacts.line.credit', { amount: money(-l.leftMinor) }) : t('contacts.line.left', { amount: money(l.leftMinor) }) })}
          {...(l.actions === undefined ? {} : { actions: l.actions })}
          {...(l.to === null ? {} : open(l.to))}
        />
      ))}
    </List>
  );
}

/** La cuenta de una persona, con todas sus deudas juntas: renglones de libreta, de lo último a lo primero. */
export function AccountLines({ lines, currency, label }: { lines: readonly ContactStatementLine[]; currency: Currency; label: string }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const { open } = usePlace();
  return (
    <LeafRows
      label={label}
      className="ppl-account"
      rows={lines.map((l, i) => ({
        id: `${l.date}-${i}`,
        title: statementLabel(l, t),
        meta: `${formatShortDate(l.date, today)} · ${l.balanceMinor < 0 ? t('contacts.line.credit', { amount: money(-l.balanceMinor) }) : t('contacts.line.left', { amount: money(l.balanceMinor) })}`,
        amount: <Move minor={l.chargeMinor === 0 ? l.paymentMinor : l.chargeMinor} down={l.chargeMinor === 0} currency={currency} />,
        ...open(l.invoiceId !== null ? `facturas/${l.invoiceId}` : l.transactionId !== null ? `movimientos/${l.transactionId}` : `deudas/${l.debtId}`),
      }))}
    />
  );
}

/** La cuenta de una sola deuda. Lo que se anotó sin dinero de por medio se quita aquí; lo demás, desde lo que lo hizo. */
export function DebtLines({ debtId, lines, currency, label, locked, closedThrough }: { debtId: Id; lines: readonly DebtLine[]; currency: Currency; label: string; locked: boolean; closedThrough: IsoDate | null }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const drop = useCuadraMutation((c, line: DebtLine) => c.debts.voidEntry(line.id).then((r) => ({ ...r, value: line })), {
    successToast: (line) => ({ key: 'debts.toast.dropped', params: { amount: money(line.amountMinor) } }),
    undo: (c, line) => c.debts.addCharge(debtId, { amountMinor: line.amountMinor, date: line.date, note: line.note, categoryOptionId: line.categoryOptionId }),
  });
  return (
    <Lines
      label={label}
      currency={currency}
      lines={lines.map((l) => {
        const loose = !l.voided && !locked && l.invoice === null && l.transactionId === null && l.kind === 'charge';
        // De un mes cerrado no se quita nada: se dice en el renglón, no con un error después.
        const shut = loose && closedThrough !== null && l.date <= closedThrough;
        return {
          key: l.id,
          title: debtLineLabel(l, t),
          meta: [formatShortDate(l.date, today), l.interestMinor > 0 ? t('debts.line.interest', { amount: money(l.interestMinor) }) : null, shut ? t('debts.line.closed') : null].filter((x) => x !== null).join(' · '),
          down: l.kind === 'payment',
          minor: l.amountMinor,
          leftMinor: l.balanceAfterMinor,
          voided: l.voided,
          to: l.invoice !== null ? `facturas/${l.invoice.id}` : l.transactionId !== null ? `movimientos/${l.transactionId}` : null,
          ...(loose && !shut ? { actions: [{ id: 'drop', label: t('debts.line.drop'), tone: 'danger' as const, onSelect: () => drop.mutate(l) }] } : {}),
        };
      })}
    />
  );
}
