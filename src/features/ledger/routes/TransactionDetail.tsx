// /e/:wsId/movimientos/:txId (hoja o panel): qué es, cuánto, cuándo, qué se puede hacer, la foto, los datos (cada uno
// lleva a lo suyo), lo relacionado y el historial.
import { Ban, Copy, Lock, Pencil, RotateCcw, Split, type LucideIcon } from 'lucide-react';
import { Link, useParams } from 'react-router';
import type { Field, Transaction } from '../../../core';
import { useCategoryIn } from '../../../app/data/categories';
import { fieldValueText } from '../../../app/data/changes';
import { EditableField } from '../../../app/data/EditableField';
import { errorMessage } from '../../../app/data/errorMessage';
import { useMoneyFormat, useTransaction, useTransactionHistory, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReopenStatement } from '../../../app/data/useReopenStatement';
import { ChangeHistory, useChangeContext } from '../../../app/record/ChangeHistory';
import { Receipts, useAttach, useFileDrop } from '../../../app/record/Receipts';
import { useRelations } from '../../../app/record/relations';
import { SameReceipt } from '../../../app/record/SameReceipt';
import { useBackMovement } from '../../../app/record/useBackMovement';
import { entityPath } from '../../../app/registry/entities';
import { useModule } from '../../../app/registry/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Related } from '../../../app/registry/related';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, CategoryMark, Detail, DetailData, DetailHistory, KindBadge, Skeleton, Stamp, type DetailRow } from '../../../ui';
import { Asked, Similar } from '../components/Follow';
import { localDay, longDate } from '../components/format';
import { accountName } from '../components/rowParts';
import { useNoticeText, useVoid } from '../components/useVoid';
import { useCurrency, useLookups } from '../data';
import { padSeq } from '../logic/days';
import { lacksCategory, monthOf, noticesOf, sameValueFilter, verbsOf, type DetailVerb } from '../logic/detail';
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
  const voided = tx.status === 'voided';
  const { over, drop } = useFileDrop(add, !voided);
  const noticeText = useNoticeText();
  const taxesOn = useModule('taxes');
  const reopening = useReopenStatement(ws, tx.statement?.done === true ? tx.statement.id : null, [tx.accountId, tx.counterpart?.accountId]);

  const run: Record<DetailVerb, () => void> = {
    edit: () => go(`/e/${ws}/nuevo?editar=${tx.id}`),
    split: () => go(`/e/${ws}/movimientos/${tx.id}/dividir`),
    duplicate: () => go(`/e/${ws}/nuevo?desde=${tx.id}`),
    void: () => void askVoid({ id: tx.id, label: tx.description }),
    restore: () => restore.mutate(tx.id),
  };
  const divided = related.some((r) => r.role === 'split_with');
  // Hasta saber qué lo impide no se ofrece nada: un botón que aparece y desaparece bajo el dedo es peor que esperar.
  const verbs = ready ? verbsOf(tx, related, locks) : { main: [], more: [] };
  const act = (v: DetailVerb) => ({ id: v, icon: VERB[v].icon, label: t(v === 'split' && divided ? 'ledger.action.resplit' : VERB[v].label), onSelect: run[v] });
  const kindLabel = t(`ledger.kind.${tx.kind}`);

  return (
    <div className="lg-drop" {...drop}>
      <Detail
        badge={category === null ? <KindBadge kind={tx.kind} iconOnly /> : <CategoryMark category={category} size="sm" />}
        kind={kindLabel}
        code={t('ledger.seq', { seq: padSeq(tx.seq) })}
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
        meta={<When tx={tx} divided={divided} />}
        actions={verbs.main.map(act)}
        more={verbs.more.map((v) => ({ ...act(v), ...(v === 'void' ? { tone: 'danger' as const } : {}) }))}
        media={<Receipts transactionId={tx.id} over={over} busy={busy} {...(voided ? {} : { onFiles: add })} />}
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
        <Data tx={tx} incomplete={ready ? (fields) => lacksCategory(tx, fields, related) : () => null} />
        {taxesOn && tx.kind !== 'transfer' ? <SameReceipt transactionId={tx.id} currency={currency} /> : null}
        <Related wsId={ws} items={items} currency={currency} />
        <Similar tx={tx} />
        <Asked tx={tx} />
        <DetailHistory>
          <History id={tx.id} />
        </DetailHistory>
      </Detail>
      {voidDialog}
    </div>
  );
}

function When({ tx, divided }: { tx: Transaction; divided: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const split = useCuadraQuery({ ...queryDefs.splitOf(ws, tx.id), enabled: divided }).data;
  const recorded = localDay(tx.recordedAt);
  const voided = tx.status === 'voided' && tx.voidedAt !== null ? localDay(tx.voidedAt) : null;
  return (
    <>
      <p>{longDate(tx.date)}</p>
      {voided !== null ? <p>{t('ledger.detail.voidedOn', { date: formatDate(voided) })}</p> : recorded !== tx.date ? <p>{t('ledger.detail.recorded', { date: formatDate(recorded) })}</p> : null}
      {split == null ? null : (
        <p>
          <Link className="lg-part" to={movementsHref(ws, { period: { preset: 'all' }, groupId: split.groupId, ...(tx.status === 'voided' ? { status: 'all' } : {}) })}>
            {t('ledger.detail.partOf', { amount: money(split.totalMinor), n: split.parts.length })}
          </Link>
        </p>
      )}
    </>
  );
}

/** Cada dato lleva a lo suyo: la cuenta, la persona, los del mes con esa categoría o ese impuesto. */
function Data({ tx, incomplete }: { tx: Transaction; incomplete: (fields: readonly Field[]) => string | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const ctx = useChangeContext();
  const cuadra = useCuadra();
  const money = useMoneyFormat();
  const taxesOn = useModule('taxes');
  const { accounts, fields } = useLookups();
  const voucher = useCuadraQuery({ ...queryDefs.voucherOf(ws, tx.id), enabled: taxesOn && tx.kind !== 'transfer' }).data?.voucher;
  const rows: DetailRow[] = [];
  if (tx.status === 'voided') {
    const reason = t('ledger.void.reason');
    const save = async (text: string) => {
      await cuadra.transactions.setVoidReason(tx.id, text);
    };
    rows.push({ id: 'reason', label: reason, value: <EditableField label={reason} value={tx.voidReason ?? ''} placeholder={t('ledger.void.addReason')} onSave={save} /> });
  }
  const account = (id: string, label: string, key: string) => rows.push({ id: key, label, value: accountName(accounts, id), href: hrefOf(`/e/${ws}/cuentas/${id}`) });
  if (tx.kind === 'transfer' && tx.counterpart !== null) {
    const out = tx.direction === 'out';
    account(out ? tx.accountId : tx.counterpart.accountId, t('ledger.field.from'), 'from');
    account(out ? tx.counterpart.accountId : tx.accountId, t('ledger.field.to'), 'to');
  } else account(tx.accountId, t('ledger.field.account'), 'account');
  const missing = incomplete(fields);
  for (const f of fields) {
    const value = tx.values[f.id];
    const label = f.active ? f.label : t('ledger.filter.inactiveField', { label: f.label });
    if (f.id === missing) {
      rows.push({ id: f.id, label, value: <span className="lg-missing">{t('ledger.detail.incomplete')}</span>, href: hrefOf(`/e/${ws}/nuevo?editar=${tx.id}`) });
      continue;
    }
    const text = fieldValueText(value, f, ctx);
    if (value === undefined || text === null) continue;
    const person = f.role === 'contact' && value.type === 'list' ? entityPath(ws, 'contact', value.optionId) : null;
    const filter = sameValueFilter(f, value, tx.date);
    rows.push({ id: f.id, label, value: text, ...(person !== null ? { href: hrefOf(person) } : filter !== null ? { href: hrefOf(movementsHref(ws, filter)) } : {}) });
  }
  if (taxesOn)
    for (const x of tx.taxes)
      rows.push({ id: `tax:${x.taxId}`, label: ctx.nameOf?.('tax', x.taxId) ?? t('auditlog.path.tax'), value: money(x.amountMinor), href: hrefOf(movementsHref(ws, { period: monthOf(tx.date), taxIds: [x.taxId] })) });
  // Lo que dice su comprobante (ITBIS impreso, propina, pago al exterior) se corrige en Impuestos.
  if (taxesOn && voucher?.number != null) rows.push({ id: 'voucher', label: t('taxes.voucher.data'), value: t('taxes.voucher.open'), href: hrefOf(`/e/${ws}/impuestos/comprobante/${tx.id}`) });
  if (tx.notes !== '') rows.push({ id: 'notes', label: t('ledger.field.notes'), value: tx.notes });
  return <DetailData rows={rows} />;
}

function History({ id }: { id: string }) {
  const history = useTransactionHistory(id);
  return <ChangeHistory entries={history.data} error={history.error} />;
}
