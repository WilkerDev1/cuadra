import { useMemo } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { exportTranslate } from '../../../app/data/sheets';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { ledgersToSheet, type LedgerClass } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Chip, EmptyState, Field, Skeleton } from '../../../ui';
import { asOfText, booksDefs, rangeText, useBook, useLedger, wholeLedger } from '../data';
import { ledgerHref, type LedgerView } from '../open';
import { AccountPicker } from './AccountPicker';
import { Failed, Frame, More, useBookSource } from './Frame';
import { LedgerList, LedgerTable } from './Ledger';

const NAMED = 3;
const PERIOD_CLASSES: readonly LedgerClass[] = ['income', 'cost', 'expense'];

/** El mayor de una cuenta o de varias juntas, según de qué cifra se venga. */
export function LedgerPane({ view }: { view: LedgerView }) {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const go = useGo();
  const money = useMoneyFormat();
  const compact = useBreakpoint() === 'compact';
  const query = useLedger(view);
  const catalog = useBook(booksDefs.catalog(ws)).data;
  const trial = useBook(booksDefs.trial(ws, { from: null, to: view.to })).data;
  const [one, ...others] = view.accountIds;
  // Para cambiar de cuenta, las que tienen algo. La de ahora sale siempre, aunque no tenga nada.
  const choices = useMemo(() => {
    const used = new Set(trial?.rows.map((r) => r.accountId));
    return (catalog?.accounts ?? []).filter((a) => a.id === one || used.has(a.id));
  }, [catalog, trial, one]);
  const pages = query.data?.pages ?? [];
  const book = pages[0];
  const names = book?.accounts.map((a) => a.name) ?? [];
  const title = names.length > NAMED ? t('books.ledger.many', { names: names.slice(0, NAMED - 1).join(', '), n: names.length - NAMED + 1 }) : names.join(', ');
  const source = useBookSource(t('books.ledger.of', { name: title }), view);

  if (query.isError) return <Frame book="ledger"><Failed retry={() => void query.refetch()} /></Frame>;
  if (book === undefined) return <Frame book="ledger"><Skeleton rows={8} /></Frame>;
  const lines = pages.flatMap((p) => p.lines);
  const whole = () => wholeLedger(cuadra, ws, view);
  const only = view.cashOnly ? (view.loans ? 'loans' : 'cash') : view.loans ? 'debts' : null;
  const file = source(async () => [ledgersToSheet([await whole()], book, { t: exportTranslate(t), date: formatDate })], async () => ({ ledgers: [await whole()] }));
  // Ventas o gastos se preguntan por periodo, y es la cifra del estado desde la que se llega. Lo demás, por su saldo.
  const byPeriod = only === null && book.accounts.every((a) => PERIOD_CLASSES.includes(a.class));
  return (
    <Frame book="ledger" source={lines.length === 0 ? null : file}>
      <div className="lb-account">
        {others.length === 0 ? (
          <Field label={t('books.col.account')}>
            <AccountPicker accounts={choices} value={one ?? null} onChange={(id) => go(ledgerHref(ws, { ...view, accountIds: [id] }), { replace: true })} />
          </Field>
        ) : (
          <h3 className="t-title-lg">{title}</h3>
        )}
        {only === null ? null : (
          <Chip variant="filter" onRemove={() => go(ledgerHref(ws, { ...view, cashOnly: false, loans: false }), { replace: true })}>
            {t(`books.ledger.only.${only}`)}
          </Chip>
        )}
        <p className="lb-now">
          <small>{byPeriod ? rangeText(book.from, book.to) : only === null ? asOfText(book.to) : t('books.ledger.total')}</small>
          <AmountText minor={byPeriod ? book.netMinor : book.closingMinor} currency={book.currency} size="l" neutral />
          {compact && !byPeriod && book.openingMinor !== 0 ? <small>{t('books.ledger.brought', { amount: money(book.openingMinor) })}</small> : null}
        </p>
      </div>
      {lines.length === 0 ? (
        <EmptyState message={t('books.ledger.empty')} rows={2} />
      ) : compact ? (
        <LedgerList book={book} lines={lines} running={!byPeriod} />
      ) : (
        <div className="lb-sheet">
          <LedgerTable book={book} lines={lines} />
        </div>
      )}
      <More query={query} />
    </Frame>
  );
}
