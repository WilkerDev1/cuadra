// /e/:wsId/partir (hoja): una cuenta entre varios. Mi parte es mi gasto y la de cada quien queda en su deuda.
import { useState, type FormEvent } from 'react';
import { useAccounts, useCurrency, useFields, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { AccountPicker, useUses } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { evenShares, isOpenAccount, type AccountWithBalance, type Field as FieldDef, type Id, type Minor, type ShareInput } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, Combobox, ctrlEnterSaves, EditableRows, Field, FieldGroup, focusFirstInvalid, Input, PersonMark, SheetSave, Skeleton, Total } from '../../../ui';
import '../share.css';

type Payer = 'me' | 'other';
/** Lo escrito a mano en un monto, que puede haberse dejado vacío. */
interface Typed {
  minor: Minor | null;
}
/** `id` empieza por `+` si es un nombre recién escrito, que aún no está en la lista de personas. */
interface Person {
  id: string;
  name: string;
  /** null: la parte que toca. */
  typed: Typed | null;
}
const personOf = (p: Person) => (p.id.startsWith('+') ? { name: p.name } : { contactId: p.id });

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const accounts = useAccounts().data;
  const fields = useFields().data;
  const usual = useCuadraQuery(queryDefs.captureDefaults(ws)).data;
  // Con las cuentas y las personas puestas: así guardar deprisa no se queda callado.
  if (accounts === undefined || fields === undefined || usual === undefined) return <Skeleton rows={6} />;
  const open = accounts.filter(isOpenAccount);
  if (open.length === 0) return <Banner tone="info">{t('share.accountNone')}</Banner>;
  const account = usual.accountIds.find((id) => open.some((a) => a.id === id)) ?? open.find((a) => a.type === 'cash')?.id ?? open[0]!.id;
  return <Bill accounts={open} usual={account} contacts={fields.find((f) => f.role === 'contact')} />;
}

function Bill({ accounts, usual, contacts }: { accounts: readonly AccountWithBalance[]; usual: Id; contacts: FieldDef | undefined }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const uses = useUses({ by: 'field', fieldId: contacts?.id ?? '' });
  const [amount, setAmount] = useState<Minor | null>(null);
  const [what, setWhat] = useState('');
  const [payer, setPayer] = useState<Payer>('me');
  const [people, setPeople] = useState<Person[]>([]);
  /** Quién pagó, si no fui yo. Sin tocar se propone la primera de la lista. */
  const [paidBy, setPaidBy] = useState<Person | null | undefined>(undefined);
  const other = paidBy === undefined ? (people[0] ?? null) : paidBy;
  const [mine, setMine] = useState<Typed | null>(null);
  const [accountId, setAccountId] = useState<Id>(usual);
  const [tried, setTried] = useState(false);

  // Si pagó otra persona, es una sola, y va aparte: cambiarla no quita a las demás.
  const list = payer === 'me' ? people : other === null ? [] : [other];
  const totalMinor = amount !== null && amount > 0 ? amount : 0;
  // Lo que nadie escribió se reparte en partes iguales entre el resto y yo.
  const written = list.reduce((s, p) => s + (p.typed?.minor ?? 0), 0);
  const even = evenShares(Math.max(0, totalMinor - written), list.filter((p) => p.typed === null).length).others;
  let next = 0;
  const shares = list.map((p) => (p.typed === null ? (even[next++] ?? 0) : (p.typed.minor ?? 0)));
  const owedMinor = shares.reduce((s, x) => s + x, 0);
  const myMinor = payer === 'me' ? Math.max(0, totalMinor - owedMinor) : mine === null ? evenShares(totalMinor, 1).mineMinor : (mine.minor ?? 0);
  const tooMuch = totalMinor > 0 && (payer === 'me' ? owedMinor : myMinor) > totalMinor;
  /** Dónde se dice que las partes se pasan: en la última escrita. */
  const last = list.findLastIndex((p) => p.typed !== null);
  const empty = totalMinor === 0 ? -1 : shares.findIndex((s) => s === 0);

  const save = useCuadraMutation((c, input: ShareInput) => c.share.split(input), {
    successToast: (r) =>
      payer === 'me'
        ? { key: 'share.toast.mine', params: { amount: money(owedMinor) } }
        : { key: 'share.toast.theirs', params: { amount: money(r.mineMinor), name: list[0]?.name ?? '' } },
  });
  const dirty = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const short = payer === 'me' ? empty >= 0 : myMinor <= 0;
    if (totalMinor === 0 || what.trim() === '' || list.length === 0 || tooMuch || short) return focusFirstInvalid(e.currentTarget as HTMLFormElement);
    if (save.isPending) return;
    const common = { workspaceId: ws, amountMinor: totalMinor, description: what.trim() };
    const input: ShareInput =
      payer === 'me'
        ? { ...common, paidBy: 'me', accountId, others: list.map((p, i) => ({ ...personOf(p), amountMinor: shares[i]! })) }
        : { ...common, paidBy: personOf(list[0]!), mineMinor: myMinor };
    save.mutate(input, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.close();
      },
    });
  };

  const face = (id: string, name: string) => ({ value: id, label: name, mark: <PersonMark id={id} name={name} /> });
  const known = (contacts?.options ?? []).filter((o) => o.active && o.mergedIntoId === null).map((o) => ({ ...face(o.id, o.label), uses: uses.get(o.id) ?? 0 }));
  const person = (id: string, name: string): Person => ({ id, name, typed: null });
  const typedName = (name: string) => person(`+${name.trim()}`, name.trim());
  const noOne = tried && list.length === 0 ? { error: t('share.withBad') } : {};
  const complete = totalMinor > 0 && list.length > 0 && !tooMuch;

  return (
    <form className="share" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field id="share-amount" lead label={t('share.amount')} {...(tried && totalMinor === 0 ? { error: t('share.amountBad') } : {})}>
          <MoneyInput value={amount} onChange={dirty(setAmount)} autoFocus enterKeyHint="next" />
        </Field>
        <Field id="share-what" label={t('share.what')} {...(tried && what.trim() === '' ? { error: t('share.whatBad') } : {})}>
          <Input value={what} maxLength={120} autoComplete="off" placeholder={t('share.whatExample')} onChange={(e) => dirty(setWhat)(e.currentTarget.value)} />
        </Field>
        <Field label={t('share.who')}>
          <ButtonGroup<Payer> fullWidth label={t('share.who')} value={payer} onChange={dirty(setPayer)} options={[{ value: 'me', label: t('share.who.me') }, { value: 'other', label: t('share.who.other') }]} />
        </Field>
        {payer === 'me' ? (
          <Field label={t('share.account')}>
            <AccountPicker accounts={accounts} value={accountId} onChange={dirty(setAccountId)} create={false} />
          </Field>
        ) : null}
      </FieldGroup>

      {payer === 'me' ? (
        <>
          <EditableRows
            label={t('share.with')}
            rows={people.map((p, i) => ({ ...p, share: shares[i]! }))}
            blank={{ id: 'blank', name: '', typed: null, share: 0 }}
            sortable={false}
            onChange={(rows) => dirty(setPeople)(rows.map(({ share: _, ...p }) => p))}
          >
            {(p, i) =>
              p.id === 'blank' ? (
                <Field label={t('share.with')} {...noOne}>
                  <Combobox
                    placeholder={t('contacts.who.placeholder')}
                    options={known.filter((o) => !people.some((x) => x.id === o.value))}
                    value={null}
                    onChange={(id) => dirty(setPeople)([...people, person(id, known.find((o) => o.value === id)?.label ?? '')])}
                    onCreate={(name) => dirty(setPeople)([...people.filter((x) => x.id !== `+${name.trim()}`), typedName(name)])}
                  />
                </Field>
              ) : (
                <Field label={t('share.theirs', { name: p.name })} {...(tooMuch && i === last ? { error: t('share.sharesBad') } : tried && i === empty ? { error: t('share.partBad') } : {})}>
                  <MoneyInput
                    value={p.typed === null ? (totalMinor === 0 ? null : p.share) : p.typed.minor}
                    onChange={(minor) => dirty(setPeople)(people.map((x) => (x.id === p.id ? { ...x, typed: { minor } } : x)))}
                  />
                </Field>
              )
            }
          </EditableRows>
          {complete ? <Total variant="single" label={t('share.mine')} minor={myMinor} currency={currency} animate /> : null}
        </>
      ) : (
        <FieldGroup>
          <Field label={t('share.payer')} {...noOne}>
            <Combobox
              placeholder={t('contacts.who.placeholder')}
              options={other?.id.startsWith('+') === true ? [face(other.id, other.name), ...known] : known}
              value={other?.id ?? null}
              onChange={(id) => dirty(setPaidBy)(person(id, known.find((o) => o.value === id)?.label ?? other?.name ?? ''))}
              onCreate={(name) => dirty(setPaidBy)(typedName(name))}
              onClear={() => dirty(setPaidBy)(null)}
            />
          </Field>
          <Field label={t('share.mine')} {...(tooMuch ? { error: t('share.sharesBad') } : tried && myMinor <= 0 && totalMinor > 0 ? { error: t('share.partBad') } : {})}>
            <MoneyInput value={mine === null ? (totalMinor === 0 ? null : myMinor) : mine.minor} onChange={(minor) => dirty(setMine)({ minor })} />
          </Field>
        </FieldGroup>
      )}

      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {!complete ? t('share.save') : payer === 'me' ? t('share.saveOwed', { amount: money(owedMinor) }) : t('share.saveOwe', { amount: money(myMinor) })}
        </Button>
      </SheetSave>
    </form>
  );
}
