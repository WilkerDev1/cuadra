// «¿Y si apartas más?»: un monto al mes que se mueve con el dedo, y en qué mes se llega. No guarda nada: con lo que salga se
// puede apartar hoy.
import { useCurrency } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { monthKey, type GoalView, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Slider, tintVars } from '../../../ui';
import { arrivesAt, monthsSooner, tryAmounts } from '../logic/arrival';
import { goalTint } from '../logic/goalLook';
import { useWords } from './words';

export interface TryPaceProps {
  g: GoalView;
  /** Lo que se prueba; `null`, lo de siempre. */
  paceMinor: Minor | null;
  onPace: (minor: Minor | null) => void;
  onPut: (minor: Minor) => void;
}

export function TryPace({ g, paceMinor, onPace, onPut }: TryPaceProps) {
  const t = useT();
  const words = useWords();
  const currency = useCurrency();
  const month = monthKey(useToday());
  const { amounts, from } = tryAmounts(g, month);
  if (amounts.length < 2) return null;
  const at = paceMinor === null ? from : Math.max(0, amounts.indexOf(paceMinor));
  const minor = amounts[at]!;
  // Sin tocar nada se llega cuando dice su vaso: la cuenta sale de su paso, no del monto redondo que se enseña.
  const arrives = arrivesAt(g, paceMinor === null ? (g.paceMinor ?? minor) : minor, month);
  const sooner = g.paceMinor === null ? 0 : monthsSooner(arrivesAt(g, g.paceMinor, month), arrives);
  const when = arrives === null ? t('upcoming.pace.never') : arrives === month ? t('upcoming.pace.now') : t('upcoming.pace.arrives', { month: words.month(arrives) });
  return (
    <div className="up-pace" style={tintVars(goalTint(g))}>
      <p className="up-pace__sum"><AmountText minor={minor} currency={currency} size="l" neutral animate /> <span>{t('upcoming.pace.month')}</span></p>
      <Slider label={t('upcoming.pace', { name: g.name })} max={amounts.length - 1} value={at} notch={from} onChange={(i) => onPace(i === from ? null : amounts[i]!)} says={`${words.money(minor)} ${t('upcoming.pace.month')}. ${when}`} />
      <p className="up-pace__when">
        <strong>{when}</strong>
        {sooner === 0 ? null : <span data-sooner={sooner > 0 || undefined}>{t(sooner > 0 ? 'upcoming.pace.sooner' : 'upcoming.pace.later', { n: Math.abs(sooner) })}</span>}
      </p>
      <Button variant="secondary" onClick={() => onPut(minor)}>{t('upcoming.pace.put', { amount: words.money(minor) })}</Button>
    </div>
  );
}
