// En qué: lo que entró y lo que salió de lo que se está viendo, por categoría. Tocar una deja solo la suya. Con el panel al
// lado va en él mientras no haya una ficha; sin panel, sale al tocar «Entró» o «Salió».
import { useContext, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Currency, Field, SummaryGroup, TxFilter } from '../../../core';
import { CategoryIcon } from '../../../app/data/categories';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { InspectorContext, RestPanel } from '../../../app/registry/inspector';
import { useT } from '../../../i18n';
import { AmountText, Button, KindBadge, Skeleton } from '../../../ui';
import { setFieldCondition } from '../logic/filterChips';

type Way = 'in' | 'out';
const SEEN: Record<Way, number> = { out: 7, in: 4 };

export function WhatFor({ filter, seen, category, currency, ready, onFilter }: { filter: TxFilter; /** Con el tramo elegido. */ seen: TxFilter; category: Field | undefined; currency: Currency; /** La lista ya está: esto espera su turno. */ ready: boolean; onFilter: (filter: TxFilter) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const beside = useContext(InspectorContext).mode === 'inspector';
  const side = filter.kinds?.length === 1 ? (filter.kinds[0] === 'income' ? 'in' : filter.kinds[0] === 'expense' ? 'out' : null) : null;
  const wanted = category !== undefined && (beside || side !== null);
  const groups = useCuadraQuery({ ...queryDefs.rhythmSplit(ws, seen, { by: 'field', fieldId: category?.id ?? '' }), enabled: wanted && ready, keepPrevious: true }).data;
  if (!wanted) return null;
  const ways: Way[] = side === null ? ['out', 'in'] : [side];
  const pick = (key: string | null, way: Way) => {
    const now = filter.fields?.find((c) => c.fieldId === category.id);
    if (key === null) {
      // Sin categoría: solo las de ese lado, o saldrían también las transferencias.
      onFilter(now?.op === 'empty' ? setFieldCondition(filter, category.id, null) : { ...setFieldCondition(filter, category.id, { fieldId: category.id, op: 'empty' }), kinds: [way === 'in' ? 'income' : 'expense'] });
      return;
    }
    const on = now?.op === 'any_of' && now.optionIds.length === 1 && now.optionIds[0] === key;
    onFilter(setFieldCondition(filter, category.id, on ? null : { fieldId: category.id, op: 'any_of', optionIds: [key] }));
  };
  const chosen = filter.fields?.find((c) => c.fieldId === category.id);
  const isOn = (key: string | null) => (key === null ? chosen?.op === 'empty' : chosen?.op === 'any_of' && chosen.optionIds.includes(key));
  const body =
    groups === undefined ? (
      <Skeleton rows={6} />
    ) : (
      <div className="lg-for">
        {ways.map((way) => (
          <Side key={way} way={way} groups={groups} currency={currency} bare={!beside} isOn={isOn} onPick={(key) => pick(key, way)} />
        ))}
      </div>
    );
  if (beside) return <RestPanel title={t('ledger.for')}>{body}</RestPanel>;
  // Ya se eligió una: repetirla sola no dice nada nuevo.
  return groups === undefined || groups.length < 2 ? null : <section aria-label={t('ledger.for')}>{body}</section>;
}

function Side({ way, groups, currency, bare, isOn, onPick }: { way: Way; groups: readonly SummaryGroup[]; currency: Currency; bare: boolean; isOn: (key: string | null) => boolean | undefined; onPick: (key: string | null) => void }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const of = (g: SummaryGroup) => (way === 'in' ? g.inMinor : g.outMinor);
  const list = groups.filter((g) => of(g) > 0).sort((a, b) => of(b) - of(a));
  if (list.length === 0) return null;
  const most = of(list[0]!);
  const seen = bare ? 4 : SEEN[way];
  const shown = all || list.length <= seen + 1 ? list : list.slice(0, seen);
  return (
    <section aria-label={t(`ledger.${way}`)}>
      {bare ? null : <h3>{t(`ledger.${way}`)}</h3>}
      <ul>
        {shown.map((g) => (
          <li key={g.key ?? 'none'}>
            <button type="button" className="lg-for__row ui-state" aria-pressed={isOn(g.key) === true} onClick={() => onPick(g.key)}>
              {g.key === null ? <KindBadge kind={way === 'in' ? 'income' : 'expense'} iconOnly size="mark" /> : <CategoryIcon id={g.key} />}
              <span className="lg-for__name">{g.key === null ? t('ledger.parts.uncategorized') : g.label}</span>
              <AmountText minor={of(g)} currency={currency} neutral symbol={false} />
              <span className="lg-for__bar" data-way={way} aria-hidden="true" style={{ '--part': of(g) / most } as CSSProperties} />
            </button>
          </li>
        ))}
      </ul>
      {shown.length === list.length ? null : (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
          {t('ledger.for.all', { n: list.length })}
        </Button>
      )}
    </section>
  );
}
