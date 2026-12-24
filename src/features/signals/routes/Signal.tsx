// /e/:wsId/senales/:signalId — la señal entera: lo que vio dibujado, sus datos, el movimiento y su respuesta, con una nota
// si hace falta decir por qué está bien.
import { Calculator, Check, Receipt, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useReviewSignal, useSignalWords } from '../../../app/data/signals';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Detail, DetailData, Field, Input, Skeleton, TintMark, type DetailAction, type DetailRow } from '../../../ui';
import { Drawing } from '../components/Drawing';
import { signalDefs } from '../data';
import { countIdOf, drawnTwice, isDated } from '../logic';
import '../signals.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { signalId = '' } = useParams();
  const list = useCuadraQuery(signalDefs.list(ws));
  const accounts = useCuadraQuery(queryDefs.accounts(ws, { includeArchived: true }));
  const words = useSignalWords();
  const { review, unreview } = useReviewSignal();
  const [note, setNote] = useState('');
  if (list.error !== null) return <Banner tone="error" title={errorMessage(list.error, t)} />;
  if (list.data === undefined || accounts.data === undefined) return <Skeleton rows={6} />;
  const s = list.data.find((x) => x.key === signalId);
  // Cambió lo que la hacía saltar: ya no hay señal que contestar.
  if (s === undefined) return <Banner tone="info" title={t('signals.gone')} />;

  const w = words(s);
  const account = accounts.data.find((a) => a.id === s.accountId);
  const countId = countIdOf(s);
  const tx = s.transactionId === null ? null : hrefFor({ type: 'movement', id: s.transactionId }, ws);
  const count = countId === null ? null : hrefFor({ type: 'count', id: countId }, ws);
  const link = (id: string, label: string, value: string, to: string | null): DetailRow => ({ id, label, value, ...(to === null ? {} : { href: hrefOf(to) }) });
  const rows: DetailRow[] = [
    ...(tx === null ? [] : [link('tx', t('signals.movement'), t('signals.seq', { seq: Number(s.facts['seq']) }), tx)]),
    ...(account === undefined ? [] : [link('account', t('signals.account'), account.name, hrefFor({ type: 'account', id: account.id }, ws))]),
    ...(s.facts['category'] === undefined ? [] : [link('category', t('signals.category'), String(s.facts['category']), null)]),
    ...(s.reviewed === null
      ? []
      : [
          link('reviewed', t('signals.reviewedOn'), formatDate(s.reviewed.at.slice(0, 10)), null),
          ...(s.reviewed.note === '' ? [] : [{ ...link('note', t('signals.note'), s.reviewed.note, null), wide: true }]),
        ]),
  ];
  const actions: DetailAction[] = [
    s.reviewed === null
      ? { id: 'ok', label: t('signals.ok'), icon: Check, loading: review.isPending, onSelect: () => review.mutate({ key: s.key, note: note.trim() }) }
      : { id: 'back', label: t('signals.back'), icon: RotateCcw, loading: unreview.isPending, onSelect: () => unreview.mutate(s.key) },
    ...(tx === null ? [] : [{ id: 'movement', label: t('signals.seeMovement'), icon: Receipt, onSelect: () => go(tx) }]),
    ...(count === null ? [] : [{ id: 'count', label: t('signals.seeCount'), icon: Calculator, onSelect: () => go(count) }]),
  ];
  return (
    <Detail
      face={<TintMark {...thingMark('signal')} size="3.5rem" />}
      kind={w.rule}
      title={w.title}
      {...(isDated(s.rule) ? { amount: <AmountText minor={w.minor} currency={currency} size="l" neutral /> } : {})}
      {...(drawnTwice(s) ? {} : { meta: w.why })}
      actions={actions}
      media={
        <div className="sig-detail">
          <Drawing s={s} />
          {s.reviewed === null ? (
            <Field label={t('signals.noteOptional')}>
              <Input value={note} maxLength={200} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </Field>
          ) : null}
        </div>
      }
    >
      <DetailData rows={rows} />
    </Detail>
  );
}
