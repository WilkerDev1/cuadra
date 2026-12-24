// /e/:wsId/cierres/:closingId — un cierre: en cuánto quedó y de dónde sale, sus cuentas, su código, su papel y, si es el
// último, reabrirlo diciendo qué cambia.
import { LockOpen, Printer } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { formatCode, type TxFilter } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { exportItems, useExport } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { PaperView } from '../../../app/paper/PaperView';
import { paperWords } from '../../../app/paper/sheet';
import { hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Detail, DetailData, DetailSection, LeafRows, Skeleton, Stamp, TintMark, type DetailAction, type DetailRow } from '../../../ui';
import { Reopen } from '../components/Reopen';
import { closingDefs } from '../data';
import { useClosingName, dayBefore } from '../names';
import { closingPaper, closingSheets } from '../paper';
import '../closing.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const cuadra = useCuadra();
  const currency = useCurrency();
  const nameOf = useClosingName();
  const { closingId = '' } = useParams();
  const found = useCuadraQuery(closingDefs.get(ws, closingId));
  const list = useCuadraQuery(closingDefs.list(ws));
  const [reopening, setReopening] = useState(false);
  const c = found.data;
  const name = c === undefined ? '' : nameOf(c.throughDate);
  const exporter = useExport({
    name: t('closing.paper.title', { name }),
    sheets: async () => (c === undefined ? [] : closingSheets([c], currency, t)),
    printable: async () => {
      const { issuer } = await cuadra.invoices.defaults(ws, { date: c!.throughDate });
      return <PaperView paper={closingPaper(c!, name, issuer, paperWords(t, currency))} label={t('closing.paper.title', { name })} />;
    },
  });
  if (found.error !== null) return <Banner tone="error" title={errorMessage(found.error, t)} />;
  if (c === undefined || list.data === undefined) return <Skeleton rows={6} />;

  const latest = list.data.find((x) => x.reopenedAt === null)?.id === c.id;
  const period = { ...(c.fromDate === null ? {} : { from: c.fromDate }), to: c.throughDate };
  const row = (id: string, label: string, value: DetailRow['value'], filter?: TxFilter): DetailRow => ({
    id,
    label,
    value,
    ...(filter === undefined ? {} : { href: hrefOf(movementsHref(ws, filter)) }),
  });
  const money = (minor: number, kind?: 'income' | 'expense') => <AmountText minor={minor} currency={currency} size="row" {...(kind === undefined ? { neutral: true } : { kind })} />;
  const rows: DetailRow[] = [
    ...(c.fromDate === null ? [] : [row('had', t('closing.flow.had'), money(c.run.beforeMinor), { period: { to: dayBefore(c.fromDate) } })]),
    row('in', t('closing.flow.in'), money(c.totals.inMinor, 'income'), { kinds: ['income'], period }),
    row('out', t('closing.flow.out'), money(c.totals.outMinor, 'expense'), { kinds: ['expense'], period }),
    ...(c.run.otherMinor === 0 ? [] : [row('other', t('closing.flow.other'), money(c.run.otherMinor), { kinds: ['opening', 'transfer'], period })]),
    row('count', t('closing.movements'), c.totals.count, { period }),
    ...(c.code === null ? [] : [row('code', t('closing.col.code'), <span className="cls-code">{formatCode(c.code)}</span>)]),
    ...(c.note === '' ? [] : [{ ...row('note', t('closing.col.note'), c.note), wide: true }]),
  ];
  const actions: DetailAction[] = [
    { id: 'print', label: t('closing.print'), icon: Printer, loading: exporter.busy, onSelect: () => void exporter.run('pdf') },
    ...(latest && c.reopenedAt === null ? [{ id: 'reopen', label: t('closing.reopen'), icon: LockOpen, onSelect: () => setReopening(true) }] : []),
  ];
  return (
    <>
      <Detail
        face={<TintMark {...thingMark('closing')} size="3.5rem" />}
        title={<span className="cls-name">{name}</span>}
        amount={<AmountText minor={c.run.balanceMinor} currency={currency} size="l" neutral />}
        {...(c.run.squares && c.reopenedAt === null ? { stamp: <Stamp size="2.75rem" /> } : {})}
        meta={
          c.reopenedAt === null
            ? t('closing.closedAt', { date: formatDate(c.closedAt.slice(0, 10)) })
            : t('closing.reopenedOn', { date: formatDate(c.reopenedAt.slice(0, 10)), reason: c.reopenReason ?? '' })
        }
        actions={actions}
        more={exportItems(exporter, t).filter((x) => x.id !== 'export-pdf')}
      >
        <DetailData rows={rows} />
        <DetailSection title={t('closing.accounts')}>
          <LeafRows
            rows={c.accounts
              .filter((a) => a.balanceMinor !== 0)
              .map((a) => {
                const to = movementsHref(ws, { accountIds: [a.accountId], period: { to: c.throughDate } });
                return { id: a.accountId, title: a.name, amount: <AmountText minor={a.balanceMinor} currency={currency} size="table" neutral />, href: hrefOf(to), onOpen: () => go(to) };
              })}
          />
        </DetailSection>
      </Detail>
      {exporter.print}
      {reopening ? <Reopen closing={c} onClose={() => setReopening(false)} /> : null}
    </>
  );
}
