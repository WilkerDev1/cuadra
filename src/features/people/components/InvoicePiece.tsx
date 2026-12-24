// Las facturas cuando son pocas, o ninguna: el papel de verdad. En blanco, el del negocio con su próximo número.
import { useMemo } from 'react';
import { FileText, HandCoins, Stamp as Letterhead } from 'lucide-react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import type { Paper } from '../../../app/paper/paper';
import { thingMark } from '../../../app/registry/marks';
import { Start } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import { paperOf, type InvoiceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, Piece, StartLead, TintMark } from '../../../ui';
import { dueText } from '../logic/people';
import { invoicePaper, invoiceTitle } from '../paper/invoicePaper';
import { usePlace, useScreenPaperWords } from '../use';
import { invoicePath } from './InvoiceList';
import { StateWord } from './StateWord';

const { icon, tint } = thingMark('invoice');

/** La parte de arriba de la hoja: quién, a quién y cuánto. El resto sigue por debajo. Mientras llega, la hoja en blanco. */
const Sheet = ({ paper, label }: { paper: Paper | null; label: string }) => (
  <div className="ppl-sheet">
    {paper === null ? <div className="paper__page" /> : <PaperView paper={{ ...paper, pages: paper.pages.slice(0, 1) }} label={label} />}
  </div>
);

export function StartInvoices() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const words = useScreenPaperWords();
  const { open } = usePlace();
  const sets = useCuadraQuery(queryDefs.invoiceDefaults(ws, { kind: 'invoice', date: today })).data;
  const paper = useMemo(
    () =>
      sets === undefined
        ? null
        : invoicePaper(
            paperOf({ id: '', kind: 'invoice', number: sets.nextNumber, state: 'draft', issueDate: sets.issueDate, dueDate: null, issuer: sets.issuer, contact: null, currency, lines: [], taxes: new Map(), fiscalNumber: null, notes: '' }),
            words,
          ),
    [sets, currency, words],
  );
  const at = (path: string) => `/e/${ws}/${path}`;
  return (
    <Start
      ask={t('invoices.start')}
      said={t('invoices.start.none')}
      items={[
        { id: 'quote', label: t('invoices.start.quote'), icon: FileText, tint: 3, to: at('facturas/nueva?tipo=cotizacion') },
        { id: 'letterhead', label: t('invoices.start.letterhead'), icon: Letterhead, tint: 7, to: at('ajustes/documentos') },
        { id: 'charge', label: t('invoices.start.charge'), icon: HandCoins, tint: 1, to: at('personas/fiar') },
      ]}
      lead={
        <StartLead label={t('invoices.start.invoice')} icon={icon} tint={tint} {...open('facturas/nueva')}>
          <Sheet paper={paper} label={t('invoices.start.invoice')} />
        </StartLead>
      }
    />
  );
}

export function InvoicePiece({ i, alone }: { i: InvoiceSummary; alone: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const words = useScreenPaperWords();
  const { go, open } = usePlace();
  const doc = useCuadraQuery({ ...queryDefs.invoiceDocument(ws, i.id), enabled: alone }).data;
  const paper = useMemo(() => (doc === undefined ? null : invoicePaper(doc, words)), [doc, words]);
  const title = invoiceTitle(i, t);
  const owed = i.kind === 'invoice' && (i.state === 'open' || i.state === 'partial' || i.state === 'overdue');
  const who = i.contact?.name ?? t('invoices.noCustomer');
  return (
    <Piece
      tint={i.state === 'voided' ? 8 : tint}
      mark={<TintMark icon={icon} tint={i.state === 'voided' ? 8 : tint} />}
      name={who}
      {...open(invoicePath(i))}
      amount={<AmountText minor={owed ? i.pendingMinor : i.totalMinor} currency={currency} size="m" neutral animate voided={i.state === 'voided'} />}
      of={<StateWord state={i.state} kind={i.kind} />}
      meta={[title, owed ? (dueText(i.dueDate, today, t) ?? formatShortDate(i.issueDate, today)) : formatShortDate(i.issueDate, today)]}
      warn={i.state === 'overdue'}
      {...(!alone ? {} : { drawing: <Sheet paper={paper} label={t('invoices.paper.says', { title, name: who, amount: money(i.totalMinor) })} /> })}
      actions={owed ? <Button size="sm" variant="secondary" onClick={() => go(`personas/cobrar?factura=${i.id}`)} aria-label={t('contacts.collectFrom', { name: who })}>{t('contacts.collect')}</Button> : null}
    />
  );
}
