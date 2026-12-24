// La cabecera de Movimientos: lo que entró, lo que salió y qué días. El dibujo es también el filtro: se toca un día o se
// arrastra un tramo, y las cifras van cambiando con el dedo. Es de lo que ya se movió; lo fechado después de hoy va hueco.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CashTotals, Currency, LedgerRhythm, Totals, TxFilter } from '../../../core';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatLongDay } from '../../../i18n/format';
import { AmountText, Chip, IconButton, InfoTip, MoneyNotes, RhythmBars, SumBand, SumBands, type RhythmColumn, type RhythmRange } from '../../../ui';
import { isDrawn, isWeekend, nextTo, rangeOf, stretchLabel, stretchOf, sumOf, ticksOf, type Stretch } from '../logic/rhythm';

export interface LedgerHeadProps {
  /** El filtro con el periodo entero: el tramo no se le quita al dibujo. */
  filter: TxFilter;
  stretch: Stretch | null;
  onStretch: (stretch: Stretch | null) => void;
  /** De lo que se ve, tramo incluido. */
  cash: CashTotals;
  totals: Totals;
  currency: Currency;
  onFilter?: (filter: TxFilter) => void;
  /** Lo que se hace con la lista. */
  tools: ReactNode;
}

const bothSides = ({ kinds: _, ...rest }: TxFilter): TxFilter => rest;

/** ¿El periodo es de un solo día? Entonces no hay nada que dibujar, y se sabe sin preguntar. */
const isOneDay = ({ period }: TxFilter): boolean => period !== undefined && ('preset' in period ? period.preset === 'today' : period.from !== undefined && period.from === period.to);

export function LedgerHead({ filter, stretch, onStretch, cash, totals, currency, onFilter, tools }: LedgerHeadProps) {
  const t = useT();
  const today = useToday();
  const single = isOneDay(filter);
  /** El lado al que se redujo la lista tocando su cifra. */
  const side = filter.kinds?.length !== 1 ? undefined : filter.kinds[0] === 'income' ? 'in' : filter.kinds[0] === 'expense' ? 'out' : undefined;
  // Con un lado solo, el otro no pasa a cero: sigue ahí, apagado, y se cambia de uno a otro sin esperar.
  const both = useMemo(() => (side === undefined ? filter : bothSides(filter)), [filter, side]);
  const rhythm = useCuadraQuery({ ...queryDefs.rhythm(useWorkspaceId(), both), enabled: !single || side !== undefined, keepPrevious: true }).data;
  const drawn = rhythm !== undefined && isDrawn(rhythm) ? rhythm : null;
  const picked = drawn === null ? null : rangeOf(drawn.steps, stretch);
  const [draft, setDraft] = useState<RhythmRange | null>(null);
  const range = draft ?? picked;
  // Lo del tramo sale de los pasos, que ya están: la cifra no espera a la lista.
  const steps = drawn?.steps ?? (side === undefined ? null : (rhythm?.steps ?? null));
  const sums = steps === null || steps.length === 0 || (range === null && side === undefined) ? cash : sumOf(steps, range ?? [0, steps.length - 1], today);
  const press = (way: 'in' | 'out') =>
    onFilter === undefined ? {} : { pressed: side === way ? 'all' : null, onPress: () => onFilter(side === way ? both : { ...both, kinds: [way === 'in' ? 'income' : 'expense'] }) };
  const pick = (next: RhythmRange | null) => onStretch(next === null || drawn === null ? null : stretchOf(drawn.steps, next));
  // Un tramo de un enlace viejo que ya no cae en el periodo: se suelta.
  const lost = stretch !== null && rhythm !== undefined && picked === null;
  useEffect(() => {
    if (lost) onStretch(null);
  }, [lost, onStretch]);
  const net = sums.inMinor - sums.outMinor;

  return (
    <section className="lg-sum" aria-label={t('ledger.totals.label')}>
      <div className="lg-sum__what">
        <SumBands even>
          <SumBand label={t('ledger.in')} way="in" minor={sums.inMinor} currency={currency} parts={[]} still={draft !== null} {...press('in')} />
          <SumBand label={t('ledger.out')} way="out" minor={sums.outMinor} currency={currency} parts={[]} still={draft !== null} {...press('out')} />
        </SumBands>
        {drawn !== null ? <Bars rhythm={drawn} only={side} picked={picked} onPick={pick} onDraft={setDraft} /> : rhythm === undefined && !single ? <div className="lg-sum__wait" /> : null}
      </div>
      <div className="lg-sum__line" data-picked={picked !== null || undefined}>
        {drawn === null || picked === null ? null : <Picked rhythm={drawn} picked={picked} onPick={pick} />}
        <p className="lg-sum__count">
          <span>
            {t('ledger.totals.count', { n: totals.count })}
            {totals.voidedCount > 0 ? ` · ${t('ledger.totals.voided', { n: totals.voidedCount })}` : ''}
          </span>
          {/* De un solo lado, el neto es la cifra de arriba. */}
          {side !== undefined ? null : (
            <span className="lg-sum__net">
              {t('ledger.totals.net')} <AmountText minor={net} currency={currency} neutral symbol={false} />
              <InfoTip>{t('ledger.totals.tip')}</InfoTip>
            </span>
          )}
          {cash.scheduled === null || picked !== null ? null : <MoneyNotes todayMinor={cash.netMinor} scheduledMinor={cash.scheduled.netMinor} currency={currency} />}
        </p>
        {tools}
      </div>
    </section>
  );
}

function Bars({ rhythm, only, picked, onPick, onDraft }: { rhythm: LedgerRhythm; only: 'in' | 'out' | undefined; picked: RhythmRange | null; onPick: (range: RhythmRange | null) => void; onDraft: (range: RhythmRange | null) => void }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const { unit, steps } = rhythm;
  const columns = useMemo(() => {
    const ticks = ticksOf(rhythm, today);
    return steps.map((s, i): RhythmColumn => {
      const [inMinor, outMinor] = [s.inMinor + (s.later?.inMinor ?? 0), s.outMinor + (s.later?.outMinor ?? 0)];
      return {
        id: s.from,
        label: [
          unit === 'day' ? formatLongDay(s.from) : stretchLabel(unit, s, today),
          ...(inMinor > 0 ? [t('ledger.rhythm.in', { amount: money(inMinor) })] : []),
          ...(outMinor > 0 ? [t('ledger.rhythm.out', { amount: money(outMinor) })] : []),
          ...(inMinor + outMinor > 0 ? [] : [t('ledger.rhythm.none')]),
        ].join(', '),
        inMinor: s.inMinor,
        outMinor: s.outMinor,
        later: s.later,
        tick: ticks[i] ?? null,
        now: s.from <= today && today <= s.to,
        weekend: unit === 'day' && isWeekend(s.from),
      };
    });
  }, [money, rhythm, steps, t, today, unit]);
  return <RhythmBars label={t(`ledger.rhythm.${unit}`)} only={only} columns={columns} selected={picked} onSelect={onPick} onDraft={onDraft} name={(r) => stretchLabel(unit, stretchOf(steps, r), today)} />;
}

/** El tramo elegido: qué días son, el de antes, el de después y quitarlo. En un renglón que ya estaba: el dibujo no se mueve. */
function Picked({ rhythm, picked, onPick }: { rhythm: LedgerRhythm; picked: RhythmRange; onPick: (range: RhythmRange | null) => void }) {
  const t = useT();
  const today = useToday();
  const { unit, steps } = rhythm;
  const [before, after] = [nextTo(picked, -1, steps.length), nextTo(picked, 1, steps.length)];
  const label = stretchLabel(unit, stretchOf(steps, picked), today);
  return (
    <div className="lg-picked" role="group" aria-label={t('ledger.rhythm.picked')}>
      <IconButton icon={ChevronLeft} label={t('ledger.rhythm.before')} disabled={before === null} onClick={() => onPick(before)} />
      <Chip variant="filter" onClick={() => onPick(null)} onRemove={() => onPick(null)}>{label.charAt(0).toLocaleUpperCase() + label.slice(1)}</Chip>
      <IconButton icon={ChevronRight} label={t('ledger.rhythm.after')} disabled={after === null} onClick={() => onPick(after)} />
    </div>
  );
}
