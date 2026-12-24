// El presupuesto sin topes, o con pocos: las categorías de este libro, con su icono y su color, y cada tope en su pieza.
import { useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { useCurrency, useFieldOptions, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import type { BudgetMonth, BudgetRow, Id, UnbudgetedRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, Hole, LeafRows, Piece, TintMark } from '../../../ui';
import { spentFilter } from '../logic/budget';
import { BudgetLine } from './budget';
import type { Asked } from './CapSheet';
import { tileLook } from './looks';
import { useWords } from './words';

/** Renglones de la hoja en blanco (más, si ya se gastó en más categorías) y piezas debajo. */
const LINES = 3;
const TILES = 6;
const MORE_TILES = 4;

/** Hasta `max` piezas; si hay más categorías, la última las enseña todas. */
function useTiles(b: BudgetMonth, onAsk: (asked: Asked) => void) {
  const t = useT();
  const options = useFieldOptions(b.field?.id).data;
  const [all, setAll] = useState(false);
  return (rows: readonly UnbudgetedRow[], max: number): StartItem[] => {
    const tile = (r: UnbudgetedRow): StartItem => {
      const name = r.label ?? '';
      return { id: r.optionId!, label: name, ...tileLook(options?.find((o) => o.id === r.optionId) ?? { label: name }), onOpen: () => onAsk({ optionId: r.optionId!, name, minor: 0, direction: 'out' }) };
    };
    const next = rows[max - 1];
    if (all || rows.length <= max || next === undefined) return rows.map(tile);
    // Lleva la clave de la categoría cuyo sitio ocupa: al abrirse, el foco se queda en ella.
    return [...rows.slice(0, max - 1).map(tile), { id: next.optionId!, label: t('upcoming.budget.all', { n: rows.length }), icon: LayoutGrid, tint: 8, onOpen: () => setAll(true) }];
  };
}

function useSpentHref(b: BudgetMonth) {
  const ws = useWorkspaceId();
  const { rules } = useSpaceProfile();
  return (optionId: Id | null) => movementsHref(ws, spentFilter(b, optionId, rules));
}

/** Lo gastado sin categoría, o en una que ya no se usa, se enseña pero no lleva tope. */
const canCap = (r: UnbudgetedRow): boolean => r.optionId !== null && r.active;

/** Sin ningún tope: la hoja con las primeras categorías y su hueco; las demás, en piezas. */
export function StartBudget({ b, loose, rest, onAsk }: { b: BudgetMonth; loose: readonly UnbudgetedRow[]; rest: readonly UnbudgetedRow[]; onAsk: (asked: Asked) => void }) {
  const t = useT();
  const go = useGo();
  const words = useWords();
  const currency = useCurrency();
  const tiles = useTiles(b, onAsk);
  const spentHref = useSpentHref(b);
  // En la hoja, todo lo que ya se gastó, de más a menos: suma la cifra de arriba. En las piezas, las que aún no.
  const byUsed = [...loose].sort((a, b) => b.usedMinor - a.usedMinor);
  const spent = byUsed.filter(canCap);
  const written = [...spent, ...rest].slice(0, Math.max(spent.length, LINES));
  const others = [...spent, ...rest].slice(written.length);
  return (
    <Start
      ask={t('upcoming.budget.start')}
      said={t('upcoming.budget.start.said')}
      items={tiles(others, TILES)}
      lead={
        <div className="up-caps">
          <LeafRows
            label={t('upcoming.budget.caps')}
            blank={2}
            rows={[...written, ...byUsed.filter((r) => !canCap(r))].map((r) => {
              const name = r.label ?? t('upcoming.budget.none');
              return {
                id: r.optionId ?? 'none',
                title: name,
                meta:
                  r.usedMinor === 0 ? undefined : (
                    <a href={hrefOf(spentHref(r.optionId))} onClick={(e) => { e.preventDefault(); go(spentHref(r.optionId)); }}>
                      {t('upcoming.budget.thisMonth', { amount: words.money(r.usedMinor) })}
                    </a>
                  ),
                amount: !canCap(r) ? null : <Hole symbol={currency.symbol ?? currency.code} label={t('upcoming.budget.capOf', { name })} onOpen={() => onAsk({ optionId: r.optionId!, name, minor: 0, direction: 'out' })} />,
              };
            })}
          />
        </div>
      }
    />
  );
}

/** Debajo de los pocos que hay: las categorías que aún no tienen. */
export function MoreBudget({ b, rest, onAsk }: { b: BudgetMonth; rest: readonly UnbudgetedRow[]; onAsk: (asked: Asked) => void }) {
  const t = useT();
  const tiles = useTiles(b, onAsk);
  return rest.length === 0 ? null : <Start more ask={t('upcoming.budget.start.more')} items={tiles(rest, MORE_TILES)} />;
}

/** Una categoría con sitio de sobra: lo gastado contra su tope y lo más grande del mes. */
export function BudgetPiece({ b, r, alone, onAsk }: { b: BudgetMonth; r: BudgetRow; alone: boolean; onAsk: (asked: Asked) => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const { rules } = useSpaceProfile();
  const option = useFieldOptions(b.field?.id).data?.find((o) => o.id === r.optionId);
  const filter = spentFilter(b, r.optionId, rules);
  const top = useCuadraQuery(queryDefs.transactions(ws, filter, { limit: LINES, sort: { by: 'amount', dir: 'desc' } })).data?.items;
  const to = movementsHref(ws, filter);
  const { icon, tint } = tileLook(option ?? { label: r.label ?? '' });
  const goal = r.direction === 'in';
  return (
    <Piece
      tint={tint}
      mark={<TintMark tint={tint} icon={icon} />}
      name={r.label}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      amount={<AmountText minor={r.usedMinor} currency={currency} size="m" neutral animate />}
      of={t('upcoming.budget.ofAmount', { amount: words.money(r.amountMinor) })}
      {...(!alone && top?.length === 0
        ? {}
        : {
            drawing: (
              <div className="ui-piece__page">
                <LeafRows
                  label={t('upcoming.budget.biggest', { name: r.label })}
                  rows={(top ?? []).map((m) => ({
                    id: m.id,
                    title: m.description.trim() === '' ? t(`ui.kind.${m.kind}`) : m.description,
                    meta: formatShortDate(m.date, today),
                    amount: <AmountText minor={m.amountMinor} kind={m.kind} currency={currency} />,
                    href: hrefOf(`/e/${ws}/movimientos/${m.id}`),
                    onOpen: () => go(`/e/${ws}/movimientos/${m.id}`),
                  }))}
                  blank={LINES - (top?.length ?? 0)}
                />
              </div>
            ),
          })}
      actions={
        <Button size="sm" variant="secondary" aria-label={t(goal ? 'upcoming.budget.goalOf' : 'upcoming.budget.capOf', { name: r.label })} onClick={() => onAsk({ optionId: r.optionId, name: r.label, minor: r.amountMinor, direction: r.direction })}>
          {t(goal ? 'upcoming.budget.changeGoal' : 'upcoming.budget.change')}
        </Button>
      }
    >
      <BudgetLine r={r} />
    </Piece>
  );
}
