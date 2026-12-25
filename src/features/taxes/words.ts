// Cómo se dice cada cosa de Impuestos. Siempre el nombre corriente delante y la sigla detrás.
import { useCallback, useMemo } from 'react';
import { useMoneyFormat } from '../../app/data/hooks';
import { useToday } from '../../app/state/day';
import { boxName, type FiscalIssue, type IsoDate, type Minor, type MonthObligation, type Obligation, type SheetBox } from '../../core';
import { useT } from '../../i18n';
import { dayDiff, formatDate, formatLongDay, formatMonthName, formatPeriod, formatRelativeDay, formatShortDate } from '../../i18n/format';
import type { SelectOption } from '../../ui';
import { dots, firstOf, ir17Total, isEmpty, type Fix } from './model';

/** «noviembre 2026». */
export const monthText = (month: string): string => formatPeriod(firstOf(month), 'month');
/** «noviembre», y con el año si no es el de hoy. */
export const shortMonth = (month: string, today: IsoDate): string => (month.slice(0, 4) === today.slice(0, 4) ? formatMonthName(Number(month.slice(5))) : monthText(month));

/** Lo que frena un archivo se dice con su motivo: «un dato» no ayuda a nadie. */
export const issueKey = (f: Fix): string => {
  if (f.code === 'own_tax_id') return 'taxes.fix.own';
  // Del pago al exterior se piden el país, el servicio y el documento juntos: se nombra eso y no el primero que falte.
  if (f.fix.do === 'voucher_data') return 'taxes.fix.foreign';
  if (f.code === 'it1_check') return `fiscal.check.${String(f.data['check'])}`;
  return f.code === 'file_blocked' ? `fiscal.file.${String(f.data['file'])}` : `fiscal.issue.${f.code}`;
};

export function useTaxWords() {
  const t = useT();
  const money = useMoneyFormat();
  const today = useToday();
  return useMemo(() => {
    const name = (o: Pick<Obligation, 'key'>) => t(`fiscal.obligation.${o.key}`);
    /** «Vence el lunes 15 dic, en 5 días», o el mes si el día no se sabe. */
    const due = (o: Pick<Obligation, 'dueDate' | 'confirmed'>): string => {
      if (!o.confirmed) return t('taxes.due.month', { month: shortMonth(o.dueDate.slice(0, 7), today) });
      const when = formatRelativeDay(o.dueDate, today);
      const away = dayDiff(o.dueDate, today);
      if (away < 0) return t('taxes.due.late', { date: formatShortDate(o.dueDate, today), when });
      return away < 2 ? t('taxes.due.now', { when }) : t('taxes.due.on', { date: formatLongDay(o.dueDate, { year: o.dueDate.slice(0, 4) !== today.slice(0, 4) }), when });
    };
    /** Lo que lleva su hoja hoy, en pocas palabras. */
    const carries = (o: MonthObligation): string | null => {
      if (o.installment !== null) return t('taxes.installment', { n: o.installment.number, of: o.installment.of });
      if (o.figures === null) return null;
      const count = o.figures['count'];
      if (count === undefined) return null;
      if (isEmpty(o)) return t(o.whenEmpty === 'skip' ? 'taxes.empty.skip' : 'taxes.empty.zero');
      const consumers = o.figures['consumers'] ?? 0;
      return dots([
        count === 0 ? null : t(o.key === '608' ? 'taxes.carries.voided' : 'taxes.carries', { n: count }),
        consumers === 0 ? null : t('taxes.carries.consumers', { n: consumers }),
      ]);
    };
    const pays = (o: MonthObligation): Minor | null => (o.key === 'it1' ? (o.figures?.['totalMinor'] ?? null) : o.key === 'ir17' ? (o.figures?.['toPayMinor'] ?? null) : null);
    const figure = (key: string, minor: Minor) => (key === 'count' || key === 'consumers' ? String(minor) : money(minor));
    /** «De 9 a 10 comprobantes». */
    const changed = (o: MonthObligation): string[] => o.changes.map((c) => t('taxes.changed.figure', { what: t(`taxes.figure.${c.figure}`), before: figure(c.figure, c.before), after: figure(c.figure, c.after) }));
    const issue = (i: FiscalIssue) => t(issueKey(i));
    return { name, due, carries, pays, changed, issue, money, today, month: (m: string) => shortMonth(m, today), date: (d: IsoDate) => formatShortDate(d, today), fullDate: formatDate };
  }, [t, money, today]);
}
export type TaxWords = ReturnType<typeof useTaxWords>;

/** Los motivos que pide la DGII en el 608. El 4, corregir los datos, es el de siempre. */
export const VOID_CODES = [4, 5, 6, 7, 8, 1, 2, 3, 9, 10] as const;

/** Tipos de gasto (606) o de ingreso (607), con su número detrás. */
export function useTypeOptions(side: 'purchase' | 'income'): SelectOption[] {
  const t = useT();
  return useMemo(() => Array.from({ length: side === 'purchase' ? 11 : 6 }, (_, i) => ({ value: String(i + 1), label: `${t(`taxes.type.${side}.${i + 1}`)} · ${String(i + 1).padStart(2, '0')}` })), [t, side]);
}

/** El nombre corriente de una casilla. */
export function useBoxName(): (form: 'it1' | 'ir17', box: SheetBox, list: readonly SheetBox[]) => string {
  const t = useT();
  return useCallback((form, box, list) => (form === 'ir17' && box.from !== 'entries' ? t(`taxes.ir17.${ir17Total(list, box.box)}`) : (boxName(form, box.box) ?? t('taxes.box', { box: box.box }))), [t]);
}
