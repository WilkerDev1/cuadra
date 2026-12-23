// Escribir una factura, una cotización o una nota de crédito, con el papel a la vista mientras se escribe.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, inForce, paperOf, type Id, type InvoiceDefaults, type InvoiceDetail, type InvoiceKind, type Tax } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Checkbox, DateField, Disclosure, Field, Input, Skeleton, Switch, Textarea } from '../../../ui';
import { LineEditor, lineFieldId } from '../components/LineEditor';
import { PersonPick } from '../components/PersonPick';
import { draftOf, draftProblems, newLine, previewLines, recoverDraft, stillWrong, toContent, type Draft, type DraftProblem, type LineProblem } from '../logic/invoiceDraft';
import { invoicePaper } from '../paper/invoicePaper';
import { useListField, usePaperWords, usePlace } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const { invoiceId } = useParams();
  const [params] = useSearchParams();
  const saved = useCuadraQuery({ ...queryDefs.invoice(ws, invoiceId ?? ''), enabled: invoiceId !== undefined });
  const taxes = useCuadraQuery(queryDefs.taxes(ws)).data;
  const kind: InvoiceKind = saved.data?.kind ?? (params.get('tipo') === 'cotizacion' ? 'quote' : 'invoice');
  const person = params.get('persona');
  const start = useCuadraQuery({ ...queryDefs.invoiceDefaults(ws, { kind, contactId: saved.data?.contactId ?? person, date: saved.data?.issueDate ?? today }), enabled: invoiceId === undefined || saved.data !== undefined }).data;
  // El borrador se lee una vez: lo que se está escribiendo no lo pisa nada.
  const first = useRef<{ draft: Draft; saved: InvoiceDetail | null } | null>(null);
  if (saved.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  if (first.current === null) {
    if (taxes === undefined || start === undefined || (invoiceId !== undefined && saved.data === undefined)) return <Skeleton rows={8} />;
    first.current = {
      saved: saved.data ?? null,
      draft: saved.data !== undefined
        ? draftOf(saved.data)
        : { contactId: person, issueDate: start.issueDate, dueDate: start.dueDate, categoryOptionId: start.categoryOptionId, fiscalNumber: '', notes: '', taxIncluded: false, lines: [newLine(start.taxId)] },
    };
  }
  if (first.current.saved !== null && first.current.saved.status !== 'draft') return <Banner tone="info">{t('errors.invoice_issued')}</Banner>;
  return <Editor kind={kind} initial={first.current.draft} saved={first.current.saved} taxes={taxes ?? []} start={start} />;
}

const STEPS = ['escribir'] as const;

function Editor({ kind, initial, saved, taxes, start }: { kind: InvoiceKind; initial: Draft; saved: InvoiceDetail | null; taxes: readonly Tax[]; start: InvoiceDefaults | undefined }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const sheet = useSheet();
  const task = useTask(STEPS);
  const { go } = usePlace();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const words = usePaperWords();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const taxModule = useModule('taxes');
  const accounts = (useAccounts().data ?? []).filter((a) => isOpenAccount(a));
  const usual = useCuadraQuery(queryDefs.captureDefaults(ws)).data;
  const category = useListField('category');
  const [d, setDraft] = useState(initial);
  /** Vence donde dijo la persona; si no dijo nada, donde salga de los días para pagar del cliente. */
  const [ownDue, setOwnDue] = useState(saved !== null && saved.dueDate !== null);
  /** Lo que faltaba la última vez que se intentó emitir. */
  const [shown, setShown] = useState<readonly DraftProblem[]>([]);
  const [looking, setLooking] = useState(false);
  const [paid, setPaid] = useState(false);
  const [account, setAccount] = useState<Id | null>(null);
  const [fiscalError, setFiscalError] = useState<string | null>(null);
  /** Abierto si ya hay algo dentro. Un error lo abre y arreglarlo no lo cierra. */
  const [extra, setExtra] = useState(initial.fiscalNumber !== '' || initial.notes !== '');
  const id = useRef<Id | null>(saved?.id ?? null);
  const defaults = useCuadraQuery({ ...queryDefs.invoiceDefaults(ws, { kind, contactId: d.contactId, date: d.issueDate, categoryOptionId: d.categoryOptionId }), keepPrevious: true }).data ?? start;
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, d.contactId ?? ''), enabled: d.contactId !== null }).data ?? null;
  const suggestions = useCuadraQuery({ ...queryDefs.invoiceLines(ws, { contactId: d.contactId, limit: 60 }), keepPrevious: true }).data ?? [];
  const taxMap = useMemo(() => new Map(taxes.map((x) => [x.id, x])), [taxes]);
  const sells = taxes.filter((x) => x.kind === 'vat' && x.appliesTo !== 'out' && inForce(x, d.issueDate));
  const offered = taxModule || defaults?.taxId != null || d.lines.some((l) => l.taxId !== null) ? sells : [];
  const draft: Draft = ownDue ? d : { ...d, dueDate: defaults?.dueDate ?? null };
  const problems = stillWrong(shown, draftProblems(draft, taxMap));
  const missing = (at: 'contact' | 'lines') => problems.some((p) => p.at === at);
  const wrongLines = new Map(problems.flatMap((p): [string, LineProblem][] => (p.at === 'line' ? [[p.key, p.problem]] : [])));
  const note = kind === 'credit_note';

  const { setTitle } = sheet;
  const title = t(`invoices.edit.${kind}`);
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);

  const change = (patch: Partial<Draft>) => {
    setDraft((x) => ({ ...x, ...patch }));
    sheet.setDirty(true);
  };
  const doc = useMemo(
    () =>
      defaults === undefined
        ? null
        : paperOf({
            id: 'borrador', kind, number: defaults.nextNumber, state: 'draft', issueDate: draft.issueDate, dueDate: draft.dueDate, issuer: defaults.issuer, contact, currency,
            lines: previewLines(draft, taxMap), taxes: taxMap, fiscalNumber: draft.fiscalNumber.trim() === '' ? null : draft.fiscalNumber, notes: draft.notes,
            original: saved?.related == null ? null : { kind: saved.related.kind, number: saved.related.number, fiscalNumber: null },
          }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [defaults, kind, d, ownDue, contact, currency, taxMap, saved],
  );
  const paper = useMemo(() => (doc === null ? null : invoicePaper(doc, words)), [doc, words]);
  const accountId = account ?? usual?.accountIds.find((x) => accounts.some((a) => a.id === x)) ?? accounts[0]?.id ?? null;

  const keep = useCuadraMutation(
    (c) => (id.current === null ? c.invoices.create({ workspaceId: ws, kind: kind === 'quote' ? 'quote' : 'invoice', ...toContent(draft) }) : c.invoices.update(id.current, toContent(draft))),
    { successToast: 'invoices.toast.draft' },
  );
  const issue = useCuadraMutation(
    async (c) => {
      // Un borrador recién nacido se queda aunque emitir falle: el segundo intento sigue con él.
      if (id.current === null) id.current = (await c.invoices.create({ workspaceId: ws, kind: kind === 'quote' ? 'quote' : 'invoice', ...toContent({ ...draft, fiscalNumber: '' }) })).value.id;
      return c.invoices.issue(id.current, { patch: toContent(draft), ...(paid && kind === 'invoice' && accountId !== null ? { paid: { accountId } } : {}) });
    },
    { successToast: (i) => ({ key: 'invoices.toast.issued', params: { title: t('invoices.numbered', { kind: t(`invoices.kind.${i.kind}`), number: i.number ?? '' }) } }) },
  );
  const discard = useCuadraMutation(
    async (c) => {
      const stored = await c.invoices.get(id.current!);
      return { ...(await c.invoices.discard(stored.id)), value: stored };
    },
    {
      successToast: 'invoices.toast.discarded',
      // El mismo, no otro igual: así sigue siendo la factura de su cotización.
      undo: (c, stored) => recoverDraft((content) => c.invoices.restoreDraft(stored.id, content), draft, stored),
    },
  );

  const focusFirst = (p: DraftProblem) => {
    setLooking(false);
    const target = p.at === 'contact' ? 'inv-who' : p.at === 'line' ? lineFieldId(p.key, p.problem) : lineFieldId(d.lines[0]?.key ?? '', 'description');
    requestAnimationFrame(() => document.getElementById(target)?.focus());
  };
  const send = () => {
    const found = draftProblems(draft, taxMap);
    setShown(found);
    if (found[0] !== undefined) return focusFirst(found[0]);
    issue.mutate(undefined, {
      onSuccess: (r) => {
        sheet.setDirty(false);
        go(`facturas/${r.value.id}`, true);
      },
      onError: (e) => {
        if (e.code !== 'fiscal_number_invalid' && e.code !== 'fiscal_number_used') return;
        setExtra(true);
        setFiscalError(t(`invoices.ncf.${e.code === 'fiscal_number_used' ? 'used' : 'bad'}`));
        setLooking(false);
        requestAnimationFrame(() => document.getElementById('inv-ncf')?.focus());
      },
    });
  };
  const store = () => {
    if (d.contactId === null && toContent(draft).lines?.length === 0) {
      setShown([{ at: 'contact' }]);
      return focusFirst({ at: 'contact' });
    }
    keep.mutate(undefined, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };

  const blank = defaults !== undefined && defaults.issuer.taxId === '' && defaults.issuer.address === '' && defaults.issuer.phone === '';
  const preview = paper === null ? null : (
    <div className="ppl-preview">
      {/* Lo que se lee de verdad está en el formulario; aquí se ve cómo queda. */}
      <PaperView paper={paper} label={t('invoices.preview')} />
      {blank ? <Button variant="ghost" onClick={() => go('ajustes/documentos')}>{t('invoices.issuer.add')}</Button> : null}
    </div>
  );
  const totals = doc?.totals;
  const next = defaults?.nextNumber ?? '';
  return (
    <TaskFrame
      task={task}
      labels={{ escribir: title }}
      primary={{ label: t(`invoices.issue.${kind}`, { number: next }), onSelect: send, loading: issue.isPending }}
      secondary={<Button variant="ghost" loading={keep.isPending} onClick={store}>{t('invoices.keep')}</Button>}
      {...(wide && preview !== null ? { aside: preview } : {})}
    >
      {!wide && looking ? (
        <div className="ppl-form">
          <Button onClick={() => setLooking(false)}>{t('invoices.preview.back')}</Button>
          {preview}
        </div>
      ) : (
        <div className="ppl-form ppl-inv">
          <Field label={t('invoices.customer')} id="inv-who" {...(missing('contact') ? { error: t('invoices.customer.missing') } : contact !== null && contact.owedMinor > 0 ? { help: [t('contacts.owes', { amount: money(contact.owedMinor) }), contact.creditLimitMinor === null ? null : t('contacts.limit.of', { amount: money(contact.creditLimitMinor) })].filter((x) => x !== null).join(' · ') } : {})}>
            {note ? <Input value={contact?.name ?? ''} readOnly /> : <PersonPick side="owed" value={d.contactId} onChange={(contactId) => change({ contactId })} onClear={() => change({ contactId: null })} />}
          </Field>
          <div className="ppl-two">
            <Field label={t('contacts.date')}>
              <DateField value={d.issueDate} today={today} quick={false} onChange={(v) => v !== '' && change({ issueDate: v })} />
            </Field>
            {note ? null : (
              <Field label={t(kind === 'quote' ? 'invoices.paper.validUntil' : 'contacts.dueDate')}>
                <DateField value={draft.dueDate ?? ''} today={today} min={d.issueDate} future="ok" quick={false} onChange={(v) => { setOwnDue(true); change({ dueDate: v === '' ? null : v }); }} />
              </Field>
            )}
          </div>
          <LineEditor lines={d.lines} onChange={(lines) => change({ lines })} taxes={taxMap} offered={offered} taxIncluded={d.taxIncluded} usualTax={defaults?.taxId ?? null} suggestions={suggestions} problems={wrongLines} />
          {missing('lines') ? <p className="ppl-error" role="alert">{t('invoices.lines.missing')}</p> : null}
          {offered.length === 0 || d.lines.every((l) => l.taxId === null) ? null : <Switch label={t('invoices.taxIncluded')} checked={d.taxIncluded} onChange={(taxIncluded) => change({ taxIncluded })} />}
          {totals === undefined ? null : (
            <dl className="ppl-sums">
              {totals.discountMinor === 0 && totals.taxMinor === 0 ? null : <div><dt>{t('invoices.paper.subtotal')}</dt><dd><AmountText minor={totals.subtotalMinor} currency={currency} neutral /></dd></div>}
              {totals.discountMinor === 0 ? null : <div><dt>{t('invoices.paper.discount')}</dt><dd>−<AmountText minor={totals.discountMinor} currency={currency} neutral /></dd></div>}
              {doc?.taxes.filter((x) => x.rateBp > 0).map((x) => <div key={x.taxId}><dt>{x.name}</dt><dd><AmountText minor={x.amountMinor} currency={currency} neutral /></dd></div>)}
              <div className="ppl-sums__total"><dt>{t('invoices.paper.total')}</dt><dd><AmountText minor={totals.totalMinor} currency={currency} neutral size="l" /></dd></div>
            </dl>
          )}
          {wide ? null : <Button onClick={() => setLooking(true)}>{t('invoices.preview.see')}</Button>}
          {kind !== 'invoice' || accounts.length === 0 ? null : (
            <div className="ppl-paid">
              <Checkbox label={t('invoices.paidNow')} checked={paid} onChange={(on) => { setPaid(on); sheet.setDirty(true); }} />
              {paid ? <Field label={t('contacts.account.in')}><AccountPicker accounts={accounts} value={accountId} onChange={setAccount} /></Field> : null}
            </div>
          )}
          <Disclosure label={t('invoices.more')} open={extra}>
            <div className="ppl-form">
              {kind === 'quote' ? null : (
                <Field label={t('invoices.ncf')} id="inv-ncf" help={t('invoices.ncf.help')} {...(fiscalError === null ? {} : { error: fiscalError })}>
                  <Input value={d.fiscalNumber} maxLength={19} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => { setFiscalError(null); change({ fiscalNumber: e.currentTarget.value }); }} />
                </Field>
              )}
              {category === undefined ? null : (
                <Field label={category.label}>
                  <OptionPicker field={category} value={d.categoryOptionId} kinds={['income']} onChange={(categoryOptionId) => change({ categoryOptionId })} onClear={() => change({ categoryOptionId: null })} />
                </Field>
              )}
              <Field label={t('invoices.notes')}>
                <Textarea rows={3} value={d.notes} maxLength={2000} onChange={(e) => change({ notes: e.currentTarget.value })} />
              </Field>
            </div>
          </Disclosure>
          {id.current === null ? null : <Button variant="ghost" className="ppl-discard" loading={discard.isPending} onClick={() => { sheet.setDirty(false); discard.mutate(undefined, { onSuccess: () => sheet.back() }); }}>{t('invoices.discard')}</Button>}
        </div>
      )}
    </TaskFrame>
  );
}
