// /e/:wsId/movimientos/:txId/dividir: repartir un movimiento entre varias categorías, cambiar el reparto o volver a juntarlo.
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import type { SplitPartInput, Transaction } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useFormSchema, useMoneyFormat, useTransaction, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { SplitParts } from '../../../app/record/SplitParts';
import { linesOf, problemOf, restOf, toParts, type PartLine } from '../../../app/record/split';
import { useSheet } from '../../../app/registry/sheet';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, SheetSave, Skeleton } from '../../../ui';
import { useCurrency } from '../data';
import { belongsTo } from '../logic/workspace';
import '../ledger.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { txId } = useParams();
  const tx = useTransaction(txId);
  const split = useCuadraQuery({ ...queryDefs.splitOf(ws, txId ?? ''), enabled: txId !== undefined });
  const schema = useFormSchema(tx.data?.kind === 'income' ? 'income' : 'expense');
  const error = tx.error ?? split.error;
  if (error !== null) return <Banner tone="warn" title={t('ledger.detail.missing')}>{errorMessage(error, t)}</Banner>;
  if (tx.data === undefined || split.data === undefined || schema.data === undefined) return <Skeleton rows={4} />;
  if (!belongsTo(tx.data, ws)) return <Banner tone="warn" title={t('ledger.detail.missing')}>{t('ledger.otherWorkspace')}</Banner>;
  return <Editor tx={tx.data} parts={split.data?.parts ?? [tx.data]} category={schema.data.fields.find((f) => f.role === 'category')} />;
}

function Editor({ tx, parts, category }: { tx: Transaction; parts: readonly Transaction[]; category: Parameters<typeof SplitParts>[0]['category'] }) {
  const t = useT();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const cuadra = useCuadra();
  const sheet = useSheet();
  const run = useReversible();
  const total = parts.reduce((s, p) => s + p.amountMinor, 0);
  const [lines, setLines] = useState<PartLine[]>(() => linesOf(parts, category));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const was = parts.length > 1;
  const problem = problemOf(total, lines);
  /** El reparto de antes: con él se deshace, también después de juntar. */
  const back = (): SplitPartInput[] => parts.map((p) => ({ id: p.id, amountMinor: p.amountMinor, values: p.values, notes: p.notes }));

  const finish = async (act: () => Promise<unknown>, key: string, params: Record<string, string | number> = {}) => {
    setBusy(true);
    const done = await run(
      async () => {
        await act();
        return () => (was ? cuadra.transactions.split(tx.id, { parts: back() }) : cuadra.transactions.unsplit(tx.id));
      },
      { key, params },
    );
    setBusy(false);
    if (!done) return;
    sheet.setDirty(false);
    sheet.back();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem !== null || busy) return;
    void finish(() => cuadra.transactions.split(tx.id, { parts: toParts(total, lines, category) }), 'ledger.toast.split', { n: lines.length });
  };
  return (
    <form className="lg-split" onSubmit={submit}>
      <p className="lg-split__total">
        <span>{tx.description === '' ? t(`ledger.kind.${tx.kind}`) : tx.description}</span>
        <AmountText minor={total} currency={currency} size="m" neutral />
      </p>
      <SplitParts
        totalMinor={total}
        lines={lines}
        kind={tx.kind === 'income' ? 'income' : 'expense'}
        category={category}
        tried={tried}
        onChange={(next) => {
          setLines(next);
          sheet.setDirty(true);
        }}
      />
      {was ? (
        <Button variant="ghost" className="lg-split__join" onClick={() => void finish(() => cuadra.transactions.unsplit(tx.id), 'ledger.toast.joined')}>
          {t('ledger.split.join')}
        </Button>
      ) : null}
      <SheetSave>
        {problem !== null && (tried || problem === 'over') ? (
          <p className="lg-split__problem" role="alert">
            {t(`common.split.${problem}`, { amount: money(-restOf(total, lines)) })}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
          {t('ledger.split.save', { n: lines.length })}
        </Button>
      </SheetSave>
    </form>
  );
}
