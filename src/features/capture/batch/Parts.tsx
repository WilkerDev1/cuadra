// De qué es lo que va: lo que entró, lo que se gastó y, aparte, lo que solo cambió de cuenta. Tocar una parte marca sus filas.
import { useT } from '../../../i18n';
import { AmountText, ButtonGroup, CategoryMark, KindBadge } from '../../../ui';
import type { PaperMode } from '../../../core';
import type { Part } from '../logic/count';
import type { ManySheet } from './useManySheet';

export function Parts({ sheet, onMark, summed = true }: { sheet: ManySheet; onMark: (rowIds: readonly string[]) => void; /** Con el total de cada lado encima. */ summed?: boolean }) {
  const t = useT('capture');
  const { parts, count, currency, category, accounts, mode } = sheet;
  const sides = (['in', 'out', 'moved'] as const).map((side) => ({ side, parts: parts.filter((p) => p.side === side) })).filter((s) => s.parts.length > 0);
  const total = { in: count.inMinor, out: -count.outMinor, moved: count.movedMinor };
  const away = (side: 'in' | 'out' | 'moved') => mode !== 'net' && mode !== side;
  const nameOf = (p: Part) =>
    p.side === 'moved' ? t(p.minor > 0 ? 'many.movedFrom' : 'many.movedTo', { name: accounts.find((a) => a.id === p.toId)?.name ?? '' }) : (category?.options.find((o) => o.id === p.optionId)?.label ?? t('many.noCategory'));
  // Sin nada que repartir (todo por confirmar) no se pinta una tarjeta vacía.
  if (parts.length === 0) return null;
  return (
    <div className="bt-parts">
      {sides.map(({ side, parts: list }) => (
        <section key={side} data-away={away(side) || undefined}>
          {summed ? (
            <h3>
              <span>{t(`many.side.${side}`)}</span>
              <AmountText minor={total[side]} currency={currency} neutral reveal symbol={false} />
            </h3>
          ) : null}
          <ul>
            {list.map((p) => {
              const option = category?.options.find((o) => o.id === p.optionId);
              return (
                <li key={p.key}>
                  <button type="button" className="ui-state" aria-label={t('many.markPart', { name: nameOf(p), n: p.rowIds.length })} onClick={() => onMark(p.rowIds)}>
                    {option !== undefined ? <CategoryMark category={option} size="sm" /> : <KindBadge kind={side === 'moved' ? 'transfer' : side === 'in' ? 'income' : 'expense'} iconOnly />}
                    <span>{nameOf(p)}</span>
                    <AmountText minor={Math.abs(p.minor)} kind={side === 'in' ? 'income' : side === 'out' ? 'expense' : 'transfer'} currency={currency} reveal symbol={false} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {/* Con el lote guardado a medias, qué se compara ya está dicho. */}
      {sheet.completing || (sheet.paper.minor === null && mode === 'net') ? null : (
        <div className="bt-parts__mode">
          <span>{t('many.compare')}</span>
          <ButtonGroup<PaperMode>
            label={t('many.compare')}
            value={mode}
            fullWidth
            onChange={(next) => sheet.set('mode', next)}
            options={[{ value: 'net', label: t('many.mode.all') }, { value: 'in', label: t('many.mode.in') }, { value: 'out', label: t('many.mode.out') }]}
          />
        </div>
      )}
    </div>
  );
}
