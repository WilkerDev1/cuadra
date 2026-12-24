// Deudas: cuánto falta para llegar a cero. Las que van en cuotas, sobre la misma línea de meses hasta su última; las demás,
// recogidas por lado. Quién es cada quien lo cuenta Personas. La tabla del contador es la misma lista (`?vista=tabla`).
import { useSearchParams } from 'react-router';
import { List as ListIcon, Table2 } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useOpenCard } from '../../../app/registry/open';
import { useListKeys } from '../../../app/state/useListKeys';
import type { DebtSide, DebtStatus } from '../../../core';
import { useT } from '../../../i18n';
import { formatPeriod } from '../../../i18n/format';
import { AmountText, Banner, Button, EmptyState, FEW, IconButton, LongList, PageHeader, Pieces, Skeleton, SumBand, SumBands, type ListItemProps, type SumPart } from '../../../ui';
import { DebtExport, DebtTable } from '../components/DebtTable';
import { DebtPiece } from '../components/DebtPiece';
import { DebtRest } from '../components/DebtRest';
import { DebtRow } from '../components/DebtRow';
import { Fold } from '../components/Fold';
import { Group } from '../components/Group';
import { PayMore, usePayMore } from '../components/PayMore';
import { Road } from '../components/Road';
import { StartDebts, StartPlans } from '../components/StartDebts';
import { VIEWS, viewOf, type DebtView } from '../logic/debts';
import { debtStanding, isRealDebt } from '../logic/people';
import { sideWord, usePlace } from '../use';
import '../people.css';

/** «Te deben» y «Debes», siempre en ese orden. */
const SIDES = ['owed', 'owe'] as const;

export function Component() {
  const t = useT();
  const { go } = usePlace();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const [params, setParams] = useSearchParams();
  const asked = params.get('lado');
  const side: DebtSide | null = asked === 'owed' || asked === 'owe' ? asked : null;
  const view = viewOf(params.get('ver'));
  const table = params.get('vista') === 'tabla';
  const outlook = useCuadraQuery(queryDefs.debtOutlook(ws));
  const list = useCuadraQuery(queryDefs.debts(ws, { includeSettled: true }));
  const opened = useOpenCard('deudas');
  const plans = (outlook.data?.plans ?? []).filter((p) => (side === null || p.side === side) && view !== 'loose');
  const more = usePayMore(plans, opened);

  const real = (list.data ?? []).filter(isRealDebt);
  const planned = new Set(outlook.data?.plans.map((p) => p.debtId));
  const own = real.filter((d) => side === null || d.side === side);
  const live = own.filter((d) => debtStanding(d) === 'overdue' || debtStanding(d) === 'pending');
  const loose = view === 'plans' ? [] : live.filter((d) => !planned.has(d.id));
  const clear = view === null ? own.filter((d) => debtStanding(d) === 'clear') : [];
  const closed = view === null ? own.filter((d) => d.settledAt !== null) : [];
  const keys = useListKeys({ rows: [...plans.map((p) => p.debtId), ...[...loose, ...clear, ...closed].map((d) => d.id)], ...(opened === null ? {} : { onMove: (id: string) => go(`deudas/${id}`, true) }) });

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) out.delete(k);
          else out.set(k, v);
        }
        return out;
      },
      { replace: true },
    );
  // Otra vez lo mismo, lo quita.
  const look = (s: DebtSide, next: DebtView) => (side === s && view === next ? set({ lado: null, ver: null }) : set({ lado: s, ver: next === null ? null : VIEWS[next] }));

  if (outlook.isError || list.isError) return <div className="ppl"><PageHeader title={t('debts.title')} /><Banner tone="error" action={<Button onClick={() => void Promise.all([outlook.refetch(), list.refetch()])}>{t('contacts.retry')}</Button>}>{t('debts.error')}</Banner></div>;
  if (outlook.data === undefined || list.data === undefined) return <div className="ppl"><PageHeader title={t('debts.title')} /><Skeleton rows={6} /></div>;
  // Vacío, lo que se crea va en el sitio y no dos veces.
  if (real.length === 0) return <div className="ppl"><PageHeader title={t('debts.title')} /><StartDebts /></div>;

  const sums = outlook.data;
  const sides = SIDES.filter((s) => sums[s].pendingMinor > 0);
  const anyPlan = sums.plans.length > 0;
  const open = real.filter((d) => debtStanding(d) === 'overdue' || debtStanding(d) === 'pending');
  // Con pocas y sin cuotas, cada una en grande con su botón: «lo que toca» sería la misma pieza al lado.
  const pieces = !anyPlan && loose.length > 0 && loose.length <= FEW;
  const row = (d: DebtStatus, place?: ListItemProps['place']) => <DebtRow key={d.id} d={d} selected={opened === d.id} {...(place === undefined ? {} : { place })} />;
  const partsOf = (s: DebtSide): SumPart[] => {
    const parts = [
      { id: 'plans', label: t('debts.part.plans'), minor: sums[s].plannedMinor, pieces: [] },
      { id: 'loose', label: t('debts.part.loose'), minor: sums[s].looseMinor, pieces: [] },
    ].filter((p) => p.minor > 0);
    // Si todo es de una clase, la parte sería la cifra otra vez.
    return parts.length < 2 ? [] : parts;
  };
  const total = (s: DebtSide) => <AmountText minor={sums[s].looseMinor} currency={currency} neutral />;
  const looseOf = (s: DebtSide) => {
    const items = loose.filter((d) => d.side === s);
    if (items.length === 0) return null;
    const title = t(anyPlan ? `debts.loose.${s}` : s === 'owed' ? 'contacts.side.owed.many' : 'contacts.side.owe.many');
    // Pocas, recogerlas sería esconderlas; y si no hay otra cosa, son la lista.
    if (!anyPlan || view === 'loose' || loose.length <= FEW || items.length === 1) return <Group key={s} title={title} total={total(s)} items={items} render={row} />;
    return <Fold key={s} title={title} count={items.length} total={total(s)}><LongList items={items} keyOf={(d) => d.id} label={title} estimate={76}>{row}</LongList></Fold>;
  };

  return (
    <div className="ppl">
      <PageHeader
        title={t('debts.title')}
        create={{ label: t('debts.new.title'), short: t('debts.new.short'), at: 'title', onSelect: () => go(side === 'owe' ? 'deudas/nueva?lado=owe' : 'deudas/nueva') }}
        actions={<>{table ? <DebtExport debts={own} plans={sums.plans} /> : null}<IconButton icon={table ? ListIcon : Table2} label={t(table ? 'contacts.table.off' : 'contacts.table')} onClick={() => set({ vista: table ? null : 'tabla' })} /></>}
      />
      {/* Con una sola, el total es su cifra otra vez. */}
      {sides.length === 0 || (open.length < 2 && side === null) ? null : (
        <SumBands>
          {sides.map((s) => (
              <SumBand
                key={s} label={sideWord(s, true)} way={s === 'owed' ? 'in' : 'out'} minor={sums[s].pendingMinor} currency={currency} parts={partsOf(s)}
                {...(sums[s].until === null ? {} : { note: t('debts.until', { month: formatPeriod(sums[s].until, 'month') }) })}
                pressed={side === s ? (view ?? 'all') : null} onPress={(part) => look(s, part === 'all' ? null : (part as DebtView))}
              />
          ))}
        </SumBands>
      )}
      {table ? (
        SIDES.map((s) => {
          const items = own.filter((d) => d.side === s);
          return items.length === 0 ? null : (
            <section key={s} className="ppl-home">
              <h2 className="t-title-lg">{sideWord(s, true)}</h2>
              <DebtTable side={s} debts={items} outlook={sums} selected={opened} />
            </section>
          );
        })
      ) : (
        <div ref={keys.ref} className="ppl-debts">
          {plans.length + loose.length > 0 ? null : side !== null ? (
            <EmptyState message={t(side === 'owe' ? 'contacts.none.owe' : 'contacts.none.owed')} action={<Button variant="ghost" onClick={() => set({ lado: null, ver: null })}>{t('debts.filter.off')}</Button>} />
          ) : (
            <EmptyState kind="clear" message={t('debts.clear')} />
          )}
          {plans.length === 0 ? null : <Road plans={plans} preview={more.preview} opened={opened}>{(bar) => <PayMore state={more} among={plans} bar={bar} />}</Road>}
          {pieces ? <Pieces label={t('debts.title')}>{loose.map((d) => <DebtPiece key={d.id} d={d} />)}</Pieces> : SIDES.map(looseOf)}
          {clear.length === 0 ? null : <Fold title={t('debts.zero')} count={clear.length}><LongList items={clear} keyOf={(d) => d.id} label={t('debts.zero')} estimate={76}>{row}</LongList></Fold>}
          {closed.length === 0 ? null : <Fold title={t('debts.group.closed')} count={closed.length}><LongList items={closed} keyOf={(d) => d.id} label={t('debts.group.closed')} estimate={76}>{row}</LongList></Fold>}
          {side !== null || view !== null ? null : !anyPlan ? <StartPlans /> : open.length <= FEW ? <StartDebts more /> : null}
        </div>
      )}
      {table || pieces || live.length === 0 ? null : <DebtRest plans={plans} loose={loose} />}
    </div>
  );
}
