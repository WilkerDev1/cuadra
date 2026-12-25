// El panel cuando no hay nada elegido: el día en que se juntan las cosas y lo que ya se pagó. Lo que toca ya abre la lista.
import { CalendarSearch } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { RestPanel } from '../../../app/registry/inspector';
import { useGo } from '../../../app/registry/navigation';
import type { ForecastView, SettledItem } from '../../../core';
import { useT } from '../../../i18n';
import { Button, List } from '../../../ui';
import { SettledRow } from './AgendaDays';
import { useItemMark } from './ItemMark';
import { useWords } from './words';

const PAID = 8;

export function AgendaRest({ view, done }: { view: ForecastView; done: readonly SettledItem[] }) {
  const t = useT();
  if (view.crowded === null && done.length === 0) return null;
  return (
    <RestPanel title={t(view.crowded === null ? 'upcoming.settled' : 'upcoming.watch')}>
      <div className="up-rest">
        <Crowded view={view} />
        {done.length === 0 ? null : (
          <section aria-label={t('upcoming.settled')}>
            {view.crowded === null ? null : <h3 aria-hidden="true">{t('upcoming.settled')}</h3>}
            <List label={t('upcoming.settled')}>{done.slice(0, PAID).map((d) => <SettledRow key={d.transactionId} item={d} />)}</List>
          </section>
        )}
      </div>
    </RestPanel>
  );
}

/** El fijo que más pesa el día en que se junta todo: el que se propone mover. */
function useTryOther(view: ForecastView) {
  const go = useGo();
  const ws = useWorkspaceId();
  const items = view.items.filter((i) => i.date === view.crowded?.date && i.netMinor < 0).sort((a, b) => a.netMinor - b.netMinor);
  const moves = items.find((i) => i.source === 'schedule');
  return { items, run: moves === undefined ? null : () => go(`/e/${ws}/por-venir/proyeccion?probar=${moves.scheduleId}`) };
}

/** El día en que se junta más de lo que sale, y la salida: probar a moverlo. */
function Crowded({ view }: { view: ForecastView }) {
  const t = useT();
  const words = useWords();
  const mark = useItemMark();
  const { items, run } = useTryOther(view);
  const { crowded } = view;
  if (crowded === null) return null;
  return (
    <section className="up-crowd">
      <span className="up-crowd__marks">{items.slice(0, 3).map((i) => <span key={i.key}>{mark(i)}</span>)}</span>
      <p>{t('upcoming.crowded', { date: words.short(crowded.date), amount: words.money(crowded.outMinor) })}</p>
      {run === null ? null : <Button size="sm" variant="filled" icon={CalendarSearch} onClick={run}>{t('upcoming.crowded.try')}</Button>}
    </section>
  );
}

/** Lo mismo donde no hay panel, bajo las cosas de ese día: el día y su cifra ya están escritos ahí. */
export function TryOther({ view }: { view: ForecastView }) {
  const t = useT();
  const { run } = useTryOther(view);
  return run === null ? null : <Button className="up-all" variant="secondary" icon={CalendarSearch} onClick={run}>{t('upcoming.crowded.try')}</Button>;
}
