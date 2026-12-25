import { ChevronDown } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import type { LedgerClass, TrialBalance, TrialRow, TrialSums } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, cx, TwoSides, type SidePart } from '../../../ui';
import { TINT } from '../model';
import { openHref } from '../open';
import { Cell, RowName } from './Figure';
import { BookRows } from './Rows';

const PAIRS = [['openingDebitMinor', 'openingCreditMinor'], ['debitMinor', 'creditMinor'], ['closingDebitMinor', 'closingCreditMinor']] as const;
const LONG = 1_000_000_000;
const HEADS = ['opening', 'moved', 'closing'] as const;

/** Balanza de comprobación: lo que traía, lo que se movió y lo que queda, con subtotal por clase. */
export function TrialTable({ book, paper = false }: { book: TrialBalance; paper?: boolean }) {
  const t = useT();
  const [closed, setClosed] = useState<ReadonlySet<LedgerClass>>(new Set());
  const toggle = (c: LedgerClass) => setClosed((now) => new Set(now.has(c) ? [...now].filter((x) => x !== c) : [...now, c]));
  const cells = (r: TrialSums, blank = true) =>
    PAIRS.flatMap((pair, i) => pair.map((k, side) => <Cell key={k} minor={r[k]} currency={book.currency} blank={blank} className={cx(i === 0 && 'lb-start', side === 0 && 'lb-pair')} />));
  // Seis columnas de cifras: a partir de mil millones solo caben con la letra de las notas.
  const long = Math.max(...Object.values(book.totals)) >= LONG * 10 ** book.currency.minorDigits;
  return (
    <table className={cx('lb-table lb-table--trial', long && 'lb-table--long')}>
      <caption className="visually-hidden">{t('books.trial.full')}</caption>
      <colgroup><col /><col /></colgroup>
      <colgroup span={2} className="lb-start" /><colgroup span={2} /><colgroup span={2} />
      <thead>
        <tr className="lb-heads">
          <td className="lb-code" />
          <td />
          {HEADS.map((h) => <th key={h} scope="colgroup" colSpan={2} className={cx('lb-pair', h === 'opening' && 'lb-start')}>{t(`books.trial.${h}`)}</th>)}
        </tr>
        <tr>
          <th scope="col" className="lb-code">{t('books.col.code')}</th>
          <th scope="col" className="lb-main">{t('books.col.account')}</th>
          {HEADS.flatMap((h) => (['debit', 'credit'] as const).map((side) => <th key={h + side} scope="col" className={cx('is-end', h === 'opening' && 'lb-start', side === 'debit' && 'lb-pair')}>{t(`books.col.${side}`)}</th>))}
        </tr>
      </thead>
      {book.classes.map((c) => {
        const folded = closed.has(c.class);
        return (
          <tbody key={c.class} {...(paper ? {} : { className: 'lb-tinted', style: { '--part': TINT[c.class] } as CSSProperties })}>
            <tr className="lb-title lb-l0">
              <td className="lb-code" />
              <th scope="row">
                {paper ? t(`books.class.${c.class}`) : (
                  <button type="button" className="lb-fold" aria-expanded={!folded} onClick={() => toggle(c.class)}>
                    <ChevronDown aria-hidden="true" />
                    {t(`books.class.${c.class}`)}
                  </button>
                )}
              </th>
              {cells(c)}
            </tr>
            {folded ? null : book.rows.filter((r) => r.class === c.class).map((r) => (
              <tr key={r.accountId} className="lb-line lb-l1">
                <td className="lb-code num">{r.code}</td>
                <th scope="row"><RowName open={r.open} paper={paper}>{r.name}</RowName></th>
                {cells(r)}
              </tr>
            ))}
          </tbody>
        );
      })}
      <tfoot>
        <tr className="lb-figure lb-rule-double">
          <td className="lb-code" />
          <th scope="row">{t('books.total.sums')}</th>
          {cells(book.totals, false)}
        </tr>
      </tfoot>
    </table>
  );
}

/** El saldo de una cuenta en su lado. */
export const closingOf = (r: TrialRow): { minor: number; side: 'debit' | 'credit' } => (r.closingCreditMinor > 0 ? { minor: r.closingCreditMinor, side: 'credit' } : { minor: r.closingDebitMinor, side: 'debit' });

const DEBIT: readonly LedgerClass[] = ['asset', 'cost', 'expense'];

/** Las cuentas con su saldo, por clases. De qué lado queda se dice solo cuando es el contrario al de su clase. */
export function AccountList({ book }: { book: TrialBalance }) {
  const t = useT();
  const ws = useWorkspaceId();
  return (
    <BookRows
      label={t('books.name.trial')}
      currency={book.currency}
      sections={book.classes.map((c) => ({
        key: c.class,
        title: t(`books.class.${c.class}`),
        tint: TINT[c.class],
        rows: book.rows.filter((r) => r.class === c.class).map((r) => {
          const { minor, side } = closingOf(r);
          return { key: r.accountId, name: r.name, meta: r.code, minor, href: openHref(ws, r.open), note: minor !== 0 && (side === 'debit') !== DEBIT.includes(r.class) ? t(`books.side.${side}`) : undefined };
        }),
      }))}
    />
  );
}

/** Lo que queda en cada lado, por clases: el debe y el haber acaban en el mismo sitio. */
export function TrialSides({ book }: { book: TrialBalance }) {
  const t = useT();
  const side = (key: 'closingDebitMinor' | 'closingCreditMinor'): SidePart[] =>
    book.classes.filter((c) => c[key] !== 0).map((c) => ({ id: c.class, name: t(`books.class.${c.class}`), value: c[key], tint: TINT[c.class]!, strong: c.class === 'equity', amount: <AmountText minor={c[key]} currency={book.currency} symbol={false} neutral size="table" /> }));
  const head = (name: string, minor: number) => <><span>{name}</span><AmountText minor={minor} currency={book.currency} size="m" neutral /></>;
  return (
    <TwoSides
      label={t('books.trial.closing')}
      heads={[head(t('books.col.debit'), book.totals.closingDebitMinor), head(t('books.col.credit'), book.totals.closingCreditMinor)]}
      sides={[side('closingDebitMinor'), side('closingCreditMinor')]}
    />
  );
}
