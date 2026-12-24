// El presupuesto como carrera contra el mes: lo gastado llena la barra, y una marca dice por dónde se iría hoy yendo justo.
// Si lo lleno la pasa, se va deprisa, y si no va a alcanzar, eso de más cambia de color. Lo que se sale del tope se ve salido. Decora: lo que dice va escrito debajo.
import type { CSSProperties } from 'react';
import type { BudgetMonth, BudgetRow, BudgetSide } from '../../../core';
import { addDays, monthRange } from '../../../core';
import { useSpaceProfile } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { barOf, dayMarks } from '../logic/budget';

export function PaceBar({ r }: { r: Pick<BudgetRow, 'amountMinor' | 'usedMinor' | 'committedMinor' | 'evenMinor' | 'state'> }) {
  const { parts, cap, even } = barOf(r);
  return (
    <span className="up-bar" aria-hidden="true" data-over={cap < 1 || undefined} style={{ '--cap': cap } as CSSProperties}>
      <span className="up-bar__track">
        {parts.map((p) => <i key={`${p.kind}${p.over}`} data-kind={p.kind} data-over={p.over || undefined} data-ahead={p.ahead} style={{ '--from': p.from, '--to': p.to } as CSSProperties} />)}
      </span>
      {even === null ? null : <b style={{ '--at': even } as CSSProperties} />}
    </span>
  );
}

/** La del mes entero, con sus días debajo. */
export function MonthTrack({ b, side }: { b: BudgetMonth; side: BudgetSide }) {
  const t = useT();
  const { rules } = useSpaceProfile();
  const { from } = monthRange(b.month, rules);
  const day = b.daysLeft === 0 || side.evenMinor === null ? null : b.daysInMonth - b.daysLeft + 1;
  const marks = dayMarks(side, day, b.daysInMonth);
  return (
    <div className="up-track" aria-hidden="true">
      <PaceBar r={{ ...side, state: side.remainingMinor < 0 || (side.projectedMinor ?? 0) > side.amountMinor ? 'at_risk' : 'on_track' }} />
      {marks.length === 0 ? null : (
        <ol className="up-track__days">
          {marks.map((m) => <li key={m.day} data-today={m.today || undefined} style={{ '--at': m.at } as CSSProperties}>{m.today ? t('ui.date.today') : Number(addDays(from, m.day - 1).slice(8))}</li>)}
        </ol>
      )}
    </div>
  );
}
