// /e/:ws/ajustes/impuestos/comprobantes: los rangos que autorizó la DGII, cuántos quedan y cuándo vencen.
import { useState } from 'react';
import { Ban, Plus, Ticket } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { SettingsPage } from '../../../app/settings';
import type { FiscalSequence } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Dialog, Disclosure, Menu, Meter, Skeleton } from '../../../ui';
import { Failed } from '../components/bits';
import { taxDefs, useTax } from '../data';
import { sequenceTone } from '../model';
import { useTaxWords } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const q = useTax(taxDefs.sequences(ws));
  const [closing, setClosing] = useState<FiscalSequence | null>(null);
  const close = useCuadraMutation((c, s: FiscalSequence) => c.fiscal.closeSequence(ws, s.prefix, s.from), { successToast: 'taxes.toast.sequenceClosed' });
  const to = (path: string) => resolveTo('workspace', `ajustes/impuestos/comprobantes${path}`, ws);
  const add = () => go(to('/nuevo'));
  const list = q.data ?? [];
  const live = list.filter((s) => s.state === 'active');
  const rest = list.filter((s) => s.state !== 'active');
  return (
    <SettingsPage
      section="taxes"
      title={t('taxes.seq.title')}
      wide
      back={{ to: resolveTo('workspace', 'ajustes/impuestos', ws), label: t('taxes.settings') }}
      actions={list.length === 0 ? null : <><Button icon={Plus} onClick={add}>{t('taxes.seq.addShort')}</Button><Menu label={t('taxes.more')} items={[{ id: 'void', label: t('taxes.unused.title'), icon: Ban, onSelect: () => go(to('/anular')) }]} /></>}
    >
      {q.isError ? <Failed retry={() => void q.refetch()} /> : q.data === undefined ? <Skeleton rows={4} /> : list.length === 0 ? (
        <div className="tx-seqnone">
          <Ticket aria-hidden="true" />
          <p className="t-title-lg">{t('taxes.seq.empty')}</p>
          <Button variant="filled" size="lg" icon={Plus} onClick={add}>{t('taxes.seq.add')}</Button>
        </div>
      ) : (
        <>
          <ul className="tx-seqs">{live.map((s) => <Sequence key={`${s.prefix}${s.from}`} s={s} onClose={() => setClosing(s)} />)}</ul>
          {rest.length === 0 ? null : <Disclosure label={t('taxes.seq.old')} aside={rest.length} open={live.length === 0}><ul className="tx-seqs">{rest.map((s) => <Sequence key={`${s.prefix}${s.from}`} s={s} />)}</ul></Disclosure>}
        </>
      )}
      <Dialog
        open={closing !== null}
        onClose={() => setClosing(null)}
        variant="destructive"
        title={closing === null ? '' : t('taxes.seq.closeAsk', { n: closing.remaining, prefix: closing.prefix })}
        description={t('taxes.seq.closeWhat')}
        confirmLabel={t('taxes.seq.close')}
        cancelLabel={t('taxes.cancel')}
        confirmLoading={close.isPending}
        onConfirm={() => closing !== null && close.mutate(closing, { onSettled: () => setClosing(null) })}
      />
    </SettingsPage>
  );
}

function Sequence({ s, onClose }: { s: FiscalSequence; onClose?: () => void }) {
  const t = useT();
  const words = useTaxWords();
  const size = s.to - s.from + 1;
  const tone = sequenceTone(s, words.today);
  return (
    <li className="tx-seq" data-tone={tone}>
      <div className="tx-seq__head">
        <h3>{t(`fiscal.voucher.${s.prefix.slice(1)}`)} <span className="num">{s.prefix}</span></h3>
        {onClose === undefined ? null : <Menu label={t('ui.moreActions', { name: s.prefix })} items={[{ id: 'close', label: t('taxes.seq.close'), icon: Ban, tone: 'danger', onSelect: onClose }]} />}
      </div>
      <p className="tx-seq__left"><strong className="num">{s.state === 'active' ? s.remaining : 0}</strong> {t('taxes.seq.left', { n: s.state === 'active' ? s.remaining : 0 })}</p>
      <Meter value={(s.next - s.from) / size} tone={tone === 'ok' ? 'ok' : 'warn'} />
      <p className="tx-seq__meta num">
        <span>{s.nextNumber === null ? t(`taxes.seq.state.${s.state}`) : t('taxes.seq.next', { number: s.nextNumber })}</span>
        {s.expiresOn === null ? null : <span>{t(s.state === 'expired' ? 'taxes.seq.expired' : 'taxes.seq.expires', { date: words.fullDate(s.expiresOn) })}</span>}
      </p>
    </li>
  );
}
