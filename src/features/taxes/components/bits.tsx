import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Check, Copy, Lock } from 'lucide-react';
import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useUiStore } from '../../../app/state/uiStore';
import type { FiscalMonth, IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName } from '../../../i18n/format';
import { Banner, Button, EmptyState, IconButton } from '../../../ui';
import { taxHref } from '../data';
import { monthText } from '../words';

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

/** Tras pulsar guardar, el foco va al primer campo que quedó señalado (DESIGN §4 «Formulario»). */
export function focusBad(form: HTMLFormElement): void {
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"], .ui-field--invalid :is(input, button)')?.focus());
}

/** Lo que se puede enfocar dentro, o el primer título: así se oye dónde quedó uno. */
function landing(el: HTMLElement): HTMLElement | null {
  if (el.matches('[tabindex], h1, h2, h3, button, input, select')) return el;
  return el.querySelector<HTMLElement>('h1, h2, h3') ?? el.querySelector<HTMLElement>('input, select, button, a[href]');
}

/**
 * Lo que se pulsó ya no está (se arregló lo último, se marcó presentado, el aviso se fue): el foco va a lo que salió en su
 * sitio y no se queda en el aire. `when`: cuando cambia, se mira. `onMount`: también la primera vez, para lo que aparece.
 */
export function useFocusWhenLost<E extends HTMLElement>(when: unknown = null, onMount = false): RefObject<E | null> {
  const ref = useRef<E>(null);
  const first = useRef(true);
  const last = useRef(when);
  useEffect(() => {
    const changed = !Object.is(last.current, when) || (first.current && onMount);
    first.current = false;
    last.current = when;
    if (!changed) return;
    // La hoja que se cierra suelta el foco un poco después de pintarse esto.
    const timers = [30, 200, 500].map((ms) =>
      window.setTimeout(() => {
        const at = document.activeElement;
        const el = ref.current === null || (at !== null && at !== document.body) ? null : landing(ref.current);
        if (el === null) return;
        if (el.matches('h1, h2, h3')) el.tabIndex = -1;
        el.focus({ preventScroll: true });
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [when, onMount]);
  return ref;
}

/** Un mes anterior al primero que se declara: no hay nada en cero que presentar, no es suyo. */
export function Before({ since, onGo }: { since: string; onGo: () => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const month = monthText(since);
  return (
    <EmptyState
      variant="no-results"
      message={t('taxes.before', { month })}
      action={
        <>
          <Button variant="filled" onClick={onGo}>{t('taxes.before.go', { month })}</Button>
          <Button variant="ghost" onClick={() => go(resolveTo('workspace', 'ajustes/impuestos', ws))}>{t('taxes.before.change')}</Button>
        </>
      }
    />
  );
}

/** El libro está cerrado hasta más allá del mes: se ve, pero ya no se cambia. */
export function ClosedNote({ m }: { m: Pick<FiscalMonth, 'to' | 'closedThrough'> }) {
  const t = useT();
  const ws = useWorkspaceId();
  if (m.closedThrough === null || m.to > m.closedThrough) return null;
  return (
    <span className="tx-closed">
      <Lock aria-hidden="true" />
      <Link to={resolveTo('workspace', 'cierres', ws)} viewTransition>{t('taxes.closed')}</Link>
    </span>
  );
}
