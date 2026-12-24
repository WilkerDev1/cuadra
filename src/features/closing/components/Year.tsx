// El año del libro: cada mes con lo que quedó, el sello en los cerrados y el hueco en el que toca.
import type { ClosingYear, PeriodClosing } from '../../../core';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useOpenDetail } from '../../../app/registry/inspector';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatMonthName, formatMonthOf, formatShortDate } from '../../../i18n/format';
import { YearStrip, type YearMonth } from '../../../ui';
import { monthSpan } from '../names';

export function Year({ data, closings, onYear, played }: { data: ClosingYear; closings: readonly PeriodClosing[]; onYear: (year: number) => void; /** El cierre que se acaba de hacer: su sello cae. */ played: string | null }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const money = useMoneyFormat();
  const today = useToday();
  const opened = useOpenDetail()?.split('/cierres/')[1]?.split('?')[0];
  const byId = new Map(closings.map((c) => [c.id, c]));
  const most = Math.max(1, ...data.months.map((m) => Math.abs(m.balanceMinor ?? 0)));
  const upTo = closings.find((c) => c.reopenedAt === null)?.throughDate;

  const months = data.months.map((m): YearMonth => {
    const n = Number(m.month.slice(5));
    const word = formatMonthName(n);
    const name = word.charAt(0).toUpperCase() + word.slice(1);
    const closing = m.closingId === null ? undefined : byId.get(m.closingId);
    const to =
      m.state === 'closed' && m.closingId !== null ? hrefFor({ type: 'closing', id: m.closingId }, ws) : m.count > 0 ? movementsHref(ws, { period: monthSpan(m.month) }) : null;
    return {
      id: m.month,
      short: formatMonthOf(m.month, `${m.month}-01`, { short: true }),
      label: t(`closing.year.${m.state}`, { month: name, amount: m.balanceMinor === null ? '' : money(m.balanceMinor) }),
      state: m.state,
      level: m.balanceMinor === null ? 0 : Math.abs(m.balanceMinor) / most,
      below: (m.balanceMinor ?? 0) < 0,
      current: opened !== undefined && opened === m.closingId,
      // El sello solo sale si lo de antes y los movimientos dan el saldo con que se cerró.
      ...(m.state === 'closed' && closing?.run.squares === true ? { seal: closing.id === played ? ('play' as const) : ('seal' as const) } : {}),
      ...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) }),
    };
  });
  return (
    <YearStrip
      year={data.year}
      months={months}
      first={data.firstYear}
      last={data.lastYear}
      onYear={onYear}
      note={upTo === undefined ? t('closing.none') : t('closing.upTo', { date: formatShortDate(upTo, today) })}
      className="cls-year"
    />
  );
}
