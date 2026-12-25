// /e/:ws/impuestos/arreglar (hoja): lo que falta, de uno en uno. Se arregla y sale el siguiente, sin volver a la lista.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { monthReady, playMoment, useMoment } from '../../../app/moments';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { guessTaxId, parseVoucher, shiftMonth, suggestPurchaseType, type ContactDetail, type FiscalIssue, type FiscalMonth, type Id, type Minor, type RepeatedCopy, type VoucherExtra } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, DoneMark, EmptyState, Field, FieldGroup, Input, List, ListItem, Meter, Radio, Select, SheetSave, Skeleton } from '../../../ui';
import { useFixes } from '../actions';
import { Failed, useFocusWhenLost } from '../components/bits';
import { BoxField, ForeignFields, useForeign } from '../components/VoucherData';
import { useVoucherEntry, VoucherField } from '../components/VoucherField';
import { obligationHref, taxDefs, taxHref, useCurrent, useFiscalMonth, useTax } from '../data';
import { correctable, currentFix, dots, fixesOf, fixKey, heldIsr, isForm, locksWhenClosed, paperOf, subjectOf, toFile, type Fix } from '../model';
import { VOID_CODES, useTypeOptions, useTaxWords } from '../words';
import '../taxes.css';

interface Shown {
  keys: ReadonlySet<string>;
  key: string | null;
  paper: string | null;
}
/** Lo que frena un archivo y se corrige en los datos del comprobante. */
const PRINTED = /^(vat_|tip_)/;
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
  // Sin esperar a lo de ahora, sale un momento un paso ya arreglado y la cuenta lo da por uno más.
  const m = useCurrent(q, month ?? '');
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
  // La cuenta es por movimiento, no por aviso: poner un comprobante puede destapar el dato que le falta, y eso es el mismo
  // que se estaba mirando. Así se sigue con él y la barra no vuelve atrás.
  const seen = useRef(new Set<string>());
  const before = useRef<Shown>({ keys: new Set(), key: null, paper: null });
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (m === undefined || month === undefined) return <Skeleton rows={4} />;
  // Sin datos fiscales no se sabe qué hay que completar.
  if (m.profile === null) return <NoProfile month={month} />;
  const list = fixesOf(m);
  for (const f of list) seen.current.add(paperOf(f));
  // Si vuelve algo de otro papel es que se deshizo lo último: se va a ello, como la primera vez.
  const came = before.current.keys.size > 0 && list.some((f) => !before.current.keys.has(fixKey(f)) && paperOf(f) !== before.current.paper);
  const fix = currentFix(list, later, asked, came ? undefined : before.current);
  before.current = { keys: new Set(list.map(fixKey)), key: fix === null ? null : fixKey(fix), paper: fix === null ? null : paperOf(fix) };
  const open = new Set(list.map(paperOf));
  if (fix === null) return <Finished m={m} left={list.length} worked={seen.current.size > open.size} again={() => { LATER.delete(place); setLater(new Set()); }} />;
  const skip = () => {
    const next = new Set([...later, fixKey(fix)]);
    LATER.set(place, next);
    before.current = { keys: before.current.keys, key: null, paper: null };
    setLater(next);
  };
  const waiting = list.filter((f) => later.has(fixKey(f)));
  const total = seen.current.size;
  const at = Math.min(total, total - open.size + new Set(waiting.map(paperOf)).size + 1);
  return (
    <div className="tx-fix">
      {total < 2 ? null : (
        <div className="tx-fix__at">
          <span className="num">{t('taxes.fix.at', { n: at, of: total })}</span>
          <Meter value={(at - 1) / total} />
        </div>
      )}
      <Step key={fixKey(fix)} fix={fix} m={m} skip={skip} last={list.length - waiting.length === 1} />
    </div>
  );
}

function NoProfile({ month }: { month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  return <EmptyState message={t('taxes.steps.noProfile')} action={<Button variant="filled" onClick={() => go(taxHref(ws, '', month))}>{t('taxes.settings.start')}</Button>} />;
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
  const heading = useFocusWhenLost<HTMLHeadingElement>(null, true);
  useEffect(() => {
    if (ready && worked) playMoment(monthReady(name));
  }, [ready, worked, name]);
  const next = toFile(m).find((o) => isForm(o.key));
  return (
    <div className="tx-finished">
      <DoneMark size="5rem" play={play} />
      <h3 ref={heading} className="t-headline">{ready ? t('taxes.fix.ready', { month: name }) : t('taxes.fix.left', { n: left })}</h3>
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
  const { fix, m } = props;
  if (!('data' in fix)) return <TaxIdStep {...props} contactId={null} />;
  const step = { ...props, fix };
  if (m.closedThrough !== null && fix.date <= m.closedThrough && locksWhenClosed(fix.fix.do)) return <ClosedStep {...step} />;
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
    case 'set_withholding_box':
      return <BoxStep {...step} voucherId={fix.fix.voucherId} />;
    case 'voucher_data':
      return <ForeignStep {...step} voucherId={fix.fix.voucherId} />;
    case 'card_withheld':
      return <CardStep {...step} suggestedMinor={fix.fix.suggestedMinor} />;
    default:
      return fix.code === 'repeated' ? <RepeatedStep {...step} /> : <OpenStep {...step} />;
  }
}

/** Todos los pasos son iguales: qué falta, de qué papel, el dato y dos botones. */
function Frame({ fix, title, children, save, saveLabel, busy, other, skip, last, paper = true }: { fix: Fix; title: string; /** false: el paso ya enseña de qué movimientos habla. */ paper?: boolean; children?: ReactNode; save: () => void; saveLabel?: string; busy: boolean; other?: { label: string; run: () => void }; skip: () => void; last: boolean }) {
  const t = useT();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };
  // El paso anterior se fue con el foco dentro: que caiga en este.
  const heading = useFocusWhenLost<HTMLHeadingElement>(null, true);
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <h3 ref={heading}>{title}</h3>
      {paper && 'data' in fix ? <Paper i={fix} /> : null}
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
  if (i.code === 'own_gap' || i.code === 'card_withheld' || i.code === 'it1_check') return null;
  const count = Number(i.data['count'] ?? 1);
  const subject = subjectOf(i);
  const who = i.code === 'untyped' && count > 1 ? t('taxes.fix.purchases', { n: count }) : subject.who;
  const number = i.data['number'];
  return (
    <div className="tx-paper">
      <p className="tx-paper__what">{subject.name}</p>
      <AmountText minor={i.totalMinor} currency={currency} size="m" neutral />
      <p className="tx-paper__meta num">{dots([who, words.date(i.date), typeof number === 'string' && number !== '' && number !== subject.name ? number : null])}</p>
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
      return setError(t('contacts.taxId.digit', { button: t(last ? 'taxes.fix.save' : 'taxes.fix.saveNext') }));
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
            <ListItem key={d.id} title={<span className="num">{d.number}</span>} meta={dots([words.date(d.date), d.description])} trailing={<AmountText minor={d.totalMinor} currency={currency} neutral />} onOpen={() => void put(d.number!)} />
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

/** El mismo número en dos sitios: o es una factura pagada en partes, o uno está mal escrito. */
function RepeatedStep({ fix, m, skip, last }: StepProps<FiscalIssue>) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const fixes = useFixes();
  const words = useTaxWords();
  const copies = fix.copies ?? [];
  const locked = (c: RepeatedCopy) => m.closedThrough !== null && c.date <= m.closedThrough;
  const editable = copies.filter((c) => c.target !== null && 'transactionId' in c.target && !locked(c));
  const canUnite = fix.unite === true && !copies.some(locked);
  const [correcting, setCorrecting] = useState(false);
  const [picked, setPicked] = useState(() => (editable.find((c) => c.ref.id === fix.ref?.id) ?? editable.at(-1))?.ref.id);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (what: Promise<boolean>) => {
    setBusy(true);
    await what;
    setBusy(false);
  };
  const number = String(fix.data['number'] ?? '');
  const name = (c: RepeatedCopy) => c.description || fix.contact?.name || number;
  const amount = (c: RepeatedCopy) => <AmountText minor={c.totalMinor} currency={currency} neutral />;
  const renaming = editable.length > 0 && (correcting || !canUnite);
  const [first, ...others] = copies;
  const unite = () => void run(fixes.unite(first!.voucherId!, others.map((c) => c.target!)));
  const renumber = () => {
    const parsed = parseVoucher(text);
    if (!parsed.ok) return setError(t(text.trim() === '' ? 'taxes.fix.bad.empty' : 'taxes.fix.bad.voucher'));
    if (parsed.value.value === number) return setError(t('taxes.same.still'));
    void run(fixes.renumber(picked!, parsed.value.value));
  };
  const open = () => go(hrefFor(fix.ref!, ws));
  const [save, saveLabel] = renaming ? [renumber, undefined] : canUnite ? [unite, t('taxes.same.yes')] : [open, t(fix.ref?.type === 'movement' ? 'taxes.fix.open' : 'taxes.fix.openOther')];
  // Se informa en el mes de la fecha del comprobante, que es la del primero.
  const month = first !== undefined && copies.some((c) => c.date.slice(0, 7) !== first.date.slice(0, 7)) ? first.date.slice(0, 7) : null;
  return (
    <Frame
      fix={fix}
      paper={false}
      title={words.issue(fix)}
      save={save}
      {...(saveLabel === undefined ? {} : { saveLabel })}
      busy={busy}
      skip={skip}
      last={last}
      {...(canUnite && editable.length > 0 ? { other: { label: t(correcting ? 'taxes.same.back' : 'taxes.same.fix'), run: () => { setCorrecting(!correcting); setError(null); } } } : {})}
    >
      <p className="tx-note num">{dots([fix.contact?.name, number])}</p>
      {renaming ? (
        <>
          <fieldset className="tx-pick">
            <legend>{t('taxes.same.which')}</legend>
            {copies.map((c) => (
              <Radio
                key={c.voucherId ?? c.ref.id}
                name="copy"
                label={<span className="tx-pick__row"><span>{name(c)}</span>{amount(c)}</span>}
                description={words.date(c.date)}
                checked={picked === c.ref.id}
                disabled={!editable.includes(c)}
                onSelect={() => setPicked(c.ref.id)}
              />
            ))}
          </fieldset>
          <FieldGroup>
            <Field label={t('taxes.same.number')} {...(error === null ? {} : { error })}>
              <Input value={text} onChange={(e) => { setText(e.currentTarget.value); setError(null); }} placeholder="B0100000123" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="num" />
            </Field>
          </FieldGroup>
        </>
      ) : (
        <>
          <List label={t('taxes.fix.others')}>
            {copies.map((c) => (
              <ListItem key={c.voucherId ?? c.ref.id} wrap title={name(c)} meta={words.date(c.date)} trailing={amount(c)} href={hrefOf(hrefFor(c.ref, ws))} onOpen={() => go(hrefFor(c.ref, ws))} />
            ))}
          </List>
          {canUnite && month !== null ? <p className="tx-note">{t('taxes.same.month', { month: words.month(month) })}</p> : null}
        </>
      )}
    </Frame>
  );
}

/** Lo que solo se arregla en su ficha, en los datos del comprobante o en la hoja. */
function OpenStep({ fix, skip, last, m }: StepProps<FiscalIssue>) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { ref } = fix;
  const { base, amount, expected, total, notes, file } = fix.data;
  const said =
    fix.code === 'vat_unusual' ? t('taxes.fix.unusual', { base: words.money(Number(base)), amount: words.money(Number(amount)), expected: words.money(Number(expected)) })
    : fix.code === 'notes_exceed' ? t('taxes.fix.exceed', { total: words.money(Number(total)), notes: words.money(Number(notes)) })
    : fix.code === 'withheld_ecf' ? t('taxes.fix.ecfWhy')
    : null;
  // El ITBIS y la propina de un movimiento se corrigen en los datos de su comprobante, sin rehacerlo.
  const printed = ref?.type === 'movement' && (fix.code === 'vat_unusual' || (typeof file === 'string' && PRINTED.test(file)));
  const [label, run] =
    fix.fix.do === 'review_sheet' ? [t('taxes.fix.sheet'), () => go(taxHref(ws, 'it1', m.month))]
    : ref === null ? [t('taxes.fix.openOther'), () => go(taxHref(ws, '', m.month))]
    : printed ? [t('taxes.voucher.fix'), () => go(taxHref(ws, `comprobante/${ref.id}`, m.month))]
    : [t(ref.type === 'movement' ? 'taxes.fix.open' : 'taxes.fix.openOther'), () => go(hrefFor(ref, ws))];
  return (
    <Frame fix={fix} title={words.issue(fix)} save={run} saveLabel={label} busy={false} skip={skip} last={last}>
      {said === null ? null : <p>{said}</p>}
      {fix.others.length === 0 ? null : (
        <List label={t('taxes.fix.others')}>
          {fix.others.map((o, i) => <ListItem key={o.id} title={t('taxes.fix.other', { n: i + 2 })} chevron href={hrefOf(hrefFor(o, ws))} onOpen={() => go(hrefFor(o, ws))} />)}
        </List>
      )}
    </Frame>
  );
}

/** El mes está cerrado: se ve qué falta y por qué no se puede poner aquí. */
function ClosedStep({ fix, m, skip, last }: StepProps<FiscalIssue>) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const number = fix.data['number'];
  // Los números perdidos no son un papel: se enseña cuáles son, sin abrir la venta de al lado.
  const gap = fix.fix.do === 'void_unused' ? fix.fix : null;
  const open = useOpen(fix);
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => go(resolveTo('workspace', 'cierres', ws))} saveLabel={t('taxes.voucher.closings')} busy={false} skip={skip} last={last} {...(gap === null ? open : {})}>
      {fix.fix.do === 'card_withheld' ? (
        <FieldGroup>
          <Field label={t('taxes.card.amount')} lock={t('taxes.card.closed')}>
            <MoneyInput value={m.cardWithheldMinor} readOnly onChange={() => {}} />
          </Field>
        </FieldGroup>
      ) : gap === null ? (
        <FieldGroup>
          <Field label={t('taxes.col.number')} lock={t('taxes.voucher.closed')}>
            <Input value={typeof number === 'string' ? number : ''} readOnly className="num" />
          </Field>
        </FieldGroup>
      ) : (
        <>
          <p className="tx-range num">{gap.from === gap.to ? gap.from : `${gap.from} – ${gap.to}`}</p>
          <p>{t('taxes.unused.closed', { n: Number(fix.data['count'] ?? 1) })}</p>
        </>
      )}
    </Frame>
  );
}

/** Se le retuvo todo el ITBIS y la casilla depende de qué fue. Se contesta una vez por persona. */
function BoxStep({ fix, skip, last, voucherId }: StepProps<FiscalIssue> & { voucherId: Id }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [box, setBox] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (box === '') return setWrong(true);
    setBusy(true);
    await fixes.box(voucherId, Number(box));
    setBusy(false);
  };
  const kind = fix.data['kind'];
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => void save()} busy={busy} skip={skip} last={last} {...useOpen(fix)}>
      <p>{t('taxes.vatOf', { amount: words.money(Number(fix.data['withheld'] ?? 0)) })}</p>
      <FieldGroup>
        <BoxField kind={typeof kind === 'string' ? kind : null} value={box} onChange={(v) => { setBox(v); setWrong(false); }} error={wrong} />
      </FieldGroup>
    </Frame>
  );
}

function ForeignStep(props: StepProps<FiscalIssue> & { voucherId: Id }) {
  const ws = useWorkspaceId();
  const { fix, voucherId } = props;
  const q = useTax(taxDefs.voucher(ws, voucherId, fix.contact?.id ?? null));
  const data = useCurrent(q, voucherId);
  if (q.isError) return <Failed retry={() => void q.refetch()} />;
  if (data === undefined || data.voucher.id !== voucherId) return <Skeleton rows={4} />;
  return <ForeignForm {...props} foreign={data.voucher.extra.foreign} contact={data.contact} />;
}

function ForeignForm({ fix, m, skip, last, voucherId, foreign, contact }: StepProps<FiscalIssue> & { voucherId: Id; foreign: VoucherExtra['foreign']; contact: ContactDetail | null }) {
  const fixes = useFixes();
  const words = useTaxWords();
  const withheld = heldIsr(m, fix);
  const entry = useForeign(foreign, contact, withheld);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setTried(true);
    if (entry.input === null) return;
    setBusy(true);
    await fixes.foreign(voucherId, entry.input);
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => void save()} busy={busy} skip={skip} last={last} {...useOpen(fix)}>
      <ForeignFields entry={entry} contact={contact} withheld={withheld} tried={tried} />
    </Frame>
  );
}

/** Lo que la tarjeta se quedó no está en el libro: se lee en su estado de cuenta. */
function CardStep({ fix, m, skip, last, suggestedMinor }: StepProps<FiscalIssue> & { suggestedMinor: Minor }) {
  const t = useT();
  const fixes = useFixes();
  const words = useTaxWords();
  const [amount, setAmount] = useState<{ minor: Minor | null; ok: boolean }>({ minor: suggestedMinor, ok: true });
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!amount.ok || amount.minor === null || amount.minor < 0) return setWrong(true);
    setBusy(true);
    await fixes.card(m.month, amount.minor);
    setBusy(false);
  };
  return (
    <Frame fix={fix} title={words.issue(fix)} save={() => void save()} busy={busy} skip={skip} last={last}>
      <p>{t('taxes.card.why', { collected: words.money(fix.totalMinor) })}</p>
      <FieldGroup>
        <Field label={t('taxes.card.amount')} {...(wrong ? { error: t('taxes.card.bad') } : {})}>
          <MoneyInput value={amount.minor} onChange={(minor, ok) => { setAmount({ minor, ok }); setWrong(false); }} />
        </Field>
      </FieldGroup>
    </Frame>
  );
}
