// «¿De dónde lo sacas?»: a la que no le alcanza le pone otra que va sobrada, solo por este mes. Y, si no falta nada, en qué se
// fue lo más grande.
import { useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { CategoryIcon } from '../../../app/data/categories';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useCurrency, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { monthRange, type BudgetMonth, type BudgetRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName, formatShortDate } from '../../../i18n/format';
import { AmountText, Button, CategoryMark, Chip, List, TintMark, WideRow } from '../../../ui';
import { byNeed, lenders, roughly, shortOf, type Lender } from '../logic/budget';
import { useItemMark } from './ItemMark';
import { useWords } from './words';

/** Se pide en redondo: de cien en cien. */
const ROUND = 100;
const BIGGEST = 6;

/** Las que no alcanzan y tienen de dónde sacar, la peor primero. */
export function useShort(b: BudgetMonth | undefined): { row: BudgetRow; from: Lender[] }[] {
  const currency = useCurrency();
  if (b === undefined || b.daysLeft === 0) return [];
  const unit = ROUND * 10 ** currency.minorDigits;
  return byNeed(b.out.rows).filter((r) => shortOf(r) > 0).map((row) => ({ row, from: lenders(b.out.rows, row, unit) })).filter((s) => s.from.length > 0);
}

export function Cover({ b, short }: { b: BudgetMonth; short: ReturnType<typeof useShort> }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const [picked, setPicked] = useState<string | null>(null);
  const move = useCuadraMutation(
    async (c, i: { to: BudgetRow; from: BudgetRow; minor: number }) => {
      const items = (n: number) => [{ optionId: i.to.optionId, direction: 'out' as const, amountMinor: i.to.amountMinor + n }, { optionId: i.from.optionId, direction: 'out' as const, amountMinor: i.from.amountMinor - n }];
      return { ...(await c.budgets.setMany(ws, { fromMonth: b.month, once: true, items: items(i.minor) })), value: items(0) };
    },
    {
      successToast: (_, i) => ({ key: 'upcoming.toast.moved', params: { amount: words.money(i.minor), from: i.from.label, to: i.to.label } }),
      undo: (c, items) => c.budgets.setMany(ws, { fromMonth: b.month, once: true, items }),
    },
  );
  const now = short.find((s) => s.row.optionId === picked) ?? short[0];
  if (now === undefined) return null;
  const { row, from } = now;
  return (
    <div className="up-cover">
      {short.length === 1 ? null : (
        <div className="up-pick" role="group" aria-label={t('upcoming.budget.caps')}>
          {short.map((s) => <Chip key={s.row.optionId} selected={s === now} onClick={() => setPicked(s.row.optionId)}>{s.row.label}</Chip>)}
        </div>
      )}
      <p className="up-cover__ask">
        <CategoryIcon id={row.optionId} />
        <span>{t('upcoming.cover.short', { name: row.label, amount: words.money(row.state === 'at_risk' ? roughly(shortOf(row), currency.minorDigits) : shortOf(row)) })}</span>
      </p>
      <List label={t('upcoming.cover')}>
        {from.map((l) => (
          <WideRow
            key={l.row.optionId}
            lead={<CategoryIcon id={l.row.optionId} />}
            title={l.row.label}
            cells={[{ id: 'spare', value: t('upcoming.cover.spare', { amount: words.money(l.spareMinor) }) }]}
            action={
              <Button size="sm" variant="secondary" loading={move.isPending && move.variables.from.optionId === l.row.optionId} onClick={() => move.mutate({ to: row, from: l.row, minor: l.giveMinor })} aria-label={t('upcoming.cover.moveFrom', { amount: words.money(l.giveMinor), from: l.row.label, to: row.label })}>
                {l.giveMinor === l.spareMinor ? t('upcoming.cover.all') : <AmountText minor={l.giveMinor} currency={currency} size="table" neutral />}
              </Button>
            }
          />
        ))}
      </List>
      <p className="t-meta">{t('upcoming.cover.once', { month: formatMonthName(Number(b.month.slice(5))) })}</p>
    </div>
  );
}

/** Lo que aún sale del mes: con qué se llena lo rayado de la barra. Las partidas vienen del presupuesto y suman su cifra. */
export function Due({ b, under = false }: { b: BudgetMonth; under?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const mark = useItemMark();
  const [all, setAll] = useState(false);
  const { due } = b.out;
  const field = b.field;
  if (field === null || due.length === 0) return null;
  // Si sobra una sola, se dice ella y no «1 más».
  const shown = all || due.length <= BIGGEST + 1 ? due : due.slice(0, BIGGEST);
  const rest = due.slice(shown.length);
  return (
    <section>
      {under ? <h3>{t('upcoming.budget.due')}</h3> : null}
      <List label={t('upcoming.budget.due')}>
        {shown.map((i) => {
          const to = i.scheduleId !== null && i.transactionId === null ? hrefFor({ type: 'schedule', id: i.scheduleId }, ws) : `/e/${ws}/movimientos/${i.transactionId}`;
          const title = i.description.trim() === '' ? t(`ui.kind.${i.kind}`) : i.description;
          return (
            <WideRow
              key={i.key}
              lead={mark({ ...i, values: { [field.id]: { type: 'list', optionId: i.optionId } } })}
              title={title}
              cells={[{ id: 'date', value: formatShortDate(i.date, today) }]}
              // Lo que entra resta de la lista, y se ve con su signo.
              amount={<FixedAmount minor={i.amountMinor} kind={i.kind} estimate={i.amountIsEstimate} plain={i.kind === 'expense'} />}
              href={hrefOf(to)}
              onOpen={() => go(to)}
            />
          );
        })}
        {rest.length === 0 ? null : (
          <WideRow
            key="rest"
            lead={<TintMark soft tint={8} icon={Ellipsis} />}
            title={t('upcoming.mosaic.rest', { n: rest.length })}
            amount={<AmountText minor={rest.reduce((n, i) => n + (i.kind === 'income' ? -i.amountMinor : i.amountMinor), 0)} currency={currency} size="row" neutral />}
            onOpen={() => setAll(true)}
          />
        )}
      </List>
    </section>
  );
}

/** Las compras que más pesaron en el mes. */
export function Biggest({ b, under = false }: { b: BudgetMonth; /** Va debajo de otra cosa: lleva su título. */ under?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const { rules } = useSpaceProfile();
  const { from, to } = monthRange(b.month, rules);
  const list = useCuadraQuery(queryDefs.transactions(ws, { period: { from, to: to > today && from <= today ? today : to }, kinds: ['expense'] }, { limit: BIGGEST, sort: { by: 'amount', dir: 'desc' } })).data?.items ?? [];
  if (list.length === 0) return null;
  return (
    <section>
      {under ? <h3>{t('upcoming.budget.big')}</h3> : null}
      <List label={t('upcoming.budget.big')}>
        {list.map((m) => {
          const path = `/e/${ws}/movimientos/${m.id}`;
          const value = b.field === null ? undefined : m.values[b.field.id];
          return (
            <WideRow
              key={m.id}
              lead={value?.type === 'list' ? <CategoryIcon id={value.optionId} /> : <CategoryMark category={{ label: m.description }} />}
              title={m.description.trim() === '' ? t(`ui.kind.${m.kind}`) : m.description}
              cells={[{ id: 'date', value: formatShortDate(m.date, today) }]}
              minor={m.amountMinor}
              currency={currency}
              href={hrefOf(path)}
              onOpen={() => go(path)}
            />
          );
        })}
      </List>
    </section>
  );
}
