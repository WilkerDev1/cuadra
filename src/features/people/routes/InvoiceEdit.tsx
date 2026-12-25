// Escribir una factura, una cotización o una nota de crédito en su propia hoja: membrete, cliente, conceptos y total. Lo que
// no sale en el papel (si ya la pagó, la categoría) va aparte, al lado en ancho.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Eye, Trash2 } from 'lucide-react';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { bornOf, useProposed, type Proposed } from '../../../app/proposals/useProposed';
import { PaperView } from '../../../app/paper/PaperView';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, inForce, paperOf, type Id, type InvoiceDefaults, type InvoiceDetail, type InvoiceKind, type Tax } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Checkbox, DateField, Field, FieldGroup, FieldNote, Input, Menu, Skeleton, Textarea } from '../../../ui';
import { LineEditor, lineFieldId } from '../components/LineEditor';
import { PersonPick } from '../components/PersonPick';
import { draftOf, draftProblems, newLine, previewLines, recoverDraft, stillWrong, toContent, type Draft, type DraftProblem, type LineProblem } from '../logic/invoiceDraft';
import { invoicePaper } from '../paper/invoicePaper';
import { documentOf } from '../paper/sheet';
import { useListField, usePlace, useScreenPaperWords } from '../use';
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
  // «Cambiar» en una propuesta: el borrador llega con lo propuesto puesto.
  const { pending, proposed, onSaved } = useProposed();
  const start = useCuadraQuery({ ...queryDefs.invoiceDefaults(ws, { kind, contactId: saved.data?.contactId ?? person, date: saved.data?.issueDate ?? today }), enabled: invoiceId === undefined || saved.data !== undefined }).data;
  // El borrador se lee una vez: lo que se está escribiendo no lo pisa nada.
  const first = useRef<{ draft: Draft; saved: InvoiceDetail | null } | null>(null);
  if (saved.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  if (first.current === null) {
    if (pending || taxes === undefined || start === undefined || (invoiceId !== undefined && saved.data === undefined)) return <Skeleton rows={8} />;
    const sent = proposed === null ? null : proposedDraft(proposed, saved.data);
    first.current = {
      saved: saved.data ?? null,
      draft: sent ?? (saved.data !== undefined
        ? draftOf(saved.data)
        : { contactId: person, issueDate: start.issueDate, dueDate: start.dueDate, categoryOptionId: start.categoryOptionId, fiscalNumber: '', notes: '', taxIncluded: false, lines: [newLine(start.taxId)] }),
    };
  }
  if (first.current.saved !== null && first.current.saved.status !== 'draft') return <Banner tone="info">{t('errors.invoice_issued')}</Banner>;
  return <Editor kind={kind} initial={first.current.draft} saved={first.current.saved} taxes={taxes ?? []} start={start} onSent={onSaved} />;
}

/** El borrador que propone una IA: el nuevo entero, o el guardado con lo que cambia. */
function proposedDraft(p: Proposed, saved: InvoiceDetail | undefined): Draft | null {
  if (saved === undefined) {
    const born = bornOf<InvoiceDetail>(p, /^audit\.(invoice|quote)\.create$/)?.born;
    return born === undefined ? null : draftOf(born);
  }
  const changes = CHANGED.flatMap(([path, key]) => {
    const value = p.changeOf(saved.id, path);
    return value === undefined ? [] : [[key, value]];
  });
  return draftOf({ ...saved, ...(Object.fromEntries(changes) as Partial<InvoiceDetail>) });
}
const CHANGED = [['lines', 'lines'], ['notes', 'notes'], ['issue_date', 'issueDate'], ['due_date', 'dueDate'], ['contact_option_id', 'contactId'], ['category_option_id', 'categoryOptionId'], ['fiscal_number', 'fiscalNumber']] as const;

const STEPS = ['escribir'] as const;

function Editor({ kind, initial, saved, taxes, start, onSent }: { kind: InvoiceKind; initial: Draft; saved: InvoiceDetail | null; taxes: readonly Tax[]; start: InvoiceDefaults | undefined; onSent: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const sheet = useSheet();
  const task = useTask(STEPS);
  const { go } = usePlace();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const words = useScreenPaperWords();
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
        onSent();
        sheet.setDirty(false);
        go(`facturas/${r.value.id}`, true);
      },
      onError: (e) => {
        if (e.code !== 'fiscal_number_invalid' && e.code !== 'fiscal_number_used') return;
        setFiscalError(t(`invoices.ncf.${e.code === 'fiscal_number_used' ? 'used' : 'bad'}`));
        setLooking(false);
        requestAnimationFrame(() => document.getElementById('inv-ncf')?.focus());
      },
    });
  };
  const drop = () => {
    sheet.setDirty(false);
    discard.mutate(undefined, { onSuccess: () => sheet.back() });
  };
  const store = () => {
    if (d.contactId === null && toContent(draft).lines?.length === 0) {
      setShown([{ at: 'contact' }]);
      return focusFirst({ at: 'contact' });
    }
    keep.mutate(undefined, {
      onSuccess: () => {
        onSent();
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };

  const blank = defaults !== undefined && defaults.issuer.taxId === '' && defaults.issuer.address === '' && defaults.issuer.phone === '';
  const totals = doc?.totals;
  const next = defaults?.nextNumber ?? '';
  const taxed = offered.length > 0 && d.lines.some((l) => l.taxId !== null);
  const owes = contact === null || contact.owedMinor === 0 ? null : [t('contacts.owes', { amount: money(contact.owedMinor) }), contact.creditLimitMinor === null ? null : t('contacts.limit.of', { amount: money(contact.creditLimitMinor) })].filter((x) => x !== null).join(' · ');
  return (
    <TaskFrame
      task={task}
      labels={{ escribir: title }}
      primary={{ label: t(`invoices.issue.${kind}`, { number: next }), onSelect: send, loading: issue.isPending }}
      secondary={looking ? <Button variant="ghost" onClick={() => setLooking(false)}>{t('invoices.preview.back')}</Button> : <Button variant="ghost" loading={keep.isPending} onClick={store}>{t('invoices.keep')}</Button>}
    >
      {looking && paper !== null ? (
        <div className="ppl-preview">
          {/* Lo que se lee de verdad está en el formulario; aquí se ve cómo sale impreso. */}
          <PaperView paper={paper} label={t('invoices.preview')} />
          {blank ? <Button variant="ghost" onClick={() => go('ajustes/documentos')}>{t('invoices.issuer.add')}</Button> : null}
        </div>
      ) : (
        <div className="ppl-inv">
          <div className="ppl-inv__grid">
            <FieldGroup className="ppl-sheet">
              <div className="ppl-sheet__head">
                {defaults?.issuer.logoDataUrl == null ? null : <img src={defaults.issuer.logoDataUrl} alt="" />}
                <p className="ppl-sheet__from">
                  <strong>{defaults?.issuer.name}</strong>
                  {defaults === undefined || defaults.issuer.taxId === '' ? null : <span>{t('invoices.paper.rnc', { value: documentOf(defaults.issuer.taxId) })}</span>}
                </p>
                <p className="ppl-sheet__what">
                  <strong>{title}</strong>
                  <span className="num">{t('invoices.edit.number', { number: next })}</span>
                </p>
                <Menu
                  label={t('invoices.edit.more')}
                  items={[
                    { id: 'look', label: t('invoices.preview.see'), icon: Eye, onSelect: () => setLooking(true) },
                    ...(id.current === null ? [] : [{ id: 'discard', label: t('invoices.discard'), icon: Trash2, tone: 'danger' as const, disabled: discard.isPending, onSelect: drop }]),
                  ]}
                />
              </div>
              <Field className="ppl-sheet__who" label={t('invoices.customer')} id="inv-who" {...(missing('contact') ? { error: t('invoices.customer.missing') } : owes === null ? {} : { help: owes })}>
                {note ? <Input value={contact?.name ?? ''} readOnly /> : <PersonPick side="owed" value={d.contactId} onChange={(contactId) => change({ contactId })} onClear={() => change({ contactId: null })} />}
              </Field>
              <Field label={t('contacts.date')} half={!note} {...(note ? { className: 'ppl-sheet__who' } : {})}>
                <DateField value={d.issueDate} today={today} posting quick={false} onChange={(v) => v !== '' && change({ issueDate: v })} />
              </Field>
              {note ? null : (
                <Field label={t(kind === 'quote' ? 'invoices.paper.validUntil' : 'contacts.dueDate')} half>
                  <DateField value={draft.dueDate ?? ''} today={today} min={d.issueDate} future="ok" clearable onChange={(v) => { setOwnDue(true); change({ dueDate: v === '' ? null : v }); }} />
                </Field>
              )}
              <LineEditor lines={d.lines} onChange={(lines) => change({ lines })} taxes={taxMap} offered={offered} taxIncluded={d.taxIncluded} usualTax={defaults?.taxId ?? null} suggestions={suggestions} problems={wrongLines} />
              {missing('lines') ? <div className="ui-field ui-field--invalid" role="alert"><FieldNote id="inv-lines-bad">{t('invoices.lines.missing')}</FieldNote></div> : null}
              {taxed ? <Checkbox label={t('invoices.taxIncluded')} checked={d.taxIncluded} onChange={(taxIncluded) => change({ taxIncluded })} /> : null}
              {totals === undefined ? null : (
                <dl className="ui-field ppl-sums" data-half="wide">
                  {totals.discountMinor === 0 && totals.taxMinor === 0 ? null : <div><dt>{t('invoices.paper.subtotal')}</dt><dd><AmountText minor={totals.subtotalMinor} currency={currency} neutral /></dd></div>}
                  {totals.discountMinor === 0 ? null : <div><dt>{t('invoices.paper.discount')}</dt><dd>−<AmountText minor={totals.discountMinor} currency={currency} neutral /></dd></div>}
                  {doc?.taxes.filter((x) => x.rateBp > 0).map((x) => <div key={x.taxId}><dt>{x.name}</dt><dd><AmountText minor={x.amountMinor} currency={currency} neutral /></dd></div>)}
                  <div className="ppl-sums__total"><dt>{t('invoices.paper.total')}</dt><dd><AmountText minor={totals.totalMinor} currency={currency} neutral size="l" rule="double" /></dd></div>
                </dl>
              )}
              <Field label={t('invoices.notes')} half="wide">
                <Textarea value={d.notes} maxLength={2000} onChange={(e) => change({ notes: e.currentTarget.value })} />
              </Field>
            </FieldGroup>
            <FieldGroup className="ppl-inv__aside">
              {kind !== 'invoice' || accounts.length === 0 ? null : <Checkbox label={t('invoices.paidNow')} checked={paid} onChange={(on) => { setPaid(on); sheet.setDirty(true); }} />}
              {paid && kind === 'invoice' ? <Field label={t('contacts.account.in')}><AccountPicker accounts={accounts} value={accountId} onChange={setAccount} /></Field> : null}
              {category === undefined ? null : (
                <Field label={category.label}>
                  <OptionPicker field={category} value={d.categoryOptionId} kinds={['income']} onChange={(categoryOptionId) => change({ categoryOptionId })} onClear={() => change({ categoryOptionId: null })} />
                </Field>
              )}
              {kind === 'quote' ? null : (
                <Field label={t('invoices.ncf')} id="inv-ncf" help={t('invoices.ncf.help')} {...(fiscalError === null ? {} : { error: fiscalError })}>
                  <Input value={d.fiscalNumber} maxLength={19} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => { setFiscalError(null); change({ fiscalNumber: e.currentTarget.value }); }} />
                </Field>
              )}
            </FieldGroup>
          </div>
        </div>
      )}
    </TaskFrame>
  );
}
