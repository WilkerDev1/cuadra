// La ficha de una persona: lo que falta entre los dos, qué se hace con eso, su cuenta y sus datos.
import { useState } from 'react';
import { useParams } from 'react-router';
import { BellRing, CalendarClock, Eye, EyeOff, FileText, HandCoins, Handshake, Plus, Share2, ShoppingBasket, Wallet } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { EditableField } from '../../../app/data/EditableField';
import { EntityHistory } from '../../../app/record/ChangeHistory';
import { useCurrency, useMoneyFormat, useMoneyParse, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { moneyText } from '../../../app/data/MoneyInput';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { useProposed } from '../../../app/proposals/useProposed';
import { hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import { formatTaxId, guessTaxId, MAX_CREDIT_DAYS, type ContactDetail } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate, getLocale } from '../../../i18n/format';
import { AmountText, Banner, Button, Detail, DetailData, DetailSection, List, ListItem, Menu, Meter, PersonMark, Skeleton, type DetailAction, type DetailRow, type MenuItem } from '../../../ui';
import { AccountLines } from '../components/AccountLines';
import { Habit } from '../components/Habit';
import { InvoiceRow } from '../components/InvoiceRow';
import { MoveList } from '../components/MoveList';
import { creditTexts, dueText, limitState, positionOf, remindedText } from '../logic/people';
import { sideWord, usePlace, useRemind, useRetire } from '../use';
import '../people.css';

const LINES = 6;
const INVOICES = 4;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { contactId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.contact(ws, contactId));
  if (q.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  return q.data === undefined ? <Skeleton rows={8} /> : <Person c={q.data} />;
}

function Person({ c }: { c: ContactDetail }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const { go, open } = usePlace();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const invoicing = useModule('invoices');
  const remind = useRemind();
  const retire = useRetire();
  const [reminded] = useWorkspaceSetting('contacts.reminded');
  const position = positionOf(c);
  const openDebts = c.debts.filter((d) => d.settledAt === null && (d.chargedMinor > 0 || d.paidMinor > 0));
  const statement = useCuadraQuery({ ...queryDefs.contactStatement(ws, c.id), enabled: c.debts.length > 0 }).data;
  const limit = limitState(c);
  const both = c.owedMinor > 0 && c.oweMinor > 0;

  const collect: DetailAction = { id: 'collect', label: t(position?.side === 'owe' ? 'contacts.pay' : 'contacts.collect'), icon: Wallet, onSelect: () => go(`personas/cobrar?persona=${c.id}&lado=${position?.side ?? 'owed'}`) };
  const charge: DetailAction = { id: 'charge', label: t('contacts.charge'), icon: HandCoins, onSelect: () => go(`personas/fiar?persona=${c.id}`) };
  const bill: DetailAction = { id: 'invoice', label: t('contacts.invoice'), icon: FileText, onSelect: () => go(`facturas/nueva?persona=${c.id}`) };
  const send: DetailAction = { id: 'share', label: t('contacts.send'), icon: Share2, onSelect: () => go(`personas/${c.id}/estado`) };
  const owe: DetailAction = { id: 'owe', label: t('contacts.owe.do'), icon: ShoppingBasket, onSelect: () => go(`personas/fiar?persona=${c.id}&lado=owe`) };
  // A quien te vende no se le fía: se le queda debiendo.
  const buys = position === null ? c.kind === 'supplier' : position.side === 'owe';
  const next = buys ? owe : charge;
  const actions = position === null ? [next, ...(invoicing && !buys ? [bill] : [])] : buys ? [collect, next] : [collect, next, send];
  const has = (id: string) => actions.some((a) => a.id === id);
  const more: MenuItem[] = [
    ...(c.owedMinor > 0 ? [{ id: 'remind', label: t('contacts.remind'), icon: BellRing, onSelect: () => remind(c) }] : []),
    ...(c.debts.length > 0 && !has('share') ? [send] : []),
    ...(invoicing && !has('invoice') ? [bill] : []),
    ...(both ? [{ id: 'pay', label: t('contacts.payWhatIOwe'), icon: Wallet, onSelect: () => go(`personas/cobrar?persona=${c.id}&lado=owe`) }] : []),
    ...(openDebts.length === 1 && position !== null && openDebts[0]!.scheduleIds.length === 0 ? [{ id: 'plan', label: t('debts.plan'), icon: CalendarClock, onSelect: () => go(`deudas/${openDebts[0]!.id}/plazos`) }] : []),
    has('owe') ? charge : { ...owe, label: t('contacts.owe.do.long') },
    { id: 'retire', label: t(c.active ? 'contacts.retire' : 'contacts.bring'), icon: c.active ? EyeOff : Eye, onSelect: () => void retire(c) },
  ];
  const meta = [
    position === null ? null : dueText(c.nextDueDate, today, t),
    c.owedMinor > 0 ? remindedText(reminded?.[c.id], today, t) : null,
    both ? t('contacts.also', { amount: money(c.oweMinor) }) : null,
    ...creditTexts(c, money, t),
    c.active ? null : t('contacts.retired'),
  ].filter((x) => x !== null);

  return (
    <Detail
      face={<PersonMark id={c.id} name={c.name} size="lg" />}
      kind={position === null ? t('contacts.clear') : sideWord(position.side)}
      title={<EditName c={c} />}
      {...(position === null ? {} : { amount: <AmountText minor={position.minor} currency={currency} size="l" neutral animate /> })}
      {...(meta.length === 0 ? {} : { meta: meta.join(' · ') })}
      actions={actions}
      more={more}
      {...(limit === null || c.owedMinor === 0
        ? {}
        : { media: <Meter tone={limit.over ? 'over' : 'ok'} label={t(limit.over ? 'contacts.limit.over' : 'contacts.limit')} value={c.owedMinor / Math.max(limit.limitMinor, 1)} detail={t('contacts.limit.used', { amount: money(c.owedMinor), limit: money(limit.limitMinor) })} /> })}
    >
      {statement === undefined || statement.lines.length === 0 ? null : (
        <DetailSection title={t('contacts.account')}>
          <AccountLines lines={statement.lines.slice(-LINES).toReversed()} currency={currency} label={t('contacts.account')} />
          {statement.lines.length <= LINES && statement.from === null ? null : (
            <Button variant="ghost" onClick={() => go(`personas/${c.id}/estado`)}>{t('contacts.account.all')}</Button>
          )}
        </DetailSection>
      )}
      {/* Con una sola, su cuenta es la de arriba: repetirla no dice nada. */}
      {openDebts.length < 2 ? null : (
        <DetailSection title={t('debts.title')}>
          <List label={t('debts.title')}>
            {openDebts.map((d) => (
              <ListItem key={d.id} wrap icon={Handshake} title={d.name} meta={[sideWord(d.side), dueText(d.nextDueDate, today, t)].filter((x) => x !== null).join(' · ')} trailing={<AmountText minor={Math.max(d.balanceMinor, 0)} currency={currency} neutral />} chevron {...open(`deudas/${d.id}`)} />
            ))}
          </List>
        </DetailSection>
      )}
      {c.invoices.count === 0 ? null : (
        <DetailSection title={t('invoices.title')} {...(c.invoices.count > INVOICES ? { action: <Button size="sm" variant="ghost" onClick={() => go(`facturas?persona=${c.id}`)}>{t('contacts.seeAll', { n: c.invoices.count })}</Button> } : {})}>
          <List label={t('invoices.title')}>{c.invoices.items.slice(0, INVOICES).map((i) => <InvoiceRow key={i.id} i={i} withPerson={false} />)}</List>
        </DetailSection>
      )}
      <Habit id={c.id} />
      {c.movements.latest.length === 0 ? null : (
        <DetailSection
          title={t('contacts.moves')}
          {...(c.movementCount > c.movements.latest.length ? { action: <a className="ui-btn ui-btn--ghost ui-btn--sm" href={hrefOf(movementsHref(ws, { ...c.movements.filter, period: { preset: 'all' } }))}>{t('contacts.seeAll', { n: c.movementCount })}</a> } : {})}
        >
          <MoveList rows={c.movements.latest} currency={currency} label={t('contacts.moves')} />
        </DetailSection>
      )}
      {c.schedules.length === 0 ? null : (
        <DetailSection title={t('contacts.schedules')}>
          <List label={t('contacts.schedules')}>
            {c.schedules.map((s) => (
              <ListItem key={s.id} title={s.description} {...(s.nextDate === null ? {} : { meta: t('contacts.next', { date: formatShortDate(s.nextDate, today) }) })} trailing={<AmountText minor={s.amountMinor} currency={currency} neutral />} chevron {...open(`fijos/${s.id}`)} />
            ))}
          </List>
        </DetailSection>
      )}
      <Facts c={c} />
      <EntityHistory entityType="option" id={c.id} />
    </Detail>
  );
}

function EditName({ c }: { c: ContactDetail }) {
  const t = useT();
  const cuadra = useCuadra();
  return <EditableField label={t('contacts.name')} value={c.name} validate={(v) => (v === '' ? t('contacts.name.missing') : null)} onSave={(name) => cuadra.contacts.update(c.id, { name })} />;
}

/** Lo que más se pide de alguien, primero. */
const ASKED = ['phone', 'taxId', 'email', 'creditDays', 'limit', 'legalName', 'address', 'notes'] as const;

/** Los datos que hay, cada uno se cambia donde está. Los que faltan, en una sola línea. */
function Facts({ c }: { c: ContactDetail }) {
  const t = useT();
  const cuadra = useCuadra();
  const money = useMoneyFormat();
  const parse = useMoneyParse();
  const { minorDigits } = useCurrency();
  const save = (patch: Parameters<typeof cuadra.contacts.update>[1], opts?: Parameters<typeof cuadra.contacts.update>[2]) => cuadra.contacts.update(c.id, patch, opts);
  /** El que se acaba de pedir: sale vacío y abierto. */
  const [adding, setAdding] = useState<string | null>(null);
  // Lo que propone una IA llega escrito y abierto en su dato; guardarlo lo cierra como si se hubiera tecleado.
  const { pending, proposed, onSaved } = useProposed();
  const said = (id: string): string | null => { const v = proposed?.changeOf(c.id, `contact:${id}`); return typeof v === 'string' ? v : null; };
  const open = (id: string) => { const text = said(id); return text !== null ? { startOpen: true, startText: text } : adding === id ? { startOpen: true } : {}; };
  if (pending) return null;
  const taxId = c.taxId === null ? '' : formatTaxId(c.taxId);
  const text = (id: 'phone' | 'email' | 'address' | 'legalName'): DetailRow => ({
    id, label: t(`contacts.${id}`), value: <EditableField label={t(`contacts.${id}`)} value={c[id]} placeholder={t(`contacts.${id}.add`)} {...open(id)} onSave={async (v) => { await save({ [id]: v }); if (said(id) !== null) onSaved(); }} />,
  });
  const rows: DetailRow[] = [
    text('phone'),
    {
      id: 'taxId',
      label: c.taxId === null || c.taxId.kind === 'other' ? t('contacts.taxId') : t(`contacts.taxId.${c.taxId.kind}`),
      value: (
        <EditableField
          label={t('contacts.taxId')}
          value={taxId}
          placeholder={t('contacts.taxId.add')}
          {...open('taxId')}
          validate={(v) => {
            if (v === '') return null;
            const guess = guessTaxId(v);
            if (guess === null) return t('contacts.taxId.length');
            // Hay documentos reales con el último dígito mal: se avisa una vez y, si se insiste, se guarda.
            if (guess.problem === null || refused.has(v)) return null;
            refused.add(v);
            return t('contacts.taxId.digitField');
          }}
          onSave={(v) => save({ taxId: v === '' ? null : v }, { acceptTaxId: true })}
        />
      ),
    },
    {
      id: 'creditDays', label: t('contacts.creditDays'),
      value: (
        <EditableField
          label={t('contacts.creditDays')} type="decimal" value={c.creditDays === null ? '' : String(c.creditDays)}
          {...(c.creditDays === null ? {} : { display: t('contacts.days', { n: c.creditDays }) })}
          placeholder={t('contacts.creditDays.add')}
          {...open('creditDays')}
          say={(v) => t('contacts.days', { n: Number(v) })}
          validate={(v) => (v === '' || (/^\d{1,4}$/.test(v) && Number(v) <= MAX_CREDIT_DAYS) ? null : t('contacts.creditDays.bad'))}
          onSave={(v) => save({ creditDays: v === '' ? null : Number(v) })}
        />
      ),
    },
    {
      id: 'limit', label: t('contacts.limit'),
      value: (
        <EditableField
          label={t('contacts.limit')} type="decimal" value={moneyText(c.creditLimitMinor, minorDigits)}
          {...(c.creditLimitMinor === null ? {} : { display: money(c.creditLimitMinor) })}
          placeholder={t('contacts.limit.add')}
          {...open('limit')}
          say={(v) => { const m = parse(v); return m.ok ? money(m.value) : v; }}
          validate={(v) => { const m = parse(v); return v === '' || (m.ok && m.value >= 0) ? null : t('contacts.amount.missing'); }}
          onSave={(v) => { const m = parse(v); return save({ creditLimitMinor: v !== '' && m.ok ? m.value : null }); }}
        />
      ),
    },
    text('legalName'),
    text('email'),
    text('address'),
    { id: 'notes', label: t('contacts.notes'), value: <EditableField label={t('contacts.notes')} type="multiline" value={c.notes} placeholder={t('contacts.notes.add')} {...open('notes')} onSave={(notes) => save({ notes })} /> },
  ];
  const filled: Record<(typeof ASKED)[number], boolean> = {
    phone: c.phone !== '', taxId: c.taxId !== null, email: c.email !== '', creditDays: c.creditDays !== null,
    limit: c.creditLimitMinor !== null, legalName: c.legalName !== '', address: c.address !== '', notes: c.notes !== '',
  };
  const missing = ASKED.filter((id) => !filled[id] && id !== adding);
  const shown = rows.filter((r) => filled[r.id as (typeof ASKED)[number]] || r.id === adding);
  const words = new Intl.ListFormat(getLocale(), { type: 'disjunction' }).format(missing.slice(0, 3).map((id) => t(`contacts.add.${id}`)));
  return (
    <DetailSection title={t('contacts.facts')}>
      <DetailData rows={shown} label={t('contacts.facts')} />
      {missing.length === 0 ? null : (
        <Menu
          label={t('contacts.add', { list: words })}
          items={missing.map((id) => ({ id, label: t(`contacts.${id}`), onSelect: () => setAdding(id) }))}
          trigger={(props) => <button type="button" className="ui-btn ui-btn--ghost ppl-add" {...props}><Plus aria-hidden="true" className="ui-btn__icon" /><span className="ui-btn__label">{t('contacts.add', { list: words })}</span></button>}
        />
      )}
    </DetailSection>
  );
}
/** Los documentos con el dígito mal que ya se avisaron en esta visita. */
const refused = new Set<string>();
