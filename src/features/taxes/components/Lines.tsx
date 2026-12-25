// Las líneas del archivo leídas como un documento. Cada una abre el movimiento de donde sale.
import { useState } from 'react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import type { ConsumerSummary, FilingForm, FiscalFilePreview, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Disclosure, List, ListItem, Skeleton, Table, type TableColumn } from '../../../ui';
import { taxDefs, useTax } from '../data';
import { boxText, fileDate, signed } from '../model';
import { useTaxWords } from '../words';
import { CopyButton, Failed } from './bits';

const PAGE = 50;
type Line = FiscalFilePreview['lines'][number] & { n: number; problem: string | null };

export function Lines({ form, month }: { form: FilingForm; month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const words = useTaxWords();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const q = useTax(taxDefs.preview(ws, form, month));
  const [shown, setShown] = useState(PAGE);
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (q.data === undefined) return <Skeleton rows={5} />;
  const p = q.data;
  if (p.count === 0) return <p className="tx-doc__none">{t(`taxes.none.${form}`, { month: words.month(month) })}</p>;
  const lines = p.lines.slice(0, shown).map((l, i): Line => {
    const problem = p.problems.find((x) => x.row === i + 1);
    return { ...l, n: i + 1, problem: problem === undefined ? null : t(`fiscal.file.${problem.code}`) };
  });
  const open = (l: Line) => (l.ref === null ? {} : { href: hrefOf(hrefFor(l.ref, ws)), onOpen: () => go(hrefFor(l.ref!, ws)) });
  const amount = (minor: Minor) => (minor === 0 ? null : <AmountText minor={minor} currency={currency} size="table" neutral />);
  const who = (l: Line) => l.doc?.contact?.name ?? l.doc?.description ?? l.columns[0] ?? '';
  const when = (l: Line) => words.date(l.doc?.date ?? fileDate(l.columns[1] ?? ''));
  const voided = form === '608';
  const reason = (l: Line) => (l.columns[2] ? t(`invoices.void.code.${Number(l.columns[2])}`) : t('fiscal.file.void_code_missing'));
  // Lo que ya se informó en su mes vuelve a salir por lo retenido después: se dice, para que no parezca repetido.
  const again = (l: Line) =>
    l.doc === null || l.doc.reportMonth >= month ? null : t('taxes.lines.again', { month: words.month(l.doc.reportMonth), amount: words.money(l.doc.vatWithheldMinor + l.doc.isrWithheldMinor) });
  const columns: TableColumn<Line>[] = voided
    ? [
        { key: 'number', header: t('taxes.col.number'), numeric: true, render: (l) => l.columns[0] },
        { key: 'date', header: t('taxes.col.date'), numeric: true, render: when },
        { key: 'reason', header: t('taxes.col.reason'), grow: true, render: reason },
      ]
    : [
        { key: 'date', header: t('taxes.col.date'), numeric: true, render: when },
        { key: 'who', header: t(form === '607' ? 'taxes.col.customer' : 'taxes.col.supplier'), grow: true, render: (l) => <>{who(l)}{again(l) === null ? null : <small className="tx-again">{again(l)}</small>}{l.problem === null ? null : <small className="tx-warn">{l.problem}</small>}</> },
        { key: 'number', header: t('taxes.col.number'), numeric: true, render: (l) => l.doc?.number ?? '' },
        { key: 'base', header: t('taxes.col.base'), align: 'end', numeric: true, render: (l) => (l.doc === null ? null : amount(signed(l.doc, 'baseMinor'))) },
        { key: 'vat', header: t('taxes.col.vat'), align: 'end', numeric: true, render: (l) => (l.doc === null ? null : amount(signed(l.doc, 'vatMinor'))) },
      ];
  return (
    <>
      <Totals p={p} />
      {wide ? (
        <Table caption={t(`taxes.doc.${form}`)} variant="summary" columns={columns} rows={lines} rowKey={(l) => String(l.n)} {...(voided ? {} : { onRowClick: (l: Line) => { if (l.ref !== null) go(hrefFor(l.ref, ws)); } })} />
      ) : (
        <List label={t(`taxes.doc.${form}`)}>
          {lines.map((l) => (
            <ListItem
              key={l.n}
              className={again(l) === null ? 'tx-row' : 'tx-row tx-row--again'}
              title={who(l)}
              wrap
              meta={voided ? `${when(l)} · ${reason(l)}` : <>{when(l)} · <span className="num">{l.doc?.number ?? t('taxes.noNumber')}</span>{again(l) === null ? null : <span className="tx-again tx-block">{again(l)}</span>}{l.problem === null ? null : <span className="tx-warn tx-block">{l.problem}</span>}</>}
              {...(l.doc === null ? {} : { trailing: <AmountText minor={signed(l.doc, 'baseMinor')} currency={currency} neutral />, ...(l.doc.vatMinor === 0 ? {} : { trailingMeta: t('taxes.vatOf', { amount: words.money(signed(l.doc, 'vatMinor')) }) }) })}
              {...open(l)}
            />
          ))}
        </List>
      )}
      {p.count <= shown ? null : <Button variant="ghost" onClick={() => setShown(shown + PAGE)}>{t('taxes.more.rows', { n: p.count - shown })}</Button>}
      {p.text === null ? null : (
        <Disclosure label={t('taxes.raw')}>
          <p className="tx-file num">{p.fileName}</p>
          <pre className="tx-raw" tabIndex={0}>{p.text.split('\r\n').slice(0, PAGE).join('\n')}</pre>
        </Disclosure>
      )}
    </>
  );
}

const TOTALS = ['totalMinor', 'servicesMinor', 'goodsMinor', 'baseMinor', 'amountMinor', 'vatMinor', 'vatCreditMinor', 'vatToCostMinor', 'vatWithheldMinor', 'isrWithheldMinor', 'presumedMinor', 'selectiveMinor', 'otherTaxesMinor', 'tipMinor'] as const;
function Totals({ p }: { p: FiscalFilePreview }) {
  const t = useT();
  const currency = useCurrency();
  const totals = (p.totals ?? {}) as Partial<Record<(typeof TOTALS)[number], Minor>>;
  return (
    <dl className="tx-totals">
      <div>
        <dt>{t(p.form === '608' ? 'taxes.total.voided' : 'taxes.total.count')}</dt>
        <dd className="num">{p.count}</dd>
      </div>
      {TOTALS.filter((k) => (totals[k] ?? 0) !== 0).map((k) => (
        <div key={k}>
          <dt>{t(`taxes.total.${k}`)}</dt>
          <dd><AmountText minor={totals[k]!} currency={currency} neutral /></dd>
        </div>
      ))}
    </dl>
  );
}

/** Lo que suma cada factura: entre todos dan su total. */
const SUMMED = ['baseMinor', 'vatMinor', 'selectiveMinor', 'otherTaxesMinor', 'tipMinor'] as const satisfies ReadonlyArray<keyof ConsumerSummary>;
const HOW = ['cash', 'transfer', 'card', 'credit', 'gift', 'barter', 'other'] as const satisfies ReadonlyArray<keyof ConsumerSummary['collected']>;
/** Las facturas de consumo no van en el archivo: se escriben a mano en la Oficina Virtual. */
export function Consumers({ month }: { month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const c = useTax(taxDefs.consumers(ws, month)).data;
  if (c === undefined || c.count === 0) return null;
  const rows: Array<{ id: string; label: string; minor: Minor }> = [
    ...SUMMED.map((k) => ({ id: k, label: t(`taxes.total.${k}`), minor: c[k] })),
    ...HOW.map((k) => ({ id: k, label: t(`taxes.how.${k}`), minor: c.collected[k] })),
  ];
  return (
    <section className="tx-doc tx-doc--more" aria-label={t('taxes.consumers')}>
      <header className="tx-doc__head">
        <h2>{t('taxes.consumers')}</h2>
        <p>{t('taxes.consumers.by', { n: c.count })}</p>
      </header>
      <ul className="tx-boxes">
        <li>
          <span className="tx-box__name">{t('taxes.total.count')}</span>
          <span className="num">{c.count}</span>
          <CopyButton text={String(c.count)} name={t('taxes.total.count')} />
        </li>
        {rows.filter((r) => r.minor !== 0).map((r) => <CopyRow key={r.id} name={r.label} minor={r.minor} />)}
      </ul>
    </section>
  );
}
function CopyRow({ name, minor }: { name: string; minor: Minor }) {
  const currency = useCurrency();
  return (
    <li>
      <span className="tx-box__name">{name}</span>
      <AmountText minor={minor} currency={currency} neutral />
      <CopyButton text={boxText(minor)} name={name} />
    </li>
  );
}
