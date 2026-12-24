// Contar la caja (R3) y cerrar el día (PROFESIONAL §6.3): la misma pantalla. Lo que dice el libro no se enseña hasta
// comparar: si se ve, se copia.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useAccounts, useCurrency, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { bornOf, useProposed } from '../../../app/proposals/useProposed';
import { useSheet } from '../../../app/registry/sheet';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { useToday } from '../../../app/state/day';
import type { AccountWithBalance, CashCounted, CashCountInput, CashDeposit, CashExpectation, Cuadra, Id, Mutation } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { amountExample, getLocale } from '../../../i18n/format';
import { Banner, Button, ButtonGroup, enterSaves, Field, FieldGroup, HeroAmount, Input, Skeleton } from '../../../ui';
import { useArchive } from '../components/archive';
import { CountPieces } from '../components/CountPieces';
import { CountHero, CountResult } from '../components/CountResult';
import { useCountDraft } from '../components/useCountDraft';
import { keepText, readDraft, takeOf } from '../logic/count';
import '../accounts.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const archive = useArchive();
  const { accountId = '' } = useParams();
  const accounts = useAccounts({ includeArchived: true });
  const account = accounts.data?.find((a) => a.id === accountId);
  const expectation = useCuadraQuery(queryDefs.cashExpected(ws, accountId));
  // «Cambiar» en una propuesta: llega con lo contado puesto.
  const { pending, proposed, onSaved } = useProposed();

  if (pending || accounts.isPending || (account !== undefined && expectation.isPending)) return <Skeleton rows={8} />;
  if (account === undefined || expectation.data === undefined) return <Banner tone="info">{t('accounts.page.missing')}</Banner>;
  if (account.archivedAt !== null)
    return (
      <Banner
        tone="info"
        action={
          <Button loading={archive.restoring} onClick={() => archive.restore(account)}>
            {t('accounts.action.unarchive')}
          </Button>
        }
      >
        {t('cash.archived', { name: account.name })}
      </Banner>
    );
  const sent = proposed === null ? null : (bornOf<{ counted_minor: number; note: string }>(proposed, /^audit\.cash\./)?.born ?? null);
  return <Count key={account.id} account={account} expectation={expectation.data} sent={sent} onSent={onSaved} />;
}

function Count({ account, expectation, sent: proposed, onSent }: { account: AccountWithBalance; expectation: CashExpectation; sent: { counted_minor: number; note: string } | null; onSent: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const cuadra = useCuadra();
  const today = useToday();
  const parse = useMoneyParse();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { denominations } = expectation;
  // Cómo estaba al empezar: tras guardar, el último conteo ya es este.
  const [firstTime] = useState(expectation.last === null);
  const { draft, patch, clear } = useCountDraft(account.id, today, denominations, proposed === null ? null : { by: 'total', total: keepText(proposed.counted_minor, currency, getLocale()), note: proposed.note });
  const [asked, setAsked] = useState(false);
  const [sale, setSale] = useState<boolean | null>(null);
  const [deposit, setDeposit] = useState<CashDeposit | null>(null);
  const { setTitle } = sheet;
  const taking = deposit !== null;
  useEffect(() => setTitle(taking ? tGlobal('cash.step.take') : tGlobal('cash.titleOf', { name: account.name })), [taking, account.name, setTitle]);
  const reading = readDraft(draft, denominations, parse);
  const task = useTask(['contar', 'comparar'] as const, { reachable: (s) => s === 'contar' || reading.countedMinor !== null });
  const compared = useCuadraQuery({ ...queryDefs.cashCompare(ws, account.id, reading.countedMinor ?? 0), enabled: reading.countedMinor !== null && deposit === null, keepPrevious: true }).data;
  // Mientras se recalcula puede llegar la comparación de antes: solo vale la de lo que se contó.
  const comparison = compared?.countedMinor === reading.countedMinor ? compared : undefined;

  const difference = comparison?.differenceMinor ?? 0;
  const asSale = comparison != null && comparison.day !== null && (sale ?? comparison.day.usual);
  // Dónde entra lo vendido por tarjeta o transferencia: el banco, si hay, mientras no se diga otra cosa.
  const others = (useAccounts().data ?? []).filter((a) => a.id !== account.id && a.heldFor === undefined);
  const otherAccountId = draft.otherAccountId ?? (others.find((a) => a.type === 'bank') ?? others[0])?.id ?? null;

  const count = async (c: Cuadra, input: CashCountInput): Promise<Mutation<CashCounted>> => {
    const m = await c.cash.count(input);
    return { ...m, value: m };
  };
  const keep = useCuadraMutation(count, { successToast: ({ value }) => (value.differenceMinor === 0 ? 'cash.toast.matched' : 'cash.toast.left') });
  const record = useCuadraMutation(count, {
    successToast: ({ value }) => (value.mode === 'day_sales' ? 'cash.toast.sold' : 'cash.toast.adjusted'),
    // Un conteo es un hecho y se queda; lo que se deshace es lo que anotó.
    undo: async (c, o) => {
      for (const id of o.movementIds) await c.transactions.void(id, tGlobal('cash.undoReason'));
    },
  });
  const saving = keep.isPending || record.isPending;
  // Un conteo se guarda una vez: entre guardar y ofrecer llevarlo al banco, otro Enter no anota otro.
  const sent = useRef(false);

  if (deposit !== null) return <Take account={account} deposit={deposit} />;

  const other = draft.other.trim() === '' ? null : parse(draft.other);
  const otherMinor = other !== null && other.ok ? other.value : 0;
  const otherError = asked && other !== null && !other.ok ? t(`accounts.error.${other.error}`, { example: amountExample(currency.minorDigits) }) : null;
  const compare = () => {
    setAsked(true);
    if (reading.countedMinor === null) {
      document.querySelector<HTMLInputElement>('#count-total, .count-piece__input')?.focus();
      return;
    }
    setAsked(false);
    task.next();
  };
  const finish = (how: 'record' | 'keep') => {
    if (reading.countedMinor === null || sent.current) return;
    setAsked(true);
    if (asSale && other !== null && !other.ok) {
      document.getElementById('count-other')?.focus();
      return;
    }
    sent.current = true;
    const records = how === 'record' && difference !== 0;
    (records ? record : keep).mutate(
      {
        accountId: account.id,
        countedMinor: reading.countedMinor,
        ...(reading.breakdown === null ? {} : { breakdown: reading.breakdown }),
        note: draft.note,
        ...(!records
          ? {}
          : asSale
            ? { mode: 'day_sales' as const, ...(otherMinor > 0 && otherAccountId !== null ? { otherSales: { accountId: otherAccountId, amountMinor: otherMinor } } : {}) }
            : { adjustment: {} }),
      },
      {
        onError: () => {
          sent.current = false;
        },
        onSuccess: () => {
          onSent();
          clear();
          // Llevarlo al banco se ofrece la primera vez y a quien ya lo hace. A nadie más se le pregunta cada noche.
          void cuadra.cash.deposit(account.id).then(
            (next) => (next !== null && (firstTime || next.keptMinor !== null) ? setDeposit(next) : sheet.close()),
            () => sheet.close(),
          );
        },
      },
    );
  };

  const counting = task.step === 'contar';
  // Ctrl Enter desde cualquier sitio, o Enter en un renglón, hace lo que dice el botón principal. Mientras la
  // comparación no ha llegado no hay botón: se espera a verla.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!enterSaves(e)) return;
    if (counting) compare();
    else if (comparison !== undefined) finish('record');
  };
  return (
    <TaskFrame
      onKeyDown={onKeyDown}
      task={task}
      labels={{ contar: t('cash.step.count'), comparar: t('cash.step.compare') }}
      {...(counting
        ? // Con solo el total, la cifra grande es el propio renglón.
          draft.by === 'total' || denominations === null ? {} : { aside: <HeroAmount tone="plain" label={t('cash.counted')} minor={reading.countedMinor ?? 0} currency={currency} /> }
        : comparison === undefined || difference === 0 ? {} : { aside: <CountHero comparison={comparison} asSale={asSale} /> })}
      {...(counting
        ? { primary: { label: t('cash.compare'), onSelect: compare } }
        : comparison === undefined
          ? {}
          : {
              primary: {
                label: difference === 0 ? t('cash.save') : asSale ? t(otherMinor > 0 ? 'cash.sale.saveBoth' : 'cash.sale.save', { amount: money(comparison.day?.saleMinor ?? 0), other: money(otherMinor) }) : t(difference > 0 ? 'cash.adjustOver' : 'cash.adjustShort'),
                onSelect: () => finish('record'),
                loading: saving,
              },
            })}
      {...(counting || comparison === undefined || difference === 0 || asSale
        ? {}
        : {
            secondary: (
              <Button size="lg" onClick={() => finish('keep')} disabled={saving}>
                {t('cash.leave')}
              </Button>
            ),
          })}
    >
      {counting ? (
        <>
          {denominations === null ? null : (
            <ButtonGroup
              fullWidth
              label={t('cash.by')}
              value={draft.by}
              onChange={(by) => patch({ by })}
              options={[
                { value: 'pieces', label: t('cash.by.pieces') },
                { value: 'total', label: t('cash.by.total') },
              ]}
            />
          )}
          <CountPieces
            draft={draft}
            patch={patch}
            denominations={denominations}
            error={!asked || reading.error === null ? null : reading.error === 'empty' ? t('cash.empty') : t(`accounts.error.${reading.error}`, { example: amountExample(currency.minorDigits) })}
            onDone={compare}
          />
        </>
      ) : comparison === undefined ? (
        <Skeleton rows={6} />
      ) : (
        <CountResult comparison={comparison} asSale={asSale} onAsSale={setSale} draft={draft} patch={patch} others={others} otherAccountId={otherAccountId} otherError={otherError} />
      )}
    </TaskFrame>
  );
}

/** Después de contar: lo que se lleva y lo que se queda para mañana. */
function Take({ account, deposit }: { account: AccountWithBalance; deposit: CashDeposit }) {
  const t = useT();
  const sheet = useSheet();
  const today = useToday();
  const parse = useMoneyParse();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const accounts = (useAccounts().data ?? []).filter((a) => a.id !== account.id && a.type !== 'card' && a.heldFor === undefined);
  const task = useTask(['llevar'] as const);
  const [keep, setKeep] = useState(() => keepText(deposit.keptMinor, currency, getLocale()));
  const [toId, setTo] = useState<Id>(deposit.toAccountId);
  const [asked, setAsked] = useState(false);
  const { takeMinor, error } = takeOf(deposit.countedMinor, keep, parse);
  const name = accounts.find((a) => a.id === toId)?.name ?? '';
  const take = useCuadraMutation((c, amountMinor: number) => c.transactions.createTransfer({ fromAccountId: account.id, toAccountId: toId, amountMinor, date: today, description: tGlobal('cash.take.description') }), {
    successToast: (_, amount) => ({ key: 'cash.toast.taken', params: { amount: money(amount), name } }),
    undo: (c, o) => c.transactions.void(o.out.id),
  });
  const sent = useRef(false);
  const submit = () => {
    if (sent.current) return;
    setAsked(true);
    if (error !== null) {
      document.getElementById('count-keep')?.focus();
      return;
    }
    sent.current = true;
    take.mutate(takeMinor, {
      onSuccess: () => sheet.close(),
      onError: () => {
        sent.current = false;
      },
    });
  };
  return (
    <TaskFrame
      onKeyDown={(e) => {
        if (enterSaves(e)) submit();
      }}
      task={task}
      labels={{ llevar: t('cash.step.take') }}
      primary={{ label: t('cash.take.save', { amount: money(takeMinor) }), onSelect: submit, loading: take.isPending }}
      secondary={
        <Button size="lg" variant="ghost" onClick={sheet.close}>
          {t('cash.take.skip')}
        </Button>
      }
      aside={<HeroAmount label={t('cash.take.title')} minor={takeMinor} currency={currency} />}
    >
      <FieldGroup>
        <Field id="count-keep" label={t('cash.take.keep')} error={!asked || error === null ? undefined : error === 'nothing' ? t('cash.take.nothing') : t(`accounts.error.${error}`, { example: amountExample(currency.minorDigits) })}>
          <Input value={keep} inputMode="decimal" enterKeyHint="done" autoComplete="off" prefix={currency.symbol ?? currency.code} placeholder="0" onChange={(e) => setKeep(e.currentTarget.value)} />
        </Field>
        <Field label={t('cash.take.to')}>
          <AccountPicker accounts={accounts} value={toId} onChange={setTo} create={false} />
        </Field>
      </FieldGroup>
    </TaskFrame>
  );
}
