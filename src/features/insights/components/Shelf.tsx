// Las vistas guardadas, con lo que dicen hoy: el dibujo de cada una en pequeño y su cifra. Se piden después de la pantalla.
import type { CSSProperties } from 'react';
import { Pin, Plus } from 'lucide-react';
import { Link } from 'react-router';
import type { Field, SavedView } from '../../../core';
import { useCurrency } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { AmountText, Button, cx } from '../../../ui';
import { useAnswer } from '../data';
import { partsOf } from '../model/look';
import { measureOf } from '../model/series';
import { fromRecipe, normalizeState } from '../model/state';
import { PLAIN, usePartLook } from './parts';

export interface ShelfProps {
  views: readonly SavedView<'summary'>[];
  current: string | null;
  fields: readonly Field[];
  hrefOf: (id: string) => string;
  /** Guardar lo que se ve. */
  onSave: () => void;
}

export function Shelf({ views, current, fields, hrefOf, onSave }: ShelfProps) {
  const t = useT();
  const sorted = [...views].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.sortOrder - b.sortOrder);
  return (
    <section className="ins-shelf" aria-labelledby="ins-shelf">
      <div className="ins-shelf__head">
        <h2 id="ins-shelf" className="t-title-lg">{t('insights.views.title')}</h2>
        <Button variant="ghost" icon={Plus} onClick={onSave}>{t('insights.views.saveThis')}</Button>
      </div>
      <ul>
        {sorted.map((v) => (
          <li key={v.id}><Tile view={v} fields={fields} current={v.id === current} href={hrefOf(v.id)} /></li>
        ))}
      </ul>
    </section>
  );
}

/** Lo que cabe en una miniatura. */
const FEW = 5;

function Tile({ view, fields, current, href }: { view: SavedView<'summary'>; fields: readonly Field[]; current: boolean; href: string }) {
  const t = useT();
  const currency = useCurrency();
  const { state } = normalizeState(fromRecipe(view.recipe), fields.length === 0 ? undefined : fields);
  const { answer } = useAnswer({ ...state, drawing: 'auto' }, fields);
  const look = usePartLook(answer?.by ?? null, fields);
  // Lo que quedó también se parte por lo que salió: es lo que se reconoce.
  const side = state.measure === 'net' ? 'out' : state.measure;
  const parts = answer === null || answer.by === null ? [] : partsOf(answer.groups, null, side).slice(0, FEW);
  const most = Math.max(1, ...(answer?.columns ?? []).map((c) => Math.abs(measureOf(c.flows, side))));
  const value = answer === null ? null : measureOf(answer.flows, state.measure);
  return (
    <Link to={href} className={cx('ins-tile', current && 'is-current')} aria-current={current ? 'page' : undefined}>
      <span className="ins-tile__draw" aria-hidden="true">
        {(answer?.columns ?? []).map((c) => {
          const size = Math.abs(measureOf(c.flows, side));
          const own = parts.map((p) => ({ p, v: Math.max(0, measureOf(c.groups.find((g) => g.key === p.key) ?? { inMinor: 0, outMinor: 0, netMinor: 0, count: 0 }, side)) }));
          const rest = size - own.reduce((n, o) => n + o.v, 0);
          return (
            <i key={c.key} data-on={c.on || undefined} style={{ blockSize: `${(size / most) * 100}%` }}>
              {parts.length === 0 || rest <= 0 ? null : <b style={{ flexGrow: rest, '--tint': PLAIN } as CSSProperties} />}
              {parts.length === 0 ? <b style={{ flexGrow: 1 }} /> : own.reverse().map(({ p, v }) => (v === 0 ? null : <b key={p.key ?? '∅'} style={{ flexGrow: v, '--tint': look(p).tint } as CSSProperties} />))}
            </i>
          );
        })}
      </span>
      <span className="ins-tile__name">{view.pinned ? <Pin role="img" aria-label={t('insights.views.pinned')} /> : null}{view.name}</span>
      {value === null ? <span className="ins-tile__value" /> : state.measure === 'count' ? <span className="ins-tile__value num">{t('insights.count.value', { n: value })}</span> : <AmountText className="ins-tile__value" minor={value} currency={currency} symbol={false} neutral />}
    </Link>
  );
}
