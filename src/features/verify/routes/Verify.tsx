// /e/:wsId/verificar — se comprueba al entrar: el libro entero se vuelve a calcular y se compara con lo guardado. El
// resultado en una frase, el código de hoy para el papel y, al lado, la comprobación de un papel.
import { Copy, Printer, RotateCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Id, IntegrityReport } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { Print } from '../../../app/data/ExportButton';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { bookVerified, playMoment, useMoment } from '../../../app/moments';
import { PaperView } from '../../../app/paper/PaperView';
import { paperWords } from '../../../app/paper/sheet';
import { useToday } from '../../../app/state/day';
import { useUiStore } from '../../../app/state/uiStore';
import { useT } from '../../../i18n';
import { formatDate, getLocale } from '../../../i18n/format';
import { Banner, Button, Card, IconButton, PageHeader, Progress, StampSlot } from '../../../ui';
import { PaperCheck } from '../components/PaperCheck';
import { Problems } from '../components/Problems';
import { verifyDefs } from '../data';
import { once } from '../once';
import { constancyPaper } from '../paper';
import { progressOf, setProgress, subscribeProgress } from '../progress';
import '../verify.css';

const count = (n: number) => new Intl.NumberFormat(getLocale()).format(n);

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const report = useCuadraQuery(verifyDefs.run(ws, (p) => setProgress(ws, p)));
  const data = report.data;

  useEffect(() => {
    if (data === undefined) return;
    once(`${ws}:${data.checkedAt}`, () => {
      // Lo que encuentra queda apuntado: de ahí salen el aviso de Inicio y el de arriba.
      void cuadra.settings.setWs(ws, 'integrity.last', { checkedAt: data.checkedAt, problemCount: data.problemCount }).catch(() => undefined);
      // El sello lo enseña esta pantalla, que además lo dice en grande: si no llega a tiempo, no hace falta un aviso encima.
      if (data.ok) playMoment(bookVerified(ws), () => undefined);
    });
  }, [cuadra, ws, data]);

  return (
    <div className="vfy">
      <PageHeader title={t('verify.name')} />
      <div className="vfy-grid">
        {report.error !== null ? (
          <Banner tone="error" title={errorMessage(report.error, t)} />
        ) : data === undefined ? (
          <Working ws={ws} />
        ) : (
          <Result ws={ws} r={data} busy={report.isFetching} onAgain={() => void report.refetch()} />
        )}
        <PaperCheck ws={ws} fingerprint={data?.fingerprint ?? null} />
      </div>
    </div>
  );
}

function Working({ ws }: { ws: Id }) {
  const t = useT();
  const p = useSyncExternalStore(subscribeProgress, () => progressOf(ws));
  return (
    <Card className="vfy-seal" data-state="working">
      <StampSlot state="working" size="6rem" />
      <div className="vfy-seal__bar">
        <Progress
          label={t('verify.working')}
          value={p === undefined ? 0 : p.done / p.total}
          {...(p === undefined ? {} : { detail: t('verify.progress', { done: count(p.done), total: count(p.total) }) })}
        />
      </div>
    </Card>
  );
}

function Result({ ws, r, busy, onAgain }: { ws: Id; r: IntegrityReport; busy: boolean; onAgain: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const today = useToday();
  const currency = useCurrency();
  const pushToast = useUiStore((s) => s.pushToast);
  const stamp = useMoment('book_verified', ws);
  const [printing, setPrinting] = useState<{ label: string; issuer: Parameters<typeof constancyPaper>[1] } | null>(null);
  const copy = () =>
    navigator.clipboard.writeText(r.fingerprint).then(
      () => void pushToast({ message: 'verify.copied', tone: 'info' }),
      () => void pushToast({ message: 'verify.copyFailed', tone: 'warn' }),
    );
  const print = async () => {
    const { issuer } = await cuadra.invoices.defaults(ws, { date: today });
    setPrinting({ label: t('verify.paper.title'), issuer });
  };
  return (
    <div className="vfy-result">
      <Card variant={r.ok ? 'forest' : 'plain'} className="vfy-seal" data-state={r.ok ? 'ok' : 'bad'} aria-busy={busy || undefined}>
        <IconButton className="vfy-seal__again" icon={RotateCw} label={t('verify.again')} data-busy={busy || undefined} onClick={onAgain} />
        {r.ok ? <StampSlot state={stamp} size="6rem" /> : <TriangleAlert className="vfy-seal__warn" aria-hidden="true" />}
        <h2 className="vfy-seal__what">{r.ok ? t('verify.ok') : t('verify.bad', { n: r.problemCount })}</h2>
        <p className="vfy-seal__why">{r.ok ? t('verify.ok.why') : t('verify.bad.why')}</p>
        {/* Con problemas, lo que importa es la lista: ni cifras ni código que enseñar. */}
        {r.ok ? (
          <>
            <dl className="vfy-seal__counts">
              {(
                [
                  [r.movements, 'verify.movements'],
                  [r.actions, 'verify.changes'],
                  // Sin fotos no se dice nada de fotos.
                  ...(r.attachments === 0 ? [] : [[r.attachments, 'verify.files'] as const]),
                ] as const
              ).map(([n, key]) => (
                <div key={key}>
                  <dt>{t(key, { n })}</dt>
                  <dd>{count(n)}</dd>
                </div>
              ))}
            </dl>
            <div className="vfy-seal__code">
              <span>{t('verify.code')}</span>
              <strong>{r.fingerprint}</strong>
            </div>
          </>
        ) : null}
        <div className="vfy-seal__actions">
          <Button variant={r.ok ? 'on-forest' : 'secondary'} icon={Printer} onClick={() => void print()}>
            {t('verify.print')}
          </Button>
          {r.ok ? (
            <Button variant="on-forest" icon={Copy} aria-label={t('verify.copyName')} onClick={() => void copy()}>
              {t('verify.copy')}
            </Button>
          ) : null}
        </div>
        {r.since === null || !r.ok ? null : <p className="vfy-seal__since">{t('verify.since', { date: formatDate(r.since.slice(0, 10)) })}</p>}
      </Card>
      {r.ok ? null : <Problems r={r} />}
      {printing === null ? null : (
        <Print name={printing.label} onDone={() => setPrinting(null)}>
          <PaperView paper={constancyPaper(r, printing.issuer, paperWords(t, currency))} label={printing.label} />
        </Print>
      )}
    </div>
  );
}
