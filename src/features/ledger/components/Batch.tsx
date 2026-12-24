// Un lote: en su fila, en su pieza con la cinta de lo que se sumó, y cómo se empieza uno.
import type { ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, ClipboardPaste, FileDown, PencilLine } from 'lucide-react';
import { Money, type Batch } from '../../../core';
import { useSpaceProfile, useTotals, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, DoubleRule, LeafRows, List, ListItem, Piece, Stamp, StartLead, TintMark, type Tint } from '../../../ui';
import { useCurrency } from '../data';
import { batchRowSummary } from '../logic/batch';
import { localDay } from './format';
import { useRowText } from './rowParts';

const { icon: Mark } = thingMark('batch');
/** Lo que se ve de la cinta; lo demás, en su ficha. */
const LINES = 5;

/** Lo que se dice de un lote, igual en su fila y en su pieza. */
function useBatch(batch: Batch) {
  const t = useT();
  const currency = useCurrency();
  // Misma consulta (y misma clave de caché) que el cuadre de BatchDetail.
  const totals = useTotals({ batchId: batch.id, period: { preset: 'all' } });
  const summary = totals.data === undefined ? null : batchRowSummary(batch, totals.data);
  const voided = batch.activeCount === 0 && batch.voidedCount > 0;
  const gap =
    summary === null || (summary.status !== 'missing' && summary.status !== 'extra') ? null : (
      <span className="lg-batches__warn">
        {t(summary.status === 'missing' ? 'ledger.batch.missingAmount' : 'ledger.batch.extraAmount')} <AmountText minor={summary.gapMinor ?? 0} currency={currency} size="table" neutral />
      </span>
    );
  // Corta para que quepa a 390px: la fuente solo si no es una captura (lo habitual), fecha sin año si es de este año.
  const meta = [
    batch.source === 'capture' ? null : t(`ledger.batch.source.${batch.source}`),
    formatShortDate(localDay(batch.createdAt), localDay(new Date().toISOString())),
    voided
      ? t('ledger.batches.countVoided', { n: batch.voidedCount })
      : batch.voidedCount > 0
        ? t('ledger.batches.countMixed', { active: batch.activeCount, voided: batch.voidedCount })
        : t('ledger.batches.count', { n: batch.activeCount }),
  ].filter((x) => x !== null);
  return { summary, voided, gap, meta, currency, name: batch.label === '' ? t('ledger.batch.title') : batch.label };
}

export function BatchRow({ batch }: { batch: Batch }) {
  const t = useT();
  const go = useGo();
  const to = `/e/${useWorkspaceId()}/lotes/${batch.id}`;
  const { summary, voided, gap, meta, currency, name } = useBatch(batch);
  const status = gap ?? (summary?.status === 'balanced' ? <span className="lg-batches__ok">{t('ledger.batches.balanced')}</span> : null);
  return (
    <div role="listitem">
      <ListItem
        icon={Mark}
        title={name}
        name={batch.label}
        meta={meta.join(' · ')}
        muted={batch.activeCount === 0}
        voided={voided}
        {...(summary?.amount == null ? {} : { trailing: <AmountText minor={summary.amount.minor} currency={currency} size="row" {...(summary.amount.kind === null ? { neutral: true } : { kind: summary.amount.kind })} /> })}
        {...(status === null ? {} : { trailingMeta: status })}
        href={hrefOf(to)}
        onOpen={() => go(to)}
      />
    </div>
  );
}

const TINTS: Record<'income' | 'expense', Tint> = { income: 1, expense: 6 };

export function BatchPiece({ batch, alone }: { batch: Batch; alone: boolean }) {
  const go = useGo();
  const to = `/e/${useWorkspaceId()}/lotes/${batch.id}`;
  const { summary, gap, meta, currency, name } = useBatch(batch);
  const tint: Tint = summary?.amount?.kind == null ? 8 : TINTS[summary.amount.kind];
  return (
    <Piece
      tint={tint}
      mark={<TintMark icon={Mark} tint={tint} />}
      name={name}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      {...(summary?.amount == null ? {} : { amount: <AmountText minor={summary.amount.minor} currency={currency} size="m" neutral animate /> })}
      meta={alone || gap === null ? meta : [...meta, gap]}
      {...(alone && batch.activeCount > 0 ? { drawing: <Tape batch={batch} gap={gap} /> } : {})}
    />
  );
}

/** La cinta: lo último que se sumó y, si se contó aparte, con qué se comparó. */
function Tape({ batch, gap }: { batch: Batch; gap: ReactNode }) {
  const t = useT();
  const said = useRowText();
  const currency = useCurrency();
  const rows = useCuadraQuery(queryDefs.transactions(useWorkspaceId(), { batchId: batch.id, period: { preset: 'all' } }, { limit: LINES })).data?.items;
  if (rows === undefined) return <LeafRows blank={LINES} />;
  const more = batch.activeCount - rows.length;
  return (
    <div className="ui-piece__page">
      <LeafRows
        rows={[...rows].reverse().map((r) => ({ id: r.id, title: said.title(r), amount: <AmountText minor={r.amountMinor} currency={currency} neutral /> }))}
        blank={Math.max(3 - rows.length, 0)}
      />
      {more > 0 ? <p className="t-body-sm">{t('ledger.batches.rest', { n: more })}</p> : null}
      {batch.controlTotalMinor === null ? null : (
        <>
          <DoubleRule />
          <p className="lg-tape__control">
            <span>{t('ledger.batches.counted')}</span>
            {gap === null ? <Stamp size="2.25rem" /> : null}
            <AmountText minor={batch.controlTotalMinor} currency={currency} neutral />
            {gap}
          </p>
        </>
      )}
    </div>
  );
}

/** En blanco, la cinta por sumar; con pocos, lo mismo en una fila. */
export function StartBatch({ more = false }: { more?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const sells = useSpaceProfile().templateId === 'negocio';
  const income = { id: 'in', label: t(sells ? 'ledger.batches.start.sales' : 'ledger.batches.start.in'), icon: ArrowDownLeft, tint: 1, to: `/e/${ws}/captura?tipo=entrada` } as const;
  const spent = { id: 'out', label: t('ledger.batches.start.out'), icon: ArrowUpRight, tint: 6, to: `/e/${ws}/captura?tipo=salida` } as const;
  const [first, second] = sells ? [income, spent] : [spent, income];
  const rest: StartItem[] = [
    { id: 'file', label: t('ledger.batches.start.file'), icon: FileDown, tint: 7, to: `/e/${ws}/importar` },
    { id: 'paste', label: t('ledger.batches.start.paste'), icon: ClipboardPaste, tint: 3, to: `/e/${ws}/nuevo?modo=texto` },
  ];
  if (more) return <Start more ask={t('ledger.batches.start.more')} items={[first, second, ...rest]} />;
  return (
    <Start
      ask={t('ledger.batches.start')}
      said={t('ledger.batches.none')}
      items={[second, ...rest]}
      lead={
        <StartLead label={first.label} icon={first.icon} tint={first.tint} href={hrefOf(first.to)} onOpen={() => go(first.to)}>
          <span className="ui-piece__page lg-tape">
            <LeafRows blank={4} />
            <DoubleRule />
          </span>
        </StartLead>
      }
    />
  );
}

/** Lo que quedó a medias en «Anotar varios»: se ve aquí y se sigue desde aquí. */
export function Unfinished() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const [drafts] = useWorkspaceSetting('capture.draft');
  // Lo mismo que abrirá la hoja: la suya y, si no hay, lo de versiones anteriores.
  const sheet = drafts?.sheet;
  const grid = sheet === undefined && drafts?.grid !== undefined && drafts.grid.rows.length > 0 ? drafts.grid : undefined;
  const keypad = sheet === undefined && grid === undefined ? drafts?.keypad : undefined;
  const n = sheet?.rows.length ?? grid?.rows.length ?? keypad?.lines.length ?? 0;
  if (n === 0) return null;
  // Solo las teclas de antes eran todas de un lado: en lo demás se mezclan entradas y salidas y aquí no se suman.
  const sum = keypad === undefined ? null : Money.sum(keypad.lines.map((l) => l.minor));
  return (
    <List label={t('ledger.batches.unfinished')}>
      <div role="listitem">
        <ListItem
          icon={PencilLine}
          title={t('ledger.batches.unfinished')}
          meta={t('ledger.batches.unfinishedMeta', { n })}
          {...(keypad === undefined || sum === null ? {} : { trailing: <AmountText minor={sum} currency={currency} size="row" kind={keypad.kind} /> })}
          onOpen={() => go(`/e/${ws}/captura`)}
        />
      </div>
    </List>
  );
}
