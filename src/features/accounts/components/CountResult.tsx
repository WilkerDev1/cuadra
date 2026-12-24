// Lo contado frente al libro. Si no da lo mismo, primero dónde puede estar y de último anotar la diferencia.
import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { cashMatched, playMoment, useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { AccountWithBalance, CashClue, CashComparison, CashDay, CashMovement, Id } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, ButtonGroup, Field, FieldGroup, HeroAmount, Input, List, ListItem, MovementRow, Skeleton, Stamp, Total } from '../../../ui';
import { dayLines, type CountDraft } from '../logic/count';

export interface CountResultProps {
  comparison: CashComparison;
  /** Lo que sobra se va a anotar como la venta del día. */
  asSale: boolean;
  onAsSale: (sale: boolean) => void;
  draft: CountDraft;
  patch: (part: Partial<CountDraft>) => void;
  /** Las cuentas donde pudo entrar lo que no pasó por la caja, y la elegida. */
  others: readonly AccountWithBalance[];
  otherAccountId: Id | null;
  otherError: string | null;
}

export function CountResult({ comparison: c, asSale, onAsSale, draft, patch, others, otherAccountId, otherError }: CountResultProps) {
  const t = useT();
  const currency = useCurrency();
  if (c.differenceMinor === 0) return <Matched comparison={c} />;
  return (
    <>
      {c.day === null ? null : (
        <ButtonGroup
          fullWidth
          label={t('cash.isSale')}
          value={asSale ? 'yes' : 'no'}
          onChange={(v) => onAsSale(v === 'yes')}
          options={[
            { value: 'yes', label: t('cash.isSale.yes') },
            { value: 'no', label: t('cash.isSale.no') },
          ]}
        />
      )}
      {asSale && c.day !== null ? <Sale day={c.day} comparison={c} /> : <Search comparison={c} />}
      <FieldGroup>
        {asSale && c.day !== null && others.length > 0 ? (
          <>
            <Field id="count-other" label={t('cash.other')} aside={t('cash.optional')} error={otherError ?? undefined}>
              <Input value={draft.other} inputMode="decimal" autoComplete="off" prefix={currency.symbol ?? currency.code} onChange={(e) => patch({ other: e.currentTarget.value })} />
            </Field>
            {draft.other.trim() === '' ? null : (
              <Field label={t('cash.other.account')}>
                <AccountPicker accounts={others} value={otherAccountId} onChange={(id) => patch({ otherAccountId: id })} create={false} />
              </Field>
            )}
          </>
        ) : null}
        <Field label={t('cash.note')} aside={t('cash.optional')}>
          <Input value={draft.note} maxLength={500} autoComplete="off" onChange={(e) => patch({ note: e.currentTarget.value })} />
        </Field>
      </FieldGroup>
    </>
  );
}

function Matched({ comparison: c }: { comparison: CashComparison }) {
  const t = useT();
  const currency = useCurrency();
  // Se acaba de comparar delante de la persona: el sello se dibuja una vez.
  const said = useRef(false);
  useLayoutEffect(() => {
    if (said.current) return;
    said.current = true;
    playMoment(cashMatched(c.accountId));
  }, [c.accountId]);
  const play = useMoment('cash_matched', c.accountId) === 'play';
  return (
    <HeroAmount className="count-hero" label={t('cash.matched')} minor={c.countedMinor} currency={currency}>
      <Stamp play={play} size="4.5rem" />
    </HeroAmount>
  );
}

/** La cifra que manda cuando no dan lo mismo: lo vendido, lo que sobra o lo que falta. */
export function CountHero({ comparison: c, asSale }: Pick<CountResultProps, 'comparison' | 'asSale'>) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const meta = t('cash.facts', { counted: money(c.countedMinor), expected: money(c.expectedMinor) });
  if (asSale && c.day !== null)
    return <HeroAmount label={c.day.from === c.day.through ? t('cash.sold') : t('cash.soldSince', { date: formatShortDate(c.day.from, today) })} minor={c.day.totalSaleMinor} currency={currency} meta={meta} />;
  return <HeroAmount tone="plain" label={t(c.differenceMinor > 0 ? 'cash.over' : 'cash.short')} minor={Math.abs(c.differenceMinor)} currency={currency} meta={meta} />;
}

/** La cuenta entera de la venta: cada parte abre los movimientos que la suman. */
function Sale({ day, comparison }: { day: CashDay; comparison: CashComparison }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const row = (code: string, title: string, minor: number, ids: readonly string[] | null) => {
    const to = ids === null ? null : movementsHref(ws, { ids: [...ids], period: { preset: 'all' } });
    return (
      <div role="listitem" key={code}>
        <ListItem title={title} trailing={<AmountText minor={minor} currency={currency} neutral />} {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to), chevron: true })} />
      </div>
    );
  };
  return (
    <section className="acc-part" aria-labelledby="count-day">
        <h3 id="count-day" className="t-title-md">
          {t('cash.day.title')}
        </h3>
        <List label={t('cash.day.title')}>{dayLines(day, comparison.countedMinor).map((l) => row(l.code, t(`cash.day.${l.code}`), l.amountMinor, l.ids))}</List>
        <Total label={t('cash.day.total')} minor={day.totalSaleMinor} currency={currency} variant={day.soldMinor === 0 ? 'double' : 'single'} />
        {day.soldMinor === 0 ? null : <List label={t('cash.day.recorded', { n: day.soldCount })}>{row('sold', t('cash.day.recorded', { n: day.soldCount }), -day.soldMinor, day.ids.sold)}</List>}
    </section>
  );
}

/** Dónde puede estar la diferencia. Lo que se arregla aquí vuelve a comparar solo. */
function Search({ comparison: c }: { comparison: CashComparison }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const found = useCuadraQuery({ ...queryDefs.cashExplain(ws, c.accountId, c.differenceMinor), keepPrevious: true }).data;
  if (found === undefined) return <Skeleton rows={4} />;
  const { clues, carriedMinor, recent, recentCount } = found;
  const open = (m: CashMovement) => hrefFor({ type: 'movement', id: m.id }, ws);
  return (
    <>
      {carriedMinor === null ? null : <p className="acc-warn">{t(carriedMinor > 0 ? 'cash.carried.over' : 'cash.carried.short', { amount: money(Math.abs(carriedMinor)) })}</p>}
      {clues.length === 0 ? null : (
        <section className="acc-part" aria-labelledby="count-clues">
          <h3 id="count-clues" className="t-title-md">
            {t('cash.clues')}
          </h3>
          <List label={t('cash.clues')}>
            {clues.map((clue) => (
              <Clue key={`${clue.why}-${clue.movement.id}`} clue={clue} />
            ))}
          </List>
        </section>
      )}
      {recentCount === 0 ? null : (
        <details className="acc-fold" open={clues.length === 0 && recentCount <= 5}>
          <summary>
            <ChevronRight aria-hidden="true" />
            {t(found.since === null ? 'cash.recentFirst' : 'cash.recent', { n: recentCount })}
          </summary>
          <List label={t(found.since === null ? 'cash.recentFirst' : 'cash.recent', { n: recentCount })}>
            {recent.map((m) => (
              <div role="listitem" key={m.id}>
                <MovementRow title={m.description || t(`ui.kind.${m.kind}`)} kind={m.kind} minor={Math.abs(m.amountMinor)} currency={currency} onOpen={() => go(open(m))} />
              </div>
            ))}
          </List>
          {recentCount <= recent.length ? null : (
            <a className="acc-link" href={hrefOf(movementsHref(ws, { accountIds: [c.accountId], period: found.since === null ? { preset: 'last_30_days' } : { from: found.since } }))}>
              {t('cash.recentAll', { n: recentCount })}
            </a>
          )}
        </details>
      )}
    </>
  );
}

function Clue({ clue: { why, movement: m } }: { clue: CashClue }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const goesIn = m.amountMinor > 0;
  const remove = useCuadraMutation((c, _: undefined) => c.transactions.void(m.id, tGlobal('cash.clue.repeated')), { successToast: 'cash.toast.voided', undo: (c) => c.transactions.restore(m.id) });
  const flip = useCuadraMutation((c, _: undefined) => c.transactions.update(m.id, { kind: goesIn ? 'expense' : 'income' }), { successToast: 'cash.toast.flipped', undo: (c) => c.transactions.update(m.id, { kind: goesIn ? 'income' : 'expense' }) });
  const canFlip = why === 'opposite' && (m.kind === 'income' || m.kind === 'expense');
  const to = hrefFor({ type: 'movement', id: m.id }, ws);
  return (
    <div role="listitem" className="count-clue">
      <MovementRow
        title={m.description || t(`ui.kind.${m.kind}`)}
        meta={[formatShortDate(m.date, today)]}
        kind={m.kind}
        minor={Math.abs(m.amountMinor)}
        currency={currency}
        onOpen={() => go(to)}
      />
      <div className="count-clue__why">
        <p>{t(why === 'opposite' ? (goesIn ? 'cash.clue.oppositeIn' : 'cash.clue.oppositeOut') : `cash.clue.${why}`)}</p>
        {why === 'repeated' ? (
          <Button loading={remove.isPending} onClick={() => remove.mutate(undefined)}>
            {t('cash.clue.void')}
          </Button>
        ) : canFlip ? (
          <Button loading={flip.isPending} onClick={() => flip.mutate(undefined)}>
            {t(goesIn ? 'cash.clue.flipOut' : 'cash.clue.flipIn')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
