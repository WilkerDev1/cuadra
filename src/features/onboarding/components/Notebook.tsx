import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { ACCOUNT_ICON, cssColor, prefersReducedMotion, SpaceMark, Wordmark } from '../../../ui';
import { moduleDef } from '../../../app/registry/modules';
import type { Currency } from '../../../core';
import { useT } from '../../../i18n';
import { FIXED_ICON } from '../icons';
import type { NotebookContent, NotebookLine } from '../notebook';

/** Los renglones que ya estaban ceden el sitio en vez de saltar (FLIP con la API de animaciones). */
function useMakeRoom(keys: string) {
  const ref = useRef<HTMLUListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    const css = getComputedStyle(document.documentElement);
    const duration = parseFloat(css.getPropertyValue('--dur-spatial')) || 380;
    const easing = css.getPropertyValue('--ease-spatial').trim() || 'ease';
    for (const el of ref.current?.querySelectorAll<HTMLElement>('[data-line]') ?? []) {
      const key = el.dataset['line']!;
      now.set(key, el.offsetTop);
      const before = tops.current.get(key);
      if (before === undefined || before === el.offsetTop || prefersReducedMotion()) continue;
      el.animate([{ translate: `0 ${before - el.offsetTop}px` }, { translate: '0 0' }], { duration, easing });
    }
    tops.current = now;
  }, [keys]);
  return ref;
}

/** Lo último que se contestó, arriba: es lo que se está mirando. */
function useNewestFirst(lines: readonly NotebookLine[]): NotebookLine[] {
  const order = useRef<string[]>([]);
  const present = new Set(lines.map((l) => l.key));
  const known = order.current.filter((k) => present.has(k));
  const fresh = lines.map((l) => l.key).filter((k) => !known.includes(k));
  // La primera vez van en su orden; después, lo recién añadido entra por arriba.
  order.current = order.current.length === 0 ? fresh : [...fresh, ...known];
  const byKey = new Map(lines.map((l) => [l.key, l]));
  return order.current.map((k) => byKey.get(k)!);
}

export interface NotebookProps {
  /** null: cerrada, solo la portada. */
  content: NotebookContent | null;
  name: string;
  color: string;
  currency: Currency;
  /** Hay otra detrás (las dos cosas). */
  behind?: boolean;
}

/** La libreta que se va armando con cada respuesta. Para un lector de pantalla es una imagen con su descripción. */
export function Notebook({ content, name, color, currency, behind = false }: NotebookProps) {
  const t = useT();
  const lines = useNewestFirst(content?.lines ?? []);
  const list = useMakeRoom(lines.map((l) => l.key).join());
  const labelOf = (l: NotebookLine) => (l.kind === 'account' ? l.name : t(`onboarding.fixed.${l.fixed.key}`));
  const tabs = (content?.tabs ?? []).map(moduleDef);
  const label =
    content === null
      ? t('onboarding.book.closed')
      : t('onboarding.book.open', { name, list: new Intl.ListFormat('es').format([...lines.map(labelOf), ...tabs.map((m) => t(m.labelKey))]) });
  return (
    <div className="book" role="img" aria-label={label} data-open={content === null ? undefined : ''}>
      {behind ? <div className="book__behind" /> : null}
      <div className="book__tabs">
        {tabs.map((m, i) => (
          <span key={m.id} className="book__tab" style={{ '--tab': `var(--tint-${(i % 8) + 1}-container)` } as CSSProperties}>
            <m.icon aria-hidden="true" />
            <span className="book__tabname">{t(m.labelKey)}</span>
          </span>
        ))}
      </div>
      <div className="book__sheet">
        <div className="book__head">
          <SpaceMark id="nuevo" name={name} color={color} size="2.25rem" />
          <span className="book__name">{name}</span>
        </div>
        <ul className="book__lines" ref={list} role="presentation">
          {lines.map((l) => {
            const Icon = l.kind === 'account' ? ACCOUNT_ICON[l.type] : FIXED_ICON[l.fixed.key];
            return (
              <li key={l.key} data-line={l.key} className="book__line">
                <Icon aria-hidden="true" className="book__icon" />
                <span className="book__what">
                  {labelOf(l)}
                  {l.kind === 'fixed' ? <span className="book__when">{t(l.fixed.freq === 'week' ? 'onboarding.every.week' : l.fixed.days.length > 1 ? 'onboarding.every.half_month' : 'onboarding.every.month')}</span> : null}
                </span>
                {/* El hueco donde irá el monto: la libreta no se inventa cifras */}
                <span className="book__blank">
                  {l.kind === 'fixed' ? (l.fixed.kind === 'income' ? '+' : '−') : ''}
                  {currency.symbol ?? currency.code}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="book__cats">
          {(content?.categories ?? []).map((c) => (
            <span key={c.key} className="book__cat" style={{ background: cssColor(c.color ?? 'tint-8') }} />
          ))}
        </div>
      </div>
      <div className="book__cover">
        <Wordmark />
      </div>
    </div>
  );
}
