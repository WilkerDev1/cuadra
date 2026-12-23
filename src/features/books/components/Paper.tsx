import type { ReactNode } from 'react';
import type { BooksPack, JournalBook, LedgerBook } from '../../../core';
import { asOfText, rangeText } from '../data';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { MoneyNotes } from '../../../ui';
import { balanceBlocks, cashBlocks, codeName, hasBefore, incomeBlocks, type StatementBlock } from '../model';
import { JournalTable } from './Journal';
import { LedgerTable } from './Ledger';
import { StatementTable } from './Statement';
import { TrialTable } from './Trial';

/** Lo que lleva escrito todo papel: de quién es, desde cuándo, cuándo salió y su código. */
export interface PaperStamp {
  space: string;
  code: string;
  /** Día en que se imprime. */
  issued: string;
}

/** Un documento en su hoja. El navegador pone los números de página; esto, todo lo demás. */
function Page({ title, period, basis, stamp, currency, children }: { title: string; period: string; basis?: string; stamp: PaperStamp; currency: string; children: ReactNode }) {
  const t = useT();
  return (
    <article className="lb-paper">
      <header>
        <p className="lb-paper__space">{stamp.space}</p>
        <h1>{title}</h1>
        <p>{[period, t('books.paper.currency', { currency }), ...(basis === undefined ? [] : [basis])].join(' · ')}</p>
      </header>
      {children}
      <footer>{t('books.paper.foot', { date: formatDate(stamp.issued), code: stamp.code })}</footer>
    </article>
  );
}

export interface BookPapersProps extends Partial<Omit<BooksPack, 'ledgers' | 'journal'>> {
  journal?: JournalBook;
  ledgers?: readonly LedgerBook[];
  /** Solo los asientos hechos a mano, para el paquete del contador. */
  adjustments?: JournalBook;
  stamp: PaperStamp;
}

/** Los documentos que se le den, uno por hoja y en el orden en que se leen. */
export function BookPapers({ stamp, incomeStatement, balanceSheet, cashFlow, trialBalance, journal, adjustments, ledgers = [] }: BookPapersProps) {
  const t = useT();
  const statement = (key: 'income' | 'balance' | 'cash', blocks: StatementBlock[], now: string, before: string | null, currency: string, basis: string, later?: { todayMinor: number; scheduledMinor: number; scheduledLabel: string }) => (
    <Page key={key} title={t(`books.name.${key}`)} period={now} basis={t(`books.paper.${basis}`)} stamp={stamp} currency={currency}>
      <StatementTable paper caption={t(`books.name.${key}`)} blocks={blocks} currency={{ code: currency, minorDigits: digits }} now={now} before={before !== null && hasBefore(blocks) ? before : null} />
      {later === undefined ? null : <MoneyNotes {...later} currency={{ code: currency, minorDigits: digits }} notation="parens" />}
    </Page>
  );
  // La tabla del flujo acaba en el dinero que queda: lo ya fechado se refiere al resultado, y se dice (como en la hoja).
  const laterOf = (key: 'income' | 'cash', doc: { net: { minor: number }; scheduledMinor: number }) => ({ todayMinor: doc.net.minor, scheduledMinor: doc.scheduledMinor, scheduledLabel: t(`books.${key}.net.scheduled`) });
  const digits = (incomeStatement ?? balanceSheet ?? cashFlow ?? trialBalance ?? journal ?? ledgers[0])?.currency.minorDigits ?? 2;
  return (
    <>
      {incomeStatement === undefined ? null : statement('income', incomeBlocks(incomeStatement), rangeText(incomeStatement.from, incomeStatement.to), incomeStatement.compare === null ? null : rangeText(incomeStatement.compare.from, incomeStatement.compare.to), incomeStatement.currency.code, 'accrual', laterOf('income', incomeStatement))}
      {balanceSheet === undefined ? null : statement('balance', balanceBlocks(balanceSheet), asOfText(balanceSheet.to), balanceSheet.compareTo === null ? null : asOfText(balanceSheet.compareTo), balanceSheet.currency.code, 'accrual')}
      {cashFlow === undefined ? null : statement('cash', cashBlocks(cashFlow), rangeText(cashFlow.from, cashFlow.to), cashFlow.compare === null ? null : rangeText(cashFlow.compare.from, cashFlow.compare.to), cashFlow.currency.code, 'cash', laterOf('cash', cashFlow))}
      {trialBalance === undefined ? null : (
        <Page title={t('books.trial.full')} period={rangeText(trialBalance.from, trialBalance.to)} stamp={stamp} currency={trialBalance.currency.code}>
          <TrialTable paper book={trialBalance} />
        </Page>
      )}
      {journal === undefined ? null : (
        <Page title={t('books.name.journal')} period={rangeText(journal.from, journal.to)} stamp={stamp} currency={journal.currency.code}>
          <JournalTable paper entries={journal.entries} currency={journal.currency} range={journal} />
        </Page>
      )}
      {adjustments === undefined || adjustments.entries.length === 0 ? null : (
        <Page title={t('books.name.adjustments')} period={rangeText(adjustments.from, adjustments.to)} stamp={stamp} currency={adjustments.currency.code}>
          <JournalTable paper entries={adjustments.entries} currency={adjustments.currency} range={adjustments} />
        </Page>
      )}
      {ledgers.map((l) => (
        <Page key={l.accounts.map((a) => a.accountId).join()} title={t('books.ledger.of', { name: l.accounts.map(codeName).join(', ') })} period={rangeText(l.from, l.to)} stamp={stamp} currency={l.currency.code}>
          <LedgerTable paper book={l} lines={l.lines} />
        </Page>
      ))}
    </>
  );
}

