// Emparejar a mano: una línea del banco y los movimientos que la suman, con lo que falta para dar igual siempre a la
// vista. En ancho va al lado de la mesa; en el teléfono es un paso, y al terminar se vuelve.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { pairGap, type Id, type StatementLineView, type StatementMovement, type StatementView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Button, Input, KindBadge, List, ListItem, MovementRow, SheetSave, Skeleton } from '../../../ui';
import { useHistory } from '../components/useHistory';
import { useRowName } from '../components/useRowName';
import { openLines } from '../logic/desk';
import { linesBeside } from '../logic/pair';
import '../reconcile.css';

/** Los que se enseñan de entrada, del más parecido al menos: del libro y, si hacen falta, otras líneas del banco. */
const SHOWN = 40;
const BESIDE = 12;
/** Cuántos más con cada toque. */
const MORE = 100;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { statementId = '', lineId = '' } = useParams();
  const { data: v } = useCuadraQuery(queryDefs.statement(ws, statementId));
  if (v === undefined) return <Skeleton rows={6} />;
  const line = v.lines.find((l) => l.id === lineId);
  if (line === undefined || v.statement.status !== 'open' || (line.state !== 'pending' && line.state !== 'differs')) return <Banner tone="info">{t('reconciliation.pair.solved')}</Banner>;
  return <Pair key={line.id} view={v} line={line} />;
}

function Pair({ view: v, line }: { view: StatementView; line: StatementLineView }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const cuadra = useCuadra();
  const history = useHistory(v.statement.id, () => undefined);
  const today = useToday();
  const rowName = useRowName(today);
  const currency = useCurrency();
  const [query, setQuery] = useState('');
  const [bookShown, setBookShown] = useState(SHOWN);
  const [busy, setBusy] = useState(false);
  /** Con lo que ya va esta línea: se ofrece aunque no esté libre. */
  const own = line.state === 'differs' ? line.movements.filter((m) => !m.voided) : [];
  const [chosen, setChosen] = useState<ReadonlyMap<Id, StatementMovement>>(() => new Map(own.map((m) => [m.id, m])));
  /** Otras líneas del banco que van con el mismo movimiento. Al corregir una pareja, las que ya iban. */
  const [beside, setBeside] = useState<ReadonlySet<Id>>(() => new Set(line.state === 'differs' ? line.groupLineIds : []));
  const [besideShown, setBesideShown] = useState(BESIDE);

  const text = query.trim();
  const { data: found } = useCuadraQuery({ ...queryDefs.statementCandidates(ws, v.statement.id, line.id, { text, limit: bookShown }), keepPrevious: true });
  const free = found?.list ?? [];
  const listed = new Map([...own, ...free].map((m) => [m.id, m]));
  const picked = [...chosen.values()].map((m) => listed.get(m.id) ?? m);
  // Lo elegido no desaparece al buscar otra cosa.
  const shown = [...own, ...free, ...picked.filter((m) => !listed.has(m.id))];
  const nothing = text === '' && found?.total === 0 && shown.length === 0;
  const others = linesBeside(line, openLines(v));
  const lines = [line, ...others.filter((l) => beside.has(l.id))];
  const gap = pairGap(lines, picked);
  // Un depósito que el banco partió en dos: con un solo movimiento elegido que se pasa, las otras líneas pueden completarlo.
  const offerLines = beside.size > 0 || line.groupLineIds.length > 0 || (picked.length === 1 && gap.differenceMinor !== 0 && Math.abs(picked[0]!.amountMinor) > Math.abs(line.amountMinor));
  const flip = (m: StatementMovement) =>
    setChosen((before) => {
      const next = new Map(before);
      if (!next.delete(m.id)) next.set(m.id, m);
      return next;
    });
  const flipLine = (id: Id) =>
    setBeside((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const { setDirty } = sheet;
  useEffect(() => setDirty(false), [setDirty]);

  const save = async () => {
    setBusy(true);
    const lineIds = lines.map((l) => l.id);
    try {
      // Suelta la pareja anterior en la misma operación: si la nueva no se puede guardar, sigue la que había.
      await cuadra.reconciliation.match(v.statement.id, [{ lineIds, transactionIds: picked.map((m) => m.id) }]);
      history.remember(() => cuadra.reconciliation.unmatch(v.statement.id, lineIds), { key: 'reconciliation.toast.matched' });
      sheet.close();
    } catch (error) {
      history.warn(error);
    } finally {
      setBusy(false);
    }
  };

  const state = gap.problem ?? (gap.differenceMinor === 0 ? 'even' : null);
  return (
    <form
      className="rec-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (state === 'even') void save();
      }}
    >
      <div className="rec-pair__line">
        <span className="rec-pair__name">
          {line.description} <span className="t-meta">{formatShortDate(line.date, today)}</span>
        </span>
        <AmountText minor={line.amountMinor} currency={currency} size="l" kind={line.amountMinor < 0 ? 'expense' : 'income'} />
      </div>
      {found === undefined ? (
        <Skeleton rows={6} />
      ) : nothing ? (
        <p className="t-meta">{t('reconciliation.pair.empty')}</p>
      ) : (
        <>
          <Input
            type="search"
            value={query}
            placeholder={t('reconciliation.pair.search')}
            aria-label={t('reconciliation.pair.search')}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setBookShown(SHOWN);
            }}
          />
          {shown.length === 0 ? <p className="t-meta">{t('reconciliation.pair.none')}</p> : null}
          <List label={t('reconciliation.pair.book')}>
            {shown.map((m) => (
              <div role="listitem" key={m.id}>
                <MovementRow
                  rowId={m.id}
                  title={m.description}
                  name={rowName(m.description, m.date, m.amountMinor)}
                  meta={[formatShortDate(m.date, today)]}
                  kind={m.kind === 'transfer' || m.kind === 'opening' ? m.kind : m.amountMinor < 0 ? 'expense' : 'income'}
                  minor={Math.abs(m.amountMinor)}
                  currency={currency}
                  wrap
                  mark={{ checked: chosen.has(m.id), picking: true, onToggle: () => flip(m) }}
                  onOpen={() => flip(m)}
                />
              </div>
            ))}
          </List>
          <ShowMore left={found.total - free.length} onMore={() => setBookShown((n) => n + MORE)} />
        </>
      )}
      {!offerLines || others.length === 0 ? null : (
        <section className="rec-part" aria-labelledby="rec-beside">
          <h2 id="rec-beside" className="t-title-md">
            {t('reconciliation.pair.others')}
          </h2>
          <List label={t('reconciliation.pair.others')}>
            {others.slice(0, besideShown).map((l) => (
              <div role="listitem" key={l.id}>
                <ListItem
                  rowId={l.id}
                  title={l.description}
                  name={rowName(l.description, l.date, l.amountMinor)}
                  lead={<KindBadge kind={l.amountMinor < 0 ? 'expense' : 'income'} iconOnly size="mark" />}
                  meta={formatShortDate(l.date, today)}
                  trailing={<AmountText minor={l.amountMinor} currency={currency} kind={l.amountMinor < 0 ? 'expense' : 'income'} />}
                  mark={{ checked: beside.has(l.id), picking: true, onToggle: () => flipLine(l.id) }}
                  onOpen={() => flipLine(l.id)}
                />
              </div>
            ))}
          </List>
          <ShowMore left={others.length - besideShown} onMore={() => setBesideShown((n) => n + MORE)} />
        </section>
      )}
      {found === undefined || nothing ? null : (
        <SheetSave>
          <div className="rec-pair__foot">
            <p className="rec-pair__gap" role="status" data-even={state === 'even' || undefined} data-idle={picked.length === 0 || undefined}>
              {state === 'even' ? (
                t('reconciliation.pair.even')
              ) : state === 'many_to_many' ? (
                t('reconciliation.pair.many')
              ) : picked.length === 0 ? (
                t('reconciliation.pair.pick')
              ) : (
                <>
                  {t(Math.sign(gap.differenceMinor) === Math.sign(line.amountMinor) ? 'reconciliation.pair.left' : 'reconciliation.pair.over')} <AmountText minor={Math.abs(gap.differenceMinor)} currency={currency} size="m" neutral animate />
                </>
              )}
            </p>
            {state === 'even' ? (
              <Button type="submit" variant="primary" size="lg" loading={busy}>
                {t('reconciliation.pair.go')}
              </Button>
            ) : null}
          </div>
        </SheetSave>
      )}
    </form>
  );
}

function ShowMore({ left, onMore }: { left: number; onMore: () => void }) {
  const t = useT();
  if (left <= 0) return null;
  return (
    <Button variant="ghost" onClick={onMore}>
      {t('reconciliation.pair.more', { count: Math.min(left, MORE) })}
    </Button>
  );
}
