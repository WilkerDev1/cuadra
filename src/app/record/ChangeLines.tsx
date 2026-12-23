// Antes y después, igual en el pie de cada ficha y en Historial: qué dato, lo que decía (tachado) y lo que dice.
import { ArrowRight } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../../ui';
import type { ChangeLine } from '../data/changes';
import './record.css';

/** `max`: cuántas caben en una lista; de las demás se dice cuántas son. */
export function ChangeLines({ lines, max, className }: { lines: readonly ChangeLine[]; max?: number; className?: string }) {
  const t = useT('auditlog');
  const shown = max === undefined || lines.length <= max ? lines : lines.slice(0, max);
  const rest = lines.length - shown.length;
  if (lines.length === 0) return null;
  return (
    <span className={cx('rec-changes', max !== undefined && 'rec-changes--brief', className)}>
      {shown.map((l, i) => (
        <span key={`${l.path} ${i}`} className="rec-change">
          <span className="rec-change__label">{l.path === 'void_reason' ? t('reason') : l.label}</span>
          <span className="visually-hidden">: </span>
          <span className="rec-change__values">
            {l.old === null ? null : (
              <>
                <span className="visually-hidden">{t('changeFrom')} </span>
                <del>{l.old}</del>
                <ArrowRight aria-hidden="true" />
                <span className="visually-hidden"> {t('changeTo')} </span>
              </>
            )}
            {l.new === null ? <span className="rec-change__none">{t('empty.value')}</span> : <ins>{l.new}</ins>}
          </span>
        </span>
      ))}
      {rest === 0 ? null : <span className="rec-change__more">{t('moreChanges', { n: rest })}</span>}
    </span>
  );
}
