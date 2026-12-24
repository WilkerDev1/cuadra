// El nombre que lleva un lote si nadie le pone otro.
import { t } from '../../../i18n';
import { formatDayMonth, getLocale } from '../../../i18n/format';

/** Nombre automático editable: «Lote 27 nov, 14:32». */
export function defaultBatchLabel(now: Date = new Date()): string {
  const day = formatDayMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
  const time = new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  return t('capture.batch.defaultLabel', { date: day, time });
}
