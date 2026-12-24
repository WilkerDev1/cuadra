import { Percent, Plus, TrendingDown, Users } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useAnalysisPeriod } from '../../../app/data/period';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import type { Adjustment, CatalogAccount } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { AmountText, Button, EmptyState, FEW, LeafRows, List, ListItem, Piece, Pieces, Skeleton, TintMark, type Tint } from '../../../ui';
import { booksDefs, useBook, type Range } from '../data';
import { templatesFor, type AdjustTemplateId } from '../model';
import { postable } from './AccountPicker';
import { Failed, Frame } from './Frame';

const TILE: Record<AdjustTemplateId, { icon: typeof Plus; tint: Tint; module?: 'taxes' }> = {
  depreciacion: { icon: TrendingDown, tint: 6 },
  nomina: { icon: Users, tint: 1 },
  itbis: { icon: Percent, tint: 3, module: 'taxes' },
};

/** Los asientos que se pueden empezar: los que este catálogo sabe llenar y, sin nada todavía, el que viene en blanco. */
function useTiles(accounts: readonly CatalogAccount[]): StartItem[] {
  const t = useT();
  const to = resolveTo('workspace', 'asientos/nuevo', useWorkspaceId());
  return templatesFor(accounts).map((id) => ({ id, label: t(`books.adjust.tpl.${id}`), ...TILE[id], to: `${to}?plantilla=${id}` }));
}

/** El asiento sin escribir: dos columnas y su doble raya. */
function BlankEntry() {
  const t = useT();
  return (
    <div className="lb-blank" aria-hidden="true">
      <span>{t('books.col.debit')}</span>
      <span>{t('books.col.credit')}</span>
      {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
      <b />
      <b />
    </div>
  );
}

/** Con pocos, cada asiento en su pieza, escrito como el papel en blanco: sus cuentas y de qué lado está cada una. */
function EntryPiece({ a }: { a: Adjustment }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const currency = useCurrency();
  const to = hrefFor({ type: 'journal', id: a.id }, ws);
  const { icon, tint } = thingMark('journal_entry');
  const shown = a.lines.slice(0, 4);
  return (
    <Piece
      tint={tint}
      mark={<TintMark tint={tint} icon={icon} />}
      name={a.memo}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      amount={<AmountText minor={a.totalMinor} currency={currency} size="m" neutral voided={a.voidedAt !== null} />}
      meta={[t('books.adjust.meta', { number: a.number, date: formatShortDate(a.date, today) }), ...(a.voidedAt === null ? [] : [t('books.adjust.voided')])]}
      drawing={
        <div className="ui-piece__page">
          <LeafRows
            label={t('books.adjust.lines')}
            rows={shown.map((l, i) => ({
              id: String(i),
              title: l.name,
              meta: t(l.debitMinor > 0 ? 'books.col.debit' : 'books.col.credit'),
              amount: <AmountText minor={l.debitMinor > 0 ? l.debitMinor : l.creditMinor} currency={currency} neutral voided={a.voidedAt !== null} />,
            }))}
          />
        </div>
      }
    />
  );
}

/** Los asientos hechos a mano en el periodo. Los anulados siguen a la vista. */
export function Adjustments({ range }: { range: Range }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { setPeriod } = useAnalysisPeriod();
  const query = useBook(booksDefs.adjustments(ws, range));
  // Sin ninguno en estas fechas no es lo mismo que sin ninguno nunca.
  const ever = useBook(booksDefs.adjustments(ws, { from: null, to: range.to, open: true })).data;
  const catalog = useBook(booksDefs.catalog(ws)).data;
  const tiles = useTiles(postable(catalog));
  const blank = resolveTo('workspace', 'asientos/nuevo', ws);
  const rows = query.data;
  const add = (
    <Button variant="filled" icon={Plus} onClick={() => go(blank)}>
      {t('books.adjust.new')}
    </Button>
  );
  return (
    <Frame book="adjustments" action={rows === undefined || rows.length === 0 ? null : add}>
      {query.isError ? (
        <Failed retry={() => void query.refetch()} />
      ) : rows === undefined || ever === undefined || catalog === undefined ? (
        <Skeleton rows={4} />
      ) : rows.length === 0 && ever.length > 0 ? (
        <EmptyState message={t('books.adjust.empty')} action={<Button onClick={() => setPeriod({ preset: 'all' })}>{t('books.empty.all')}</Button>} />
      ) : rows.length === 0 ? (
        <Start
          ask={t('books.adjust.start')}
          said={t('books.adjust.none')}
          lead={<BlankEntry />}
          items={[...tiles, { id: 'otro', label: t('books.adjust.tpl.otro'), icon: Plus, tint: 8, to: blank }]}
        />
      ) : rows.length <= FEW ? (
        <>
          <Pieces label={t('books.name.adjustments')}>
            {rows.map((a) => <EntryPiece key={a.id} a={a} />)}
          </Pieces>
          {tiles.length === 0 ? null : <Start more ask={t('books.adjust.more')} items={tiles} />}
        </>
      ) : (
        <List label={t('books.name.adjustments')}>
          {rows.map((a) => {
            const href = hrefFor({ type: 'journal', id: a.id }, ws);
            return (
              <ListItem
                key={a.id}
                title={a.memo}
                meta={t('books.adjust.meta', { number: a.number, date: formatDate(a.date) })}
                trailing={<AmountText minor={a.totalMinor} currency={currency} neutral voided={a.voidedAt !== null} />}
                voided={a.voidedAt !== null}
                href={hrefOf(href)}
                onOpen={() => go(href)}
              />
            );
          })}
        </List>
      )}
    </Frame>
  );
}
