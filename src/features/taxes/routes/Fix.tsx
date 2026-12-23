// /e/:ws/impuestos/arreglar (hoja): lo que falta, de uno en uno. Se arregla y sale el siguiente, sin volver a la lista.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { monthReady, playMoment, useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { guessTaxId, parseVoucher, shiftMonth, suggestPurchaseType, type FiscalIssue, type FiscalMonth, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, DoneMark, Field, FieldGroup, Input, List, ListItem, Meter, Select, SheetSave, Skeleton } from '../../../ui';
import { useFixes } from '../actions';
import { Failed } from '../components/bits';
import { useVoucherEntry, VoucherField } from '../components/VoucherField';
import { obligationHref, taxDefs, taxHref, useFiscalMonth, useTax } from '../data';
import { correctable, currentFix, fixesOf, fixKey, isForm, subjectOf, toFile, type Fix } from '../model';
import { VOID_CODES, useTypeOptions, useTaxWords } from '../words';
import '../taxes.css';

/** Lo dejado para luego, por espacio y mes: abrir un movimiento y volver no lo olvida. */
const LATER = new Map<string, ReadonlySet<string>>();

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const words = useTaxWords();
  const { month } = useFiscalMonth();
  const [search] = useSearchParams();
  const q = useTax(taxDefs.month(ws, month ?? ''), month !== undefined);
  const place = `${ws}|${month ?? ''}`;
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const { setTitle } = sheet;
  const asked = search.get('cual');
  useEffect(() => {
    const kept = new Set(LATER.get(place));
    // Pedida desde el mes, sale aunque antes se dejara para luego.
    if (asked !== null && kept.delete(asked)) LATER.set(place, kept);
    setLater(kept);
  }, [place, asked]);
  useEffect(() => {
    if (month !== undefined) setTitle(t('taxes.fix.titleOf', { month: words.month(month) }));
  }, [month, setTitle, t, words]);
  // Cuántos había al abrir: para ver que esto se acaba. Si aparece otro, el total crece.
  const most = useRef(0);
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (q.data === undefined || month === undefined) return <Skeleton rows={4} />;
  const list = fixesOf(q.data);
  most.current = Math.max(most.current, list.length);
  const fix = currentFix(list, later, asked);
  if (fix === null) return <Finished m={q.data} left={list.length} worked={most.current > list.length} again={() => { LATER.delete(place); setLater(new Set()); }} />;
  const skip = () => {
    const next = new Set([...later, fixKey(fix)]);
    LATER.set(place, next);
    setLater(next);
  };
  const waiting = list.filter((f) => later.has(fixKey(f))).length;
  const at = most.current - list.length + waiting + 1;
  return (
    <div className="tx-fix">
      {most.current < 2 ? null : (
        <div className="tx-fix__at">
          <span className="num">{t('taxes.fix.at', { n: at, of: most.current })}</span>
          <Meter value={(at - 1) / most.current} />
        </div>
      )}
      <Step key={fixKey(fix)} fix={fix} m={q.data} skip={skip} last={list.length - waiting === 1} />
    </div>
  );
}

function Finished({ m, left, worked, again }: { m: FiscalMonth; left: number; worked: boolean; again: () => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const words = useTaxWords();
  const name = words.month(m.month);
  const ready = left === 0;
  const play = useMoment('month_ready', null) === 'play';
  useEffect(() => {
    if (ready && worked) playMoment(monthReady(name));
  }, [ready, worked, name]);
  const next = toFile(m).find((o) => isForm(o.key));
  return (
    <div className="tx-finished">
      <DoneMark size="5rem" play={play} />
      <h3 className="t-headline">{ready ? t('taxes.fix.ready', { month: name }) : t('taxes.fix.left', { n: left })}</h3>
      <SheetSave>
        <div className="tx-do">
          {next === undefined || !ready ? null : <Button variant="primary" size="lg" fullWidth onClick={() => go(obligationHref(ws, next, m.month), { replace: true })}>{t('taxes.fix.see', { name: words.name(next) })}</Button>}
          {ready ? null : <Button variant="primary" size="lg" fullWidth onClick={again}>{t('taxes.fix.again')}</Button>}
          <Button size="lg" variant="ghost" fullWidth onClick={() => sheet.close()}>{t('taxes.fix.close')}</Button>
        </div>
      </SheetSave>
    </div>
  );
}

interface StepProps<F extends Fix = Fix> {
  fix: F;
  m: FiscalMonth;
  skip: () => void;
  /** No queda otro detrás. */
  last: boolean;
}
function Step(props: StepProps) {
  const { fix } = props;
  if (!('data' in fix)) return <TaxIdStep {...props} contactId={null} />;
  const step = { ...props, fix };
  switch (fix.fix.do) {
    case 'add_voucher':
    case 'edit_number':
      return fix.target === null ? <OpenStep {...step} /> : <VoucherStep {...step} />;
    case 'add_tax_id':
      return fix.fix.contactId === null ? <OpenStep {...step} /> : <TaxIdStep {...step} contactId={fix.fix.contactId} />;
    case 'set_type':
      return <TypeStep {...step} optionId={fix.fix.optionId} />;
    case 'set_modifies':
      return <ModifiesStep {...step} voucherId={fix.fix.voucherId} />;
    case 'vat_to_cost':
      return <CostStep {...step} voucherId={fix.fix.voucherId} amountMinor={fix.fix.amountMinor} />;
    case 'confirm_estimate':
      return <ConfirmStep {...step} voucherId={fix.fix.voucherId} />;
    case 'void_unused':
      return <GapStep {...step} from={fix.fix.from} to={fix.fix.to} />;
    default:
      return <OpenStep {...step} />;
  }
}

/** Todos los pasos son iguales: qué falta, de qué papel, el dato y dos botones. */
function Frame({ fix, title, children, save, saveLabel, busy, other, skip, last }: { fix: Fix; title: string; children?: ReactNode; save: () => void; saveLabel?: string; busy: boolean; other?: { label: string; run: () => void }; skip: () => void; last: boolean }) {
  const t = useT();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <h3>{title}</h3>
      {'data' in fix ? <Paper i={fix} /> : null}
      {children}
      <SheetSave>
        <div className="tx-do">
          <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>{saveLabel ?? t(last ? 'taxes.fix.save' : 'taxes.fix.saveNext')}</Button>
          <div className="tx-do__more">
            {other === undefined ? null : <Button onClick={other.run} disabled={busy}>{other.label}</Button>}
            <Button variant="ghost" onClick={skip}>{t('taxes.fix.later')}</Button>
          </div>
        </div>
      </SheetSave>
    </form>
  );
}

/** De qué se habla: el movimiento, tal como se anotó. */
function Paper({ i }: { i: FiscalIssue }) {
  const currency = useCurrency();
  const words = useTaxWords();
  const t = useT();
  if (i.code === 'own_gap') return null;
  const count = Number(i.data['count'] ?? 1);
  const subject = subjectOf(i);
  const who = i.code === 'untyped' && count > 1 ? t('taxes.fix.purchases', { n: count }) : subject.who;
  const number = i.data['number'];
  return (
    <div className="tx-paper">
      <p className="tx-paper__what">{subject.name}</p>
      <AmountText minor={i.totalMinor} currency={currency} size="m" neutral />
      <p className="tx-paper__meta num">{[who, words.date(i.date), typeof number === 'string' && number !== '' && number !== subject.name ? number : null].filter(Boolean).join(' · ')}</p>
    </div>
  );
}

function useOpen(i: FiscalIssue) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const { ref } = i;
  return ref === null ? {} : { other: { label: t(ref.type === 'movement' ? 'taxes.fix.open' : 'taxes.fix.openOther'), run: () => go(hrefFor(ref, ws)) } };
}

function VoucherStep({ fix, skip, last }: StepProps<FiscalIssue>) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const missing = fix.fix.do === 'add_voucher';
  const suggestion = fix.fix.do === 'edit_number' ? fix.fix.suggestion : null;
  const entry = useVoucherEntry(suggestion ?? (missing ? '' : String(fix.data['number'] ?? '')));
  const [busy, setBusy] = useState(false);
  const target = fix.target!;
  const run = async (what: Promise<boolean>) => {
    setBusy(true);
    await what;
    setBusy(false);
  };
  const save = () => {
    if (entry.reading !== null) return void run(fixes.attachEcf(target, entry.text));
    if (entry.number !== null) return void run(fixes.attach(target, entry.number));
    if (!entry.busy) entry.setError(t(entry.text.trim() === '' ? 'taxes.fix.bad.empty' : 'taxes.fix.bad.voucher'));
  };
  const open = useOpen(fix);
  return (
    <Frame
      fix={fix}
      title={words.issue(fix)}
      save={save}
      busy={busy}
      skip={skip}
      last={last}
      {...(missing ? { other: { label: t('taxes.fix.none.voucher'), run: () => void run(fixes.none(target)) } } : open)}
    >
      <VoucherField entry={entry} label={t('taxes.fix.voucher')} expectedMinor={fix.totalMinor} autoFocus={missing} />
    </Frame>
  );
}

/** El mío o el de quien vendió. */
function TaxIdStep({ fix, skip, last, contactId }: StepProps & { contactId: Id | null }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Uno que no cuadra se admite a la segunda: hay documentos viejos que no siguen la regla.
  const warned = useRef('');
  const name = 'data' in fix ? (fix.contact?.name ?? '') : '';
  const save = async () => {
    const id = guessTaxId(text);
    if (id === null) return setError(t('contacts.taxId.length'));
    if (id.problem === 'digit' && warned.current !== id.value) {
      warned.current = id.value;
      return setError(t('contacts.taxId.digit'));
    }
    setBusy(true);
    await (contactId === null ? fixes.ownTaxId({ kind: id.kind, value: id.value }) : fixes.taxId(contactId, id.value, warned.current === id.value));
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={'data' in fix ? words.issue(fix) : t('taxes.fix.own')} save={() => void save()} busy={busy} skip={skip} last={last}>
      <FieldGroup>
        <Field label={contactId === null ? t('taxes.profile.taxId') : t('taxes.fix.taxIdOf', { name })} {...(error === null ? {} : { error })}>
          <Input format="taxId" value={text} onChange={(e) => { setText(e.currentTarget.value); setError(null); }} autoFocus className="num" />
        </Field>
      </FieldGroup>
    </Frame>
  );
}

/** Una respuesta por categoría vale para todas sus compras, las de antes y las que vengan. */
function TypeStep({ fix, skip, last, optionId }: StepProps<FiscalIssue> & { optionId: Id }) {
  const t = useT();
  const ws = useWorkspaceId();
  const fixes = useFixes();
  const options = useTypeOptions('purchase');
  const label = useTax(taxDefs.categories(ws)).data?.find((c) => c.optionId === optionId)?.label;
  const [picked, setPicked] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  if (label === undefined) return <Skeleton rows={2} />;
  const value = picked ?? String(suggestPurchaseType(label) ?? '');
  const save = async () => {
    if (value === '') return setWrong(true);
    setBusy(true);
    await fixes.type(optionId, { purchaseType: Number(value) }, label);
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={t('taxes.fix.typeOf', { label })} save={() => void save()} busy={busy} skip={skip} last={last}>
      <FieldGroup>
        <Field label={t('taxes.types.purchase')} {...(wrong ? { error: t('taxes.fix.bad.type') } : {})} {...(picked === null && value !== '' ? { aside: t('taxes.types.suggested') } : {})}>
          <Select value={value} onChange={(v) => { setPicked(v); setWrong(false); }} options={options} {...(value === '' ? { placeholder: t('taxes.types.pick') } : {})} />
        </Field>
      </FieldGroup>
    </Frame>
  );
}

/** La nota no dice qué papel corrige: los de esa persona, a un toque; si es de otro mes, se escribe. */
function ModifiesStep({ fix, m, skip, last, voucherId }: StepProps<FiscalIssue> & { voucherId: Id }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const fixes = useFixes();
  const words = useTaxWords();
  // La nota suele llegar en el mes de la factura o en el siguiente.
  const here = useTax(taxDefs.documents(ws, m.month)).data ?? [];
  const before = useTax(taxDefs.documents(ws, shiftMonth(m.month, -1))).data ?? [];
  const near = correctable([...here, ...before], fix).slice(0, 4);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const put = async (number: string) => {
    setBusy(true);
    await fixes.modifies(voucherId, number);
    setBusy(false);
  };
  const save = () => {
    const parsed = parseVoucher(text);
    if (parsed.ok) return void put(parsed.value.value);
    setError(t(text.trim() === '' ? 'taxes.fix.bad.empty' : 'taxes.fix.bad.voucher'));
  };
  return (
    <Frame fix={fix} title={t('taxes.fix.modifies')} save={save} busy={busy} skip={skip} last={last} {...useOpen(fix)}>
      {near.length === 0 ? null : (
        <List label={t('taxes.fix.modifies.of', { name: fix.contact?.name ?? '' })}>
          {near.map((d) => (
            <ListItem key={d.id} title={<span className="num">{d.number}</span>} meta={[words.date(d.date), d.description].filter((x) => x !== '').join(' · ')} trailing={<AmountText minor={d.totalMinor} currency={currency} neutral />} onOpen={() => void put(d.number!)} />
          ))}
        </List>
      )}
      <FieldGroup>
        <Field label={t('taxes.fix.modifies.number')} {...(error === null ? {} : { error })}>
          <Input value={text} onChange={(e) => { setText(e.currentTarget.value); setError(null); }} placeholder="B0100000123" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="num" />
        </Field>
      </FieldGroup>
    </Frame>
  );
}

function CostStep({ fix, skip, last, voucherId, amountMinor }: StepProps<FiscalIssue> & { voucherId: Id; amountMinor: number }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await fixes.toCost(voucherId, amountMinor);
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => void save()} saveLabel={t('taxes.fix.toCost', { amount: words.money(amountMinor) })} busy={busy} skip={skip} last={last} {...useOpen(fix)}>
      <p>{t('taxes.fix.cost')}</p>
    </Frame>
  );
}

function ConfirmStep({ fix, skip, last, voucherId }: StepProps<FiscalIssue> & { voucherId: Id }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await fixes.confirm(voucherId);
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={t('taxes.fix.estimate', { amount: words.money(Number(fix.data['vat'] ?? 0)) })} save={() => void save()} saveLabel={t('taxes.fix.right')} busy={busy} skip={skip} last={last} {...useOpen(fix)}>
      <p>{t('taxes.fix.estimateWhy')}</p>
    </Frame>
  );
}

/** Números tuyos que no están en el libro: o se perdieron, y van al 608, o falta anotar la venta. */
function GapStep({ fix, skip, last, from, to }: StepProps<FiscalIssue> & { from: string; to: string }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [code, setCode] = useState('4');
  const [busy, setBusy] = useState(false);
  const n = Number(fix.data['count'] ?? 1);
  const save = async () => {
    setBusy(true);
    await fixes.voidUnused({ from, to, date: fix.date, code: Number(code) });
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => void save()} saveLabel={t('taxes.unused.save', { n })} busy={busy} skip={skip} last={last}>
      <p className="tx-range num">{from === to ? from : `${from} – ${to}`}</p>
      <p>{t('taxes.unused.why')}</p>
      <FieldGroup>
        <Field label={t('invoices.void.code')}>
          <Select value={code} onChange={setCode} options={VOID_CODES.map((c) => ({ value: String(c), label: t(`invoices.void.code.${c}`) }))} />
        </Field>
      </FieldGroup>
    </Frame>
  );
}

/** Lo que solo se arregla en su ficha. */
function OpenStep({ fix, skip, last, m }: StepProps<FiscalIssue>) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { ref } = fix;
  const { base, amount, expected, total, notes } = fix.data;
  const said =
    fix.code === 'vat_unusual' ? t('taxes.fix.unusual', { base: words.money(Number(base)), amount: words.money(Number(amount)), expected: words.money(Number(expected)) })
    : fix.code === 'notes_exceed' ? t('taxes.fix.exceed', { total: words.money(Number(total)), notes: words.money(Number(notes)) })
    : null;
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => (ref === null ? go(taxHref(ws, '', m.month)) : go(hrefFor(ref, ws)))} saveLabel={t(ref?.type === 'movement' ? 'taxes.fix.open' : 'taxes.fix.openOther')} busy={false} skip={skip} last={last}>
      {said === null ? null : <p>{said}</p>}
      {fix.others.length === 0 ? null : (
        <List label={t('taxes.fix.others')}>
          {fix.others.map((o, i) => <ListItem key={o.id} title={t('taxes.fix.other', { n: i + 2 })} chevron href={hrefOf(hrefFor(o, ws))} onOpen={() => go(hrefFor(o, ws))} />)}
        </List>
      )}
    </Frame>
  );
}
