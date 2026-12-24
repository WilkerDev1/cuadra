// /e/:ws/impuestos/comprobante/:id (hoja): lo que dice el papel de un movimiento. El ITBIS tal como viene impreso, que no
// siempre es la tasa sobre el total (propina, partes exentas); la propina y los demás cargos; y, si toca, lo del pago al
// exterior o la casilla de lo retenido. Lo que se pagó no cambia.
import { useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { formatTaxId, isVatWithholding, printedTaxes, type Id, type Minor, type Tax, type Voucher } from '../../../core';
import { useT } from '../../../i18n';
import { formatPeriod } from '../../../i18n/format';
import { AmountText, Button, EmptyState, Field, FieldGroup, SheetSave, Skeleton } from '../../../ui';
import { dots, paperLock, paperOver } from '../model';
import { useFixes, type PaperInput } from '../actions';
import { Failed, focusBad } from '../components/bits';
import { BoxField, ForeignFields, useForeign } from '../components/VoucherData';
import { taxDefs, useCurrent, useTax, type PaperData } from '../data';
import { useTaxWords } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const { id = '' } = useParams();
  const ws = useWorkspaceId();
  const q = useTax(taxDefs.paper(ws, id));
  const data = useCurrent(q, id);
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (data === undefined || data.tx.id !== id) return <Skeleton rows={4} />;
  const { voucher } = data;
  if (voucher === null || voucher.number === null) return <EmptyState message={t('taxes.voucher.none')} />;
  return <Form key={voucher.id} {...data} voucher={voucher} />;
}

type Amount = { minor: Minor | null; ok: boolean };
const EXTRAS = [['tipMinor', 'taxes.voucher.tip'], ['selectiveMinor', 'taxes.voucher.selective'], ['otherTaxesMinor', 'taxes.voucher.other']] as const;

function Form({ tx, voucher, taxes, contact, closedThrough, others }: PaperData & { voucher: Voucher }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const words = useTaxWords();
  const currency = useCurrency();
  const fixes = useFixes();
  const rules = new Map<Id, Tax>(taxes.map((x) => [x.id, x]));
  const lines = tx.taxes.map(({ taxId, baseMinor, amountMinor }) => ({ taxId, baseMinor, amountMinor }));
  const vatLines = lines.filter((l) => rules.get(l.taxId)?.kind === 'vat');
  // Sin ITBIS marcado se ofrece el de la tasa general, en cero.
  const general = taxes.find((x) => x.key === 'itbis_18')?.id;
  const offered: Id[] = vatLines.length > 0 ? vatLines.map((l) => l.taxId) : general === undefined ? [] : [general];
  // Solo se guarda lo que la persona escribió, y lo demás enseña el libro de ahora: con la hoja abierta puede llegar un
  // «Deshacer» o un cambio, y escribir lo que había al abrir lo desharía.
  const [typedVat, setVat] = useState<Record<Id, Amount>>({});
  const [typed, setExtra] = useState<Partial<Record<(typeof EXTRAS)[number][0], Amount>>>({});
  const vat: Record<Id, Amount> = Object.fromEntries(offered.map((taxId) => [taxId, typedVat[taxId] ?? { minor: vatLines.find((l) => l.taxId === taxId)?.amountMinor ?? 0, ok: true }]));
  const extra = Object.fromEntries(EXTRAS.map(([key]) => [key, typed[key] ?? { minor: voucher[key], ok: true }])) as Record<(typeof EXTRAS)[number][0], Amount>;
  const abroad = /^(?:B17|E47)/.test(voucher.number ?? '');
  const held = lines.filter((l) => {
    const rule = rules.get(l.taxId);
    return rule?.kind === 'withholding';
  });
  const allVatHeld = tx.direction === 'out' && !abroad && !/^(?:B11|E41)/.test(voucher.number ?? '') && held.some((l) => {
    const rule = rules.get(l.taxId)!;
    return isVatWithholding(rule) && rule.rateBp === 10_000;
  });
  const [typedBox, setBox] = useState<string | null>(null);
  const box = typedBox ?? (voucher.extra.withholdingBox === undefined ? '' : String(voucher.extra.withholdingBox));
  const withheldIsr = held.some((l) => !isVatWithholding(rules.get(l.taxId)!));
  const foreign = useForeign(voucher.extra.foreign, contact, withheldIsr);
  const [typedForeign, setTypedForeign] = useState(false);
  const [touched, setTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const why = paperLock(tx.date, voucher, closedThrough);
  const locked = why !== null;
  const reason = why === 'paper' ? t('taxes.voucher.closedMonth', { month: formatPeriod(`${voucher.reportMonth}-01`, 'month') }) : t('taxes.voucher.closed');
  const bad = (a: Amount) => !a.ok || (a.minor ?? 0) < 0;
  const sum = (list: Amount[]) => list.reduce((s, a) => s + (a.minor ?? 0), 0);
  const over = paperOver({ amountMinor: tx.amountMinor, vatMinor: sum(Object.values(vat)) }, sum(Object.values(extra)), others);
  const change = (run: () => void) => {
    run();
    setTouched(true);
    sheet.setDirty(true);
  };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return go(resolveTo('workspace', 'cierres', ws));
    focusBad(e.currentTarget);
    setTried(true);
    if (Object.values(vat).some(bad) || Object.values(extra).some(bad) || over || (abroad && touched && foreign.input === null)) return;
    const input: PaperInput = {};
    const amounts = new Map(offered.map((taxId) => [taxId, vat[taxId]!.minor ?? 0]));
    if (offered.some((taxId) => amounts.get(taxId) !== (vatLines.find((l) => l.taxId === taxId)?.amountMinor ?? 0))) input.taxes = { id: tx.id, next: printedTaxes(tx.amountMinor, lines, amounts, rules), before: lines };
    const next: NonNullable<PaperInput['voucher']>['next'] = {};
    for (const [key] of EXTRAS) if (typed[key] !== undefined && (extra[key].minor ?? 0) !== voucher[key]) next[key] = extra[key].minor ?? 0;
    if (allVatHeld && box !== '' && Number(box) !== voucher.extra.withholdingBox) next.extra = { withholdingBox: Number(box) };
    if (Object.keys(next).length > 0) input.voucher = { id: voucher.id, next };
    if (abroad && foreign.input !== null && (typedForeign || voucher.extra.foreign === undefined)) input.foreign = { voucherId: voucher.id, ...foreign.input };
    if (Object.keys(input).length === 0) return sheet.back();
    setBusy(true);
    const ok = await fixes.paper(input);
    setBusy(false);
    if (ok) {
      sheet.setDirty(false);
      sheet.back();
    }
  };
  const money = (label: ReactNode, value: Amount, set: (a: Amount) => void, more: { lock?: boolean; error?: string } = {}) => (
    <Field label={label} {...(more.lock === true ? { lock: reason } : {})} {...(more.error === undefined ? {} : { error: more.error })}>
      <MoneyInput value={value.minor} readOnly={locked} onChange={(minor, ok) => change(() => set({ minor, ok }))} />
    </Field>
  );
  return (
    <form className="tx-step" onSubmit={(e) => void submit(e)} noValidate>
      <div className="tx-paper">
        <p className="tx-paper__what">{tx.description === '' ? (contact?.name ?? voucher.number) : tx.description}</p>
        <AmountText minor={tx.amountMinor} currency={currency} size="m" neutral />
        <p className="tx-paper__meta num">{dots([contact?.name, contact?.taxId == null ? null : formatTaxId(contact.taxId), words.date(tx.date), voucher.number])}</p>
      </div>
      <FieldGroup>
        {offered.map((taxId, i) => (
          <span key={taxId} className="tx-field">
            {money(offered.length === 1 ? t('taxes.voucher.vat') : (rules.get(taxId)?.name ?? ''), vat[taxId]!, (a) => setVat((v) => ({ ...v, [taxId]: a })), { lock: locked && i === 0, ...(tried && bad(vat[taxId]!) ? { error: t('taxes.voucher.bad.amount') } : tried && over && i === 0 ? { error: t('taxes.voucher.bad.over') } : {}) })}
          </span>
        ))}
        {EXTRAS.map(([key, label]) => (
          <span key={key} className="tx-field">
            {money(t(label), extra[key], (a) => setExtra((v) => ({ ...v, [key]: a })), tried && bad(extra[key]) ? { error: t('taxes.voucher.bad.amount') } : {})}
          </span>
        ))}
      </FieldGroup>
      {allVatHeld && !locked ? (
        <FieldGroup>
          <BoxField kind={contact?.taxId?.kind ?? null} value={box} onChange={(v) => change(() => setBox(v))} />
        </FieldGroup>
      ) : null}
      {abroad && !locked ? <ForeignFields entry={{ ...foreign, set: (p) => change(() => { foreign.set(p); setTypedForeign(true); }), setTaxId: (v) => change(() => { foreign.setTaxId(v); setTypedForeign(true); }) }} contact={contact} withheld={withheldIsr} tried={tried && touched} /> : null}
      {locked ? null : <p className="tx-note">{t('taxes.voucher.paid', { amount: words.money(tx.amountMinor) })}</p>}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>{t(locked ? 'taxes.voucher.closings' : 'taxes.voucher.save')}</Button>
      </SheetSave>
    </form>
  );
}
