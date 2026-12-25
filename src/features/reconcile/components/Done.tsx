// Terminada: hasta qué fecha, con qué saldo y con qué se hizo. Se lee, se guarda y, si es la última, se reabre.
import { RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useAccounts, useCurrency } from '../../../app/data/hooks';
import { useReopenStatement } from '../../../app/data/useReopenStatement';
import { PaperView } from '../../../app/paper/PaperView';
import { paperWords } from '../../../app/paper/sheet';
import { useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { toIsoDate, type StatementView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { Button, HeroAmount, LongList, Stamp } from '../../../ui';
import { setAside, stated } from '../logic/desk';
import { donePaper, doneSheets } from '../logic/paper';
import { BookRow } from './BookRow';
import { OutRow, PairRow } from './Folds';
import { Paused } from './Head';
import { useDesk } from './useDesk';

const NONE = new Set<string>();

/** Sacar de la app lo conciliado: va en la cabecera. */
export function DoneExport({ view: v }: { view: StatementView }) {
  const t = useT();
  const cuadra = useCuadra();
  const currency = useCurrency();
  const card = useAccounts({ includeArchived: true }).data?.find((a) => a.id === v.statement.accountId)?.type === 'card';
  const { workspaceId, throughDate } = v.statement;
  const day = formatDate(throughDate);
  const source: ExportSource = {
    name: t('reconciliation.done.file', { name: v.accountName, date: day }),
    sheets: () => Promise.resolve(doneSheets(v, currency, t)),
    printable: async () => {
      const { issuer } = await cuadra.invoices.defaults(workspaceId, { date: throughDate });
      return <PaperView paper={donePaper(v, issuer, card, paperWords(t, currency))} label={t('reconciliation.done.file', { name: v.accountName, date: day })} />;
    },
  };
  return <ExportButton source={source} />;
}

export function Done({ view: v }: { view: StatementView }) {
  const t = useT();
  const currency = useCurrency();
  const desk = useDesk(v);
  const { id, accountId, workspaceId, throughDate, closingMinor, doneAt } = v.statement;
  const { block, reopen } = useReopenStatement(workspaceId, id, [accountId]);
  const play = useMoment('statement_done', id) === 'play';
  const bank = stated(closingMinor, desk.card);
  const day = formatDate(throughDate);
  // De una tarjeta se dice que la cifra es deuda. `doneAt` es un instante: su día es el de aquí, no el de UTC.
  const said = [...(bank.owed ? [t('reconciliation.done.owed')] : []), ...(doneAt === null ? [] : [t('reconciliation.done.at', { date: formatDate(toIsoDate(new Date(doneAt))) })])].join(' · ');

  const matched = v.lines.filter((l) => l.state === 'matched');
  const ignored = v.lines.filter((l) => l.state === 'ignored');
  const marked = v.lineCount === 0 ? v.marked.filter((m) => !m.voided) : setAside(v, NONE);

  return (
    <>
      <Paused desk={desk} />
      <HeroAmount className="rec-hero rec-hero--done" label={t('reconciliation.done.through', { date: day })} minor={bank.minor} currency={currency} {...(said === '' ? {} : { meta: said })}>
        <Stamp play={play} delay={350} size="4.5rem" />
      </HeroAmount>
      {desk.paused !== null || block === undefined ? null : (
        <div className="rec-reopen">
          {block === null ? (
            <Button size="lg" icon={RotateCcw} onClick={() => void reopen()}>
              {t('reconciliation.reopen')}
            </Button>
          ) : (
            <p className="t-meta">
              {t(`reconciliation.reopen.${block.why}`)}
              {' · '}
              <a className="rec-link" href={hrefOf(hrefFor({ type: 'statement', id: block.statementId }, workspaceId))}>
                {t('reconciliation.reopen.see', { date: formatShortDate(block.throughDate, desk.today) })}
              </a>
            </p>
          )}
        </div>
      )}
      <Part title={t('reconciliation.done.ignored')} count={ignored.length}>
        <LongList items={ignored} keyOf={(l) => l.id} label={t('reconciliation.done.ignored')}>
          {(line, place) => <OutRow desk={desk} line={line} editable={false} place={place} />}
        </LongList>
      </Part>
      <Part title={t('reconciliation.done.pairs')} count={matched.length}>
        <LongList items={matched} keyOf={(l) => l.id} label={t('reconciliation.done.pairs')}>
          {(line, place) => <PairRow desk={desk} line={line} editable={false} place={place} />}
        </LongList>
      </Part>
      <Part title={t('reconciliation.done.byHand')} count={marked.length}>
        <LongList items={marked} keyOf={(m) => m.id} label={t('reconciliation.done.byHand')}>
          {(movement, place) => <BookRow desk={desk} movement={movement} checked editable={false} place={place} />}
        </LongList>
      </Part>
    </>
  );
}

function Part({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="rec-part">
      <h2 className="t-title-lg">
        {title} <span className="rec-count num">{count}</span>
      </h2>
      {children}
    </section>
  );
}
