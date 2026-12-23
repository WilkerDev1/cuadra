// Antes y después, igual en el pie de cada ficha y en Historial: qué dato, lo que decía (tachado) y lo que dice.
import { ArrowRight } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../../ui';
import { fromChange, LONG_CHANGE, type ChangeLine } from '../data/changes';
import './record.css';

/** `max`: cuántas caben en una lista; de las demás se dice cuántas son. */
export function ChangeLines({ lines, max, className }: { lines: readonly ChangeLine[]; max?: number; className?: string }) {
  const t = useT('auditlog');
  const shown = max === undefined || lines.length <= max ? lines : lines.slice(0, max);
  const rest = lines.length - shown.length;
  if (lines.length === 0) return null;
  const brief = max !== undefined;
  return (
    <span className={cx('rec-changes', brief && 'rec-changes--brief', className)}>
      {shown.map((l, i) => {
        const [old, now] = brief && l.old !== null && l.new !== null ? fromChange(l.old, l.new) : [l.old, l.new];
        return (
          <span key={`${l.path} ${i}`} className="rec-change">
            <span className="rec-change__label">{l.path === 'void_reason' ? t('reason') : l.label}</span>
            <span className="visually-hidden">: </span>
            <span className="rec-change__values" data-long={(old?.length ?? 0) + (now?.length ?? 0) > LONG_CHANGE || undefined}>
              {old === null ? null : (
                <>
                  <span className="visually-hidden">{t('changeFrom')} </span>
                  <del>{old}</del>
                </>
              )}
              <span className="rec-change__new">
                {old === null ? null : (
                  <>
                    <ArrowRight aria-hidden="true" />
                    <span className="visually-hidden"> {t('changeTo')} </span>
                  </>
                )}
                {now === null ? <span className="rec-change__none">{t('empty.value')}</span> : <ins>{now}</ins>}
              </span>
            </span>
          </span>
        );
      })}
      {rest === 0 ? null : <span className="rec-change__more">{t('moreChanges', { n: rest })}</span>}
    </span>
  );
}
