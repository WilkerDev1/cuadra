import { useEffect, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useUiStore } from '../../../app/state/uiStore';
import { shiftMonth, type IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName } from '../../../i18n/format';
import { Banner, Button, IconButton } from '../../../ui';
import { taxHref } from '../data';
import { monthText } from '../words';

/** ‹ Noviembre 2026 › */
export function MonthStepper({ month, last, onChange }: { month: string; last: string; onChange: (month: string) => void }) {
  const t = useT();
  return (
    <span className="tx-month">
      <IconButton icon={ChevronLeft} label={t('upcoming.month.prev')} onClick={() => onChange(shiftMonth(month, -1))} />
      <span aria-live="polite">{monthText(month)}</span>
      <IconButton icon={ChevronRight} label={t('upcoming.month.next')} disabled={month >= last} onClick={() => onChange(shiftMonth(month, 1))} />
    </span>
  );
}

/** El día en grande, como en un calendario de pared. Sin día seguro, solo el mes. */
export function DateLeaf({ date, confirmed, late = false }: { date: IsoDate; confirmed: boolean; late?: boolean }) {
  const month = formatMonthName(Number(date.slice(5, 7))).slice(0, 3);
  return (
    <span className="tx-leaf" data-late={late || undefined} aria-hidden="true">
      {confirmed ? <b className="num">{Number(date.slice(8))}</b> : null}
      <span>{month}</span>
    </span>
  );
}

export function Failed({ retry }: { retry: () => void }) {
  const t = useT();
  return <Banner tone="error" action={<Button onClick={retry}>{t('taxes.retry')}</Button>}>{t('taxes.error')}</Banner>;
}

/** Volver al mes desde un formulario. */
export function BackToMonth({ month }: { month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  return <IconButton icon={ArrowLeft} label={t('taxes.back')} onClick={() => go(taxHref(ws, '', month))} />;
}

/** Copia una cifra para pegarla en la Oficina Virtual. */
export function CopyButton({ text, name }: { text: string; name: string }) {
  const t = useT();
  const pushToast = useUiStore((s) => s.pushToast);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1_800);
    return () => clearTimeout(id);
  }, [done]);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setDone(true),
      () => pushToast({ message: 'taxes.copy.failed', tone: 'warn' }),
    );
  return <IconButton className="tx-copy" icon={done ? Check : Copy} label={t(done ? 'taxes.copy.done' : 'taxes.copy', { name })} data-done={done || undefined} onClick={() => void copy()} />;
}
