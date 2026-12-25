// /e/:wsId/movimientos/:txId (hoja o panel): qué fue, cuánto, de dónde a dónde, el papel, sus datos y lo que falta en una
// línea; después cómo va el año con lo mismo, lo relacionado y el historial.
import { useEffect, type ReactNode } from 'react';
import { Ban, ChevronRight, Copy, Lock, MessageCircleQuestion, Pencil, Plus, RotateCcw, Split, type LucideIcon } from 'lucide-react';
import { Link, useParams } from 'react-router';
import type { Account, Field, Transaction, TxFilter } from '../../../core';
import { useCategoryIn } from '../../../app/data/categories';
import { fieldValueText } from '../../../app/data/changes';
import { EditableField } from '../../../app/data/EditableField';
import { errorMessage } from '../../../app/data/errorMessage';
import { useMoneyFormat, useTransaction, useTransactionHistory, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useAsks } from '../../../app/data/useAsks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReopenStatement } from '../../../app/data/useReopenStatement';
import { ChangeHistory, useChangeContext } from '../../../app/record/ChangeHistory';
import { AddReceipt, Receipts, useAttach, useFileDrop } from '../../../app/record/Receipts';
import { useRelations } from '../../../app/record/relations';
import { SameReceipt } from '../../../app/record/SameReceipt';
import { useBackMovement } from '../../../app/record/useBackMovement';
import { entityPath } from '../../../app/registry/entities';
import { useModule } from '../../../app/registry/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Related } from '../../../app/registry/related';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDate, formatPeriod } from '../../../i18n/format';
import { AccountMark, AmountText, Banner, CategoryMark, Chip, Detail, DetailData, DetailHistory, DetailSection, KindBadge, List, ListItem, MoneyPath, MonthBars, PersonMark, Skeleton, Stamp, type DetailRow, type PathEnd } from '../../../ui';
import { Asked, Similar } from '../components/Follow';
import { localDay, longDate } from '../components/format';
import { accountName } from '../components/rowParts';
import { useNoticeText, useVoid } from '../components/useVoid';
import { useCurrency, useLookups } from '../data';
import { bulkSearch } from '../logic/bulk';
import { padSeq } from '../logic/days';
import { emptyFields, lacksCategory, monthOf, noticesOf, sameValueFilter, verbsOf, yearTo, type DetailVerb } from '../logic/detail';
import { belongsTo } from '../logic/workspace';
import '../ledger.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { txId } = useParams();
  const tx = useTransaction(txId);
  if (tx.isPending) return <Skeleton rows={6} />;
  if (tx.isError) return <Banner tone="warn" title={t('ledger.detail.missing')}>{errorMessage(tx.error, t)}</Banner>;
  // Un enlace de otro espacio no se abre aquí: cuenta, campos y totales serían los de este espacio, y editar o
  // anular tocaría el otro sin que se note (mismo criterio que AccountLedger).
  if (!belongsTo(tx.data, ws)) return <Banner tone="warn" title={t('ledger.detail.missing')}>{t('ledger.otherWorkspace')}</Banner>;
  return <Movement key={tx.data.id} tx={tx.data} />;
}

const VERB: Record<DetailVerb, { icon: LucideIcon; label: string }> = {
  edit: { icon: Pencil, label: 'ledger.action.editOne' },
  split: { icon: Split, label: 'ledger.action.split' },
  duplicate: { icon: Copy, label: 'ledger.action.duplicate' },
  void: { icon: Ban, label: 'ledger.action.voidOne' },
  restore: { icon: RotateCcw, label: 'ledger.action.restoreOne' },
};

function Movement({ tx }: { tx: Transaction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const category = useCategoryIn()(tx.values);
  const { related, items, locks, ready } = useRelations({ type: 'movement', id: tx.id });
  const { askVoid, voidDialog } = useVoid();
  const restore = useCuadraMutation((c, id: string) => c.transactions.restore(id), { successToast: 'ledger.toast.restored', undo: (c, x) => c.transactions.void(x.id) });
  const { attach, busy } = useAttach();
  const backWith = useBackMovement();
  const add = (files: File[]) => void attach(tx.id, files).then(() => backWith(tx.id, files));
  const hasPaper = (useCuadraQuery(queryDefs.attachments(ws, tx.id)).data?.length ?? 0) > 0;
  const voided = tx.status === 'voided';
  const { over, drop } = useFileDrop(add, !voided);
  const noticeText = useNoticeText();
  const taxesOn = useModule('taxes');
  const asks = useAsks();
  const reopening = useReopenStatement(ws, tx.statement?.done === true ? tx.statement.id : null, [tx.accountId, tx.counterpart?.accountId]);

  const run: Record<DetailVerb, () => void> = {
    edit: () => go(`/e/${ws}/nuevo?editar=${tx.id}`),
    split: () => go(`/e/${ws}/movimientos/${tx.id}/dividir`),
    duplicate: () => go(`/e/${ws}/nuevo?desde=${tx.id}`),
    void: () => void askVoid({ id: tx.id, label: tx.description }),
    restore: () => restore.mutate(tx.id),
  };
  // Hasta saber qué lo impide no se ofrece nada: un botón que aparece y desaparece bajo el dedo es peor que esperar.
  const verbs = ready ? verbsOf(tx, related, locks) : { main: [], more: [] };
  const divided = related.some((r) => r.role === 'split_with');
  const act = (v: DetailVerb) => ({ id: v, icon: VERB[v].icon, label: t(v === 'split' && divided ? 'ledger.action.resplit' : VERB[v].label), onSelect: run[v] });
  const kindLabel = t(`ledger.kind.${tx.kind}`);
  const { setTitle } = useSheet();
  useEffect(() => setTitle(kindLabel), [setTitle, kindLabel]);
  const { fields } = useLookups();
  const categoryField = fields.find((f) => f.role === 'category' && tx.values[f.id] !== undefined);
  const missing = ready ? lacksCategory(tx, fields, related) : null;
  const put = (fieldId: string) => `/e/${ws}/cambiar${bulkSearch({ ids: [tx.id] }, { fieldId })}`;
  const sameCategory = categoryField === undefined ? null : sameValueFilter(categoryField, tx.values[categoryField.id]!, tx.date);
  const under: ReactNode =
    category !== null ? (
      <Link className="lg-same" to={movementsHref(ws, sameCategory ?? {})} viewTransition>
        {category.label}
        <ChevronRight aria-hidden="true" />
      </Link>
    ) : missing !== null ? (
      <Link className="lg-same lg-missing" to={put(missing)} viewTransition>
        {t('ledger.detail.putCategory')}
        <ChevronRight aria-hidden="true" />
      </Link>
    ) : undefined;
  // La otra punta de una transferencia ya está en el camino del dinero.
  const around = items.filter((_, i) => related[i]?.role !== 'other_side' && related[i]?.role !== 'split_with');

  return (
    <div className="lg-drop" {...drop}>
      <Detail
        face={category === null ? <KindBadge kind={tx.kind} iconOnly size="mark" /> : <CategoryMark category={category} size="lg" />}
        {...(under === undefined ? {} : { kind: under })}
        title={tx.description === '' ? kindLabel : tx.description}
        amount={
          <AmountText
            minor={tx.kind === 'opening' && tx.direction === 'out' ? -tx.amountMinor : tx.amountMinor}
            currency={currency}
            size="l"
            voided={voided}
            {...(tx.kind === 'opening' ? { neutral: true } : { kind: tx.kind })}
          />
        }
        {...(voided ? { stamp: <Stamp variant="anulado" /> } : {})}
        meta={
          <>
            <When tx={tx} />
            <Path tx={tx} />
          </>
        }
        actions={verbs.main.map(act)}
        more={[
          ...(ready && asks ? [{ id: 'ask', icon: MessageCircleQuestion, label: t('ledger.asked.ask'), onSelect: () => go(`/e/${ws}/preguntar?mov=${tx.id}`) }] : []),
          ...verbs.more.map((v) => ({ ...act(v), ...(v === 'void' ? { tone: 'danger' as const } : {}) })),
        ]}
        {...(over ? { media: <AddReceipt over onFiles={add} /> } : hasPaper ? { media: <Receipts transactionId={tx.id} canRemove={!voided} /> } : {})}
      >
        {noticesOf(locks).map((n) => {
          const said = noticeText(n);
          return (
            <p key={n.code} className="lg-lock">
              <Lock aria-hidden="true" />
              <span>
                {said.text}
                {said.go === null ? null : (
                  <>
                    {' '}
                    <Link to={said.go.to} viewTransition>
                      {said.go.label}
                    </Link>
                  </>
                )}
                {n.code === 'movement_reconciled' && reopening.block === null ? (
                  <>
                    {' · '}
                    <button type="button" className="lg-lock__do" onClick={() => void reopening.reopen()}>
                      {t('reconciliation.reopen')}
                    </button>
                  </>
                ) : null}
              </span>
            </p>
          );
        })}
        <Data tx={tx} />
        {voided || !ready ? null : (
          <div className="lg-fill" role="group" aria-label={t('ledger.detail.add')}>
            <AddReceipt chips onFiles={add} busy={busy} more={hasPaper} />
            {verbs.main.includes('edit') ? <Fill tx={tx} fields={fields} put={(id) => go(put(id))} edit={run.edit} /> : null}
          </div>
        )}
        {divided ? <Parts tx={tx} /> : null}
        {taxesOn && tx.kind !== 'transfer' ? <SameReceipt transactionId={tx.id} currency={currency} /> : null}
        <Year tx={tx} fields={fields} />
        <Related wsId={ws} items={around} currency={currency} />
        <Similar tx={tx} />
        <Asked tx={tx} />
        <DetailHistory aside={t('ledger.seq', { seq: padSeq(tx.seq) })}>
          <History id={tx.id} />
        </DetailHistory>
      </Detail>
      {voidDialog}
    </div>
  );
}

function When({ tx }: { tx: Transaction }) {
  const t = useT();
  const recorded = localDay(tx.recordedAt);
  const voided = tx.status === 'voided' && tx.voidedAt !== null ? localDay(tx.voidedAt) : null;
  const after = voided !== null ? t('ledger.detail.voidedOn', { date: formatDate(voided) }) : recorded !== tx.date ? t('ledger.detail.recorded', { date: formatDate(recorded) }) : null;
  return <p>{[longDate(tx.date), after].filter((x) => x !== null).join(' · ')}</p>;
}

/** El campo de la persona y quién es, si está puesta. */
function personOf(tx: Transaction, fields: readonly Field[]): { field: Field; id: string; name: string } | null {
  const field = fields.find((f) => f.role === 'contact' && tx.values[f.id]?.type === 'list');
  const value = field === undefined ? undefined : tx.values[field.id];
  const option = value?.type === 'list' ? field?.options.find((o) => o.id === value.optionId) : undefined;
  return field === undefined || option === undefined ? null : { field, id: option.id, name: option.label };
}

/** De quién a dónde, o de dónde a quién. Una transferencia, de cuenta a cuenta. */
function Path({ tx }: { tx: Transaction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const { accounts, fields } = useLookups();
  const account = (id: string, label: string): PathEnd => {
    const a: Account | undefined = accounts.find((x) => x.id === id);
    return { label, name: accountName(accounts, id), mark: <AccountMark type={a?.type ?? 'other'} />, href: hrefOf(`/e/${ws}/cuentas/${id}`) };
  };
  const person = personOf(tx, fields);
  const [from, to] = [t('ledger.field.from'), t('ledger.field.to')];
  const other = (label: string): PathEnd | null => {
    if (tx.kind === 'transfer' && tx.counterpart !== null) return account(tx.counterpart.accountId, label);
    if (person === null) return null;
    const path = entityPath(ws, 'contact', person.id);
    return { label, name: person.name, mark: <PersonMark id={person.id} name={person.name} />, ...(path === null ? {} : { href: hrefOf(path) }) };
  };
  const out = tx.direction === 'out';
  const far = other(out ? to : from);
  if (far === null) return <MoneyPath ends={[account(tx.accountId, t('ledger.field.account'))]} />;
  const near = account(tx.accountId, out ? from : to);
  return <MoneyPath ends={out ? [near, far] : [far, near]} />;
}

/** Lo que nadie llenó, en una línea: se toca y se pone eso solo. Más de uno ya sería el formulario. */
const FILL = 1;
function Fill({ tx, fields, put, edit }: { tx: Transaction; fields: readonly Field[]; put: (fieldId: string) => void; edit: () => void }) {
  const t = useT();
  const empty = emptyFields(tx, fields);
  return (
    <>
      {empty.slice(0, FILL).map((f) => (
        <Chip key={f.id} icon={Plus} onClick={() => put(f.id)}>
          {f.label}
        </Chip>
      ))}
      {tx.notes === '' ? (
        <Chip icon={Plus} onClick={edit}>
          {t('ledger.detail.note')}
        </Chip>
      ) : null}
    </>
  );
}

/** Con qué se repartió la compra: cada parte con su categoría. La que se está viendo no se abre a sí misma. */
function Parts({ tx }: { tx: Transaction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const categoryOf = useCategoryIn();
  const split = useCuadraQuery(queryDefs.splitOf(ws, tx.id)).data;
  if (split == null) return null;
  const title = t('ledger.detail.partOf', { amount: money(split.totalMinor), n: split.parts.length });
  return (
    <DetailSection title={title}>
      <List label={title}>
        {split.parts.map((p) => {
          const category = categoryOf(p.values);
          const path = `/e/${ws}/movimientos/${p.id}`;
          return (
            <ListItem
              key={p.id}
              flow
              lead={category === null ? <KindBadge kind={p.kind} iconOnly size="mark" /> : <CategoryMark category={category} />}
              title={category?.label ?? t('ledger.parts.uncategorized')}
              trailing={<AmountText minor={p.amountMinor} currency={currency} neutral symbol={false} voided={p.status === 'voided'} />}
              selected={p.id === tx.id}
              {...(p.id === tx.id ? {} : { href: hrefOf(path), onOpen: () => go(path) })}
            />
          );
        })}
      </List>
    </DetailSection>
  );
}

/** Con dinero en menos meses, las columnas no cuentan nada. */
const MONTHS_FROM = 3;

/** ¿Es lo de siempre? Doce meses con la misma persona o, si no la hay, con la misma categoría. */
function Year({ tx, fields }: { tx: Transaction; fields: readonly Field[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const category = useCategoryIn()(tx.values);
  const person = personOf(tx, fields);
  const field = person?.field ?? fields.find((f) => f.role === 'category' && tx.values[f.id] !== undefined);
  const who = person ?? (category === null ? null : { id: category.id, name: category.label });
  const moves = tx.kind === 'income' || tx.kind === 'expense';
  const filter: TxFilter = { period: yearTo(today), kinds: [tx.kind], fields: field === undefined || who === null ? [] : [{ fieldId: field.id, op: 'any_of', optionIds: [who.id] }] };
  const steps = useCuadraQuery({ ...queryDefs.rhythm(ws, filter), enabled: moves && field !== undefined && who !== null && tx.status === 'active' }).data?.steps;
  if (steps === undefined || who === null) return null;
  const of = (s: (typeof steps)[number]) => (tx.kind === 'income' ? s.inMinor : s.outMinor);
  if (steps.filter((s) => of(s) > 0).length < MONTHS_FROM) return null;
  const title = t('ledger.detail.year', { name: who.name });
  return (
    <DetailSection title={title} action={<a className="ui-btn ui-btn--ghost ui-btn--sm" href={hrefOf(movementsHref(ws, filter))}>{t('ledger.detail.yearAll', { n: steps.reduce((n, s) => n + s.count, 0) })}</a>}>
      <div className="lg-year">
        <AmountText minor={steps.reduce((sum, s) => sum + of(s), 0)} currency={currency} size="m" neutral />
        <MonthBars title={title} currency={currency} months={steps.map((s) => ({ id: s.from, label: formatPeriod(s.from, 'month'), minor: of(s) }))} />
      </div>
    </DetailSection>
  );
}

/** Lo demás que se anotó. Cada dato lleva a lo suyo: los del mes con ese valor o ese impuesto. */
function Data({ tx }: { tx: Transaction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const ctx = useChangeContext();
  const cuadra = useCuadra();
  const money = useMoneyFormat();
  const taxesOn = useModule('taxes');
  const { accounts, fields } = useLookups();
  const voucher = useCuadraQuery({ ...queryDefs.voucherOf(ws, tx.id), enabled: taxesOn && tx.kind !== 'transfer' }).data?.voucher;
  const rows: DetailRow[] = [];
  for (const f of fields) {
    const value = tx.values[f.id];
    const text = fieldValueText(value, f, ctx);
    if (value === undefined || text === null) continue;
    // La categoría está junto al nombre; la persona, en el camino del dinero.
    if (f.role === 'category' || f.role === 'contact') continue;
    // «Tarjeta de crédito» pagado con «Tarjeta de crédito»: la cuenta ya lo dice.
    if (value.type === 'list' && text === accountName(accounts, tx.accountId)) continue;
    const filter = sameValueFilter(f, value, tx.date);
    rows.push({ id: f.id, label: f.active ? f.label : t('ledger.filter.inactiveField', { label: f.label }), value: text, ...(filter === null ? {} : { href: hrefOf(movementsHref(ws, filter)) }) });
  }
  if (taxesOn)
    for (const x of tx.taxes)
      rows.push({ id: `tax:${x.taxId}`, label: ctx.nameOf?.('tax', x.taxId) ?? t('auditlog.path.tax'), value: money(x.amountMinor), href: hrefOf(movementsHref(ws, { period: monthOf(tx.date), taxIds: [x.taxId] })) });
  // Lo que dice su comprobante (ITBIS impreso, propina, pago al exterior) se corrige en Impuestos.
  if (taxesOn && voucher?.number != null) rows.push({ id: 'voucher', label: t('taxes.voucher.data'), value: t('taxes.voucher.open'), href: hrefOf(`/e/${ws}/impuestos/comprobante/${tx.id}`) });
  if (tx.notes !== '') rows.push({ id: 'notes', label: t('ledger.field.notes'), value: tx.notes, wide: true });
  if (tx.status === 'voided') {
    const reason = t('ledger.void.reason');
    const save = async (text: string) => {
      await cuadra.transactions.setVoidReason(tx.id, text);
    };
    rows.unshift({ id: 'reason', label: reason, value: <EditableField label={reason} value={tx.voidReason ?? ''} placeholder={t('ledger.void.addReason')} onSave={save} />, wide: true });
  }
  return <DetailData rows={rows} columns={rows.length > 1} />;
}

function History({ id }: { id: string }) {
  const history = useTransactionHistory(id);
  return <ChangeHistory entries={history.data} error={history.error} />;
}
