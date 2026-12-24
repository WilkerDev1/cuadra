// Una señal dicha: de qué es, qué pasó y con qué datos, y cómo se contesta. La usan la pantalla de Señales, su ficha y
// Cierres: las tres dicen lo mismo con las mismas palabras. Neutro siempre: qué pasó, nunca quién tuvo la culpa.
import { useCallback } from 'react';
import type { Minor, Signal } from '../../core';
import { useT } from '../../i18n';
import { formatMonthOf, formatShortDate } from '../../i18n/format';
import { useToday } from '../state/day';
import { useMoneyFormat } from './hooks';
import { useCuadraMutation } from './useCuadraMutation';

export interface SignalWords {
  /** Qué vio: «Dos iguales». */
  rule: string;
  /** De qué cosa: la descripción del movimiento o la cuenta contada. */
  title: string;
  /** Por qué la enseña, con sus datos. */
  why: string;
  /** La cifra de la que habla la fila. */
  minor: Minor;
  direction: 'in' | 'out' | null;
}

export function useSignalWords(): (s: Pick<Signal, 'rule' | 'facts'>) => SignalWords {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  return useCallback(
    (s: Pick<Signal, 'rule' | 'facts'>): SignalWords => {
      const f = s.facts;
      const num = (k: string) => Number(f[k] ?? 0);
      const day = (k: string) => formatShortDate(String(f[k]), today);
      const rule = t(`signals.rule.${s.rule}`);
      const description = String(f['description'] ?? '');
      const title = s.rule === 'count_difference' ? String(f['account']) : description !== '' ? description : t(`ui.kind.${String(f['kind'])}`);
      const why = (() => {
        switch (s.rule) {
          case 'unusual_amount':
            return t('signals.why.unusual_amount', { times: num('times'), category: String(f['category']) });
          case 'duplicate':
            return f['batchCount'] !== undefined ? t('signals.why.duplicate.batch', { n: num('batchCount') }) : t('signals.why.duplicate', { seq: num('otherSeq'), date: day('otherDate') });
          case 'lowered':
            return t('signals.why.lowered', { amount: money(num('originalMinor')), n: num('days') });
          case 'late_void':
            return t(String(f['reason']) === '' ? 'signals.why.late_void' : 'signals.why.late_void.reason', { n: num('days'), reason: String(f['reason']) });
          case 'changed_after_count':
            return t(`signals.why.changed_after_count.${String(f['change'])}`, { date: day('countDate') });
          case 'backdated':
            return t('signals.why.backdated', { n: num('days') });
          case 'count_difference':
            return t(num('differenceMinor') < 0 ? 'signals.why.count_difference.short' : 'signals.why.count_difference.over', { amount: money(Math.abs(num('differenceMinor'))), date: day('on') });
        }
      })();
      const minor = s.rule === 'count_difference' ? Math.abs(num('differenceMinor')) : num('amountMinor');
      const direction = s.rule === 'count_difference' || String(f['kind']) === 'transfer' ? null : (String(f['direction']) as 'in' | 'out');
      return { rule, title, why, minor, direction };
    },
    [t, today, money],
  );
}

/** «Está bien» en un toque, y «Deshacer» la devuelve a la lista. */
export function useReviewSignal() {
  const review = useCuadraMutation((c, i: { key: string; note?: string }) => c.signals.review(i.key, i.note), {
    successToast: (_, i) => ({ key: i.note === undefined || i.note === '' ? 'signals.reviewed' : 'signals.reviewedNoted' }),
    undo: (c, s) => c.signals.unreview(s.key),
  });
  const unreview = useCuadraMutation((c, key: string) => c.signals.unreview(key), {
    successToast: 'signals.unreviewed',
  });
  return { review, unreview };
}

/** «marzo», con el año si no es este. */
export const useMonthName = () => {
  const today = useToday();
  return (month: string): string => formatMonthOf(month.slice(0, 7), today);
};
