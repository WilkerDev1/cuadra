// Un apartado que se llena de verdad: el nivel es lo que hay, cada franja un mes en que se metió algo, y en la pared, como en
// un vaso de medir, hasta dónde llegará cada mes a este paso. Al probar otro monto, las marcas se mueven.
import type { CSSProperties } from 'react';
import { CircleCheck, Flag } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { monthKey, type GoalView, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, tap, tintVars } from '../../../ui';
import { arrivesAt, layers, wallMarks } from '../logic/arrival';
import { progressOf } from '../logic/goal';
import { goalTint } from '../logic/goalLook';
import { useGoalSays } from './goals';
import { GoalMark } from './looks';
import { useWords } from './words';

/** Sin meta no hay borde al que llegar: se ve que hay algo, no cuánto falta. */
const OPEN_LEVEL = 0.4;
/** Hasta tantas franjas se notan enteras; con más se reparten, para que el fondo no tape lo escrito. */
const FULL_LAYERS = 4;

export interface VesselProps {
  g: GoalView;
  /** Lo que se prueba a apartar al mes; sin nada que probar, su paso. */
  paceMinor?: Minor | null;
}

const vesselVars = (g: GoalView) => ({ ...tintVars(goalTint(g)), '--at': progressOf(g) ?? (g.savedMinor > 0 ? OPEN_LEVEL : 0) }) as CSSProperties;

/** El agua y las marcas. Decora: lo que dicen va escrito al lado. */
function Inside({ g, paceMinor = g.paceMinor, bare = false }: VesselProps & { bare?: boolean }) {
  const t = useT();
  const words = useWords();
  const month = monthKey(useToday());
  const at = progressOf(g) ?? OPEN_LEVEL;
  const tops = layers(g);
  const marks = wallMarks(g, paceMinor ?? 0, month, { most: 3, dueAside: bare });
  return (
    <>
      <span className="up-jar__fill" aria-hidden="true">
        {tops.map((y, i) => <i key={i} style={{ '--k': Math.min(1, FULL_LAYERS / tops.length), '--y': (g.targetMinor === null ? y * OPEN_LEVEL : y) / Math.max(at, 0.001) } as CSSProperties} />)}
      </span>
      <ol className="up-jar__wall" aria-hidden="true">
        {marks.map((m, i) => (
          <li key={marks.length - i} data-top={m.at === 1 || undefined} data-due={m.due} style={{ '--y': m.at } as CSSProperties}>
            {m.at === 1 ? <span>{t('upcoming.jar.arrives')}</span> : null}
            {m.due ? <Flag /> : null}
            <span>{m.at === 1 ? words.month(m.month, true) : m.yearly ? m.month.slice(0, 4) : words.monthName(m.month)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Solo el vaso, para la ficha: el monto y el nombre ya van en ella. */
export function Vessel(props: VesselProps) {
  return <div className="up-jar up-jar--bare" data-state={props.g.state} data-dry={props.g.savedMinor <= 0 || undefined} style={vesselVars(props.g)}><Inside {...props} bare /></div>;
}

/** En la lista: todo él abre su ficha; «Apartar», su monto. */
export function Jar({ g, paceMinor = g.paceMinor, trying = false, selected = false }: VesselProps & { /** El que se está probando en el panel. */ trying?: boolean; selected?: boolean }) {
  const t = useT();
  const go = useGo();
  const words = useWords();
  const currency = useCurrency();
  const month = monthKey(useToday());
  const says = useGoalSays()(g, paceMinor);
  const to = hrefFor({ type: 'goal', id: g.id }, useWorkspaceId());
  // La fecha de llegada va en el borde del vaso; escrita, solo para quien no lo ve.
  const drawn = g.targetMinor !== null && arrivesAt(g, paceMinor ?? 0, month) !== null;
  return (
    <li className="up-jar" data-state={g.state} data-dry={g.savedMinor <= 0 || undefined} data-trying={trying || undefined} aria-current={selected || undefined} style={vesselVars(g)}>
      <Inside g={g} paceMinor={paceMinor} />
      <GoalMark goal={g} size="3rem" />
      <div className="up-jar__say">
        <a className="up-jar__name" href={hrefOf(to)} onClick={tap(() => go(to))}>{g.name}</a>
        <AmountText minor={g.savedMinor} currency={currency} size="m" neutral animate />
        {g.targetMinor === null ? null : <span>{t('upcoming.goal.of', { amount: words.money(g.targetMinor) })}</span>}
      </div>
      <div className="up-jar__foot">
        {says.map((s) => (
          <span key={s.id} className={drawn && s.id === 'when' ? 'visually-hidden' : s.warn ? 'up-jar__warn' : 'up-jar__note'}>
            {s.id === 'done' ? <CircleCheck aria-hidden="true" /> : null}
            {s.text}
          </span>
        ))}
        {g.state === 'completed' ? null : <Button size="sm" variant="secondary" onClick={() => go(`${to}?mover=apartar`)} aria-label={t('upcoming.goal.putIn', { name: g.name })}>{t('upcoming.goal.put')}</Button>}
      </div>
    </li>
  );
}
