import { Check, Copy, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Button } from '../../../ui';
import { shortPath } from '../logic';

/** El último recurso si el navegador no deja usar el portapapeles. Tiene que correr dentro del clic. */
function copyByHand(text: string, near: Element): boolean {
  const before = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  field.className = 'cx-offscreen';
  near.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  }
}

const SHOWN_MS = 2000;

/** Copiar, con la respuesta en el propio botón: el icono y la palabra. */
export function CopyButton({ text, variant = 'secondary', onCopied }: { text: string; variant?: 'secondary' | 'primary'; onCopied?: () => void }) {
  const t = useT();
  const [did, setDid] = useState<'copied' | 'copyFailed' | null>(null);
  const timer = useRef(0);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      ok = ref.current !== null && copyByHand(text, ref.current);
    }
    window.clearTimeout(timer.current);
    setDid(ok ? 'copied' : 'copyFailed');
    if (ok) onCopied?.();
    timer.current = window.setTimeout(() => setDid(null), SHOWN_MS);
  };
  return (
    <span className="cx-copy" ref={ref}>
      <Button variant={variant} icon={did === 'copied' ? Check : did === 'copyFailed' ? X : Copy} onClick={() => void copy()}>
        {t(`connections.${did ?? 'copy'}`)}
      </Button>
      <span className="visually-hidden" role="status">
        {did === null ? '' : t(`connections.${did}`)}
      </span>
    </span>
  );
}

/** Las líneas exactas y dónde van. Se parten en vez de desplazarse: lo que se va a escribir se ve entero. */
export function Lines({ where, action, children }: { where: ReactNode; action?: ReactNode; children?: string }) {
  return (
    <figure className="cx-lines">
      <figcaption className="cx-lines__head">
        <span className="cx-lines__where">{where}</span>
        {action}
      </figcaption>
      {children === undefined ? null : (
        <pre className="cx-lines__text">
          <code>{children}</code>
        </pre>
      )}
    </figure>
  );
}

/** Una ruta: si no cabe, se parte entre carpetas. */
export const Path = ({ path }: { path: string }) => (
  <>
    {shortPath(path)
      .split(/(?<=[/\\])/)
      .map((part, i) => (
        <Fragment key={i}>
          {part}
          <wbr />
        </Fragment>
      ))}
  </>
);
