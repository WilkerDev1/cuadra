import { X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAccounts, useCurrency, useFields, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useSheet } from '../../../app/registry/sheet';
import { evenShares, sharesOf, type ShareInput } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, ButtonGroup, Combobox, Field, IconButton, Input, Select, SheetSave } from '../../../ui';
import '../share.css';

type Payer = 'me' | 'other';
/** `id` empieza por `+` si es un nombre recién escrito, que aún no está en la lista de personas. */
interface Person {
  id: string;
  name: string;
  /** Lo escrito a mano; null: la parte que toca. */
  amount: string | null;
}
const personOf = (p: Person) => (p.id.startsWith('+') ? { name: p.name } : { contactId: p.id });

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const money = useMoneyFormat();
  const parse = useMoneyParse();
  const currency = useCurrency();
  const accounts = useAccounts().data;
  const contacts = useFields().data?.find((f) => f.role === 'contact');
  const [amount, setAmount] = useState('');
  const [what, setWhat] = useState('');
  const [payer, setPayer] = useState<Payer>('me');
  const [people, setPeople] = useState<Person[]>([]);
  const [mine, setMine] = useState<string | null>(null);
  const [adding, setAdding] = useState(true);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const list = payer === 'me' ? people : people.slice(0, 1);
  const total = parse(amount);
  const totalMinor = total.ok && total.value > 0 ? total.value : 0;
  const text = (minor: number) => (minor / 10 ** currency.minorDigits).toFixed(minor % 10 ** currency.minorDigits === 0 ? 0 : currency.minorDigits);
  const minorOf = (s: string) => {
    const r = parse(s);
    return r.ok ? r.value : 0;
  };
  // Lo que nadie escribió se reparte en partes iguales entre el resto y yo.
  const shares = useMemo(() => {
    const typed = list.reduce((s, p) => s + (p.amount === null ? 0 : minorOf(p.amount)), 0);
    const free = list.filter((p) => p.amount === null).length;
    const even = evenShares(Math.max(0, totalMinor - typed), free).others;
    let next = 0;
    return list.map((p) => (p.amount === null ? (even[next++] ?? 0) : minorOf(p.amount)));
  }, [list, totalMinor]);
  const split = totalMinor === 0 ? null : sharesOf(totalMinor, shares);
  const myMinor = payer === 'me' ? (split?.mineMinor ?? 0) : mine === null ? evenShares(totalMinor, 1).mineMinor : minorOf(mine);
  const tooMuch = payer === 'me' ? totalMinor > 0 && list.length > 0 && split === null : myMinor > totalMinor;
  const account = accountId ?? accounts?.[0]?.id;

  const save = useCuadraMutation((c, input: ShareInput) => c.share.split(input), {
    successToast: (r) =>
      payer === 'me'
        ? { key: 'share.toast.mine', params: { amount: money(shares.reduce((s, x) => s + x, 0)) } }
        : { key: 'share.toast.theirs', params: { amount: money(r.mineMinor), name: list[0]?.name ?? '' } },
  });
  const dirty = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  const add = (id: string, name: string) => {
    if (!people.some((p) => p.id === id)) dirty(setPeople)([...people, { id, name, amount: null }]);
    setAdding(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const bad = totalMinor === 0 ? 'share-amount' : what.trim() === '' ? 'share-what' : null;
    if (bad !== null) return document.getElementById(bad)?.focus();
    if (list.length === 0 || tooMuch || account === undefined || (payer === 'other' && myMinor <= 0)) return;
    const common = { workspaceId: ws, amountMinor: totalMinor, description: what.trim() };
    const input: ShareInput =
      payer === 'me'
        ? { ...common, paidBy: 'me', accountId: account, others: list.map((p, i) => ({ ...personOf(p), amountMinor: shares[i]! })) }
        : { ...common, paidBy: personOf(list[0]!), mineMinor: myMinor };
    save.mutate(input, { onSuccess: () => { sheet.setDirty(false); sheet.close(); } });
  };

  if (accounts !== undefined && accounts.length === 0) return <Banner tone="info">{t('share.accountNone')}</Banner>;
  const symbol = currency.symbol ?? currency.code;
  const options = (contacts?.options ?? []).filter((o) => o.active && o.mergedIntoId === null && !people.some((p) => p.id === o.id)).map((o) => ({ value: o.id, label: o.label }));
  const canAdd = payer === 'me' ? adding || people.length === 0 : people.length === 0;
  return (
    <form className="share" onSubmit={submit}>
      <Field label={t('share.amount')} {...(tried && totalMinor === 0 ? { error: t('share.amountBad') } : {})}>
        <Input id="share-amount" inputMode="decimal" prefix={symbol} value={amount} autoComplete="off" onChange={(e) => dirty(setAmount)(e.target.value)} />
      </Field>
      <Field label={t('share.what')} {...(tried && what.trim() === '' ? { error: t('share.whatBad') } : {})}>
        <Input id="share-what" value={what} maxLength={120} autoComplete="off" onChange={(e) => dirty(setWhat)(e.target.value)} />
      </Field>
      <Field label={t('share.who')}>
        <ButtonGroup fullWidth label={t('share.who')} value={payer} onChange={dirty(setPayer)} options={[{ value: 'me', label: t('share.who.me') }, { value: 'other', label: t('share.who.other') }]} />
      </Field>
      {list.map((p, i) => (
        <div key={p.id} className="share__row">
          {payer === 'me' ? (
            <Field label={t('share.theirs', { name: p.name })}>
              <Input inputMode="decimal" prefix={symbol} value={p.amount ?? (totalMinor === 0 ? '' : text(shares[i]!))} autoComplete="off" onChange={(e) => dirty(setPeople)(people.map((x) => (x.id === p.id ? { ...x, amount: e.target.value } : x)))} />
            </Field>
          ) : (
            <Field label={t('share.payer')}>
              <Input readOnly value={p.name} />
            </Field>
          )}
          <IconButton icon={X} label={t('share.remove', { name: p.name })} onClick={() => dirty(setPeople)(people.filter((x) => x.id !== p.id))} />
        </div>
      ))}
      {canAdd ? (
        <Field label={t(payer === 'me' ? 'share.with' : 'share.payer')} {...(tried && list.length === 0 ? { error: t('share.withBad') } : {})}>
          <Combobox key={people.length} options={options} value={null} onChange={(id) => add(id, options.find((o) => o.value === id)?.label ?? '')} onCreate={(name) => add(`+${name.trim()}`, name.trim())} />
        </Field>
      ) : payer === 'me' ? (
        <Button variant="ghost" className="share__add" onClick={() => setAdding(true)}>
          {t('share.add')}
        </Button>
      ) : null}
      {payer === 'other' ? (
        <Field label={t('share.mine')} {...(tooMuch ? { error: t('share.sharesBad') } : {})}>
          <Input inputMode="decimal" prefix={symbol} value={mine ?? (totalMinor === 0 ? '' : text(myMinor))} autoComplete="off" onChange={(e) => dirty(setMine)(e.target.value)} />
        </Field>
      ) : (
        <>
          <p className="share__mine">
            <span>{t('share.mine')}</span>
            <AmountText minor={myMinor} currency={currency} size="m" neutral animate />
          </p>
          {tooMuch ? <Banner tone="warn">{t('share.sharesBad')}</Banner> : null}
          <Field label={t('share.account')}>
            <Select value={account ?? ''} onChange={dirty(setAccountId)} options={(accounts ?? []).map((a) => ({ value: a.id, label: a.name }))} />
          </Field>
        </>
      )}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {t('share.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
