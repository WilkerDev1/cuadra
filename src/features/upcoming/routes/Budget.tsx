// Por venir → Presupuesto: lo que queda del mes, y cada categoría contra su tope. El tope se cambia en la fila.
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCurrency, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { monthKey, shiftMonth, type BudgetMonth, type BudgetProposal, type BudgetRow, type Id, type UnbudgetedRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName } from '../../../i18n/format';
import { AmountText, Banner, Button, EmptyState, Field, HeroAmount, IconButton, Input, List, ListItem, PageHeader, Skeleton, Table, type TableColumn } from '../../../ui';
import { BudgetLine, Cap } from '../components/budget';
import { useAmountField, useWords } from '../components/words';
import { byNeed, spentFilter } from '../logic/budget';
import '../upcoming.css';

/** Con más que estas de entrada, nadie las revisa: las demás salen debajo, sin tope. */
const PROPOSED = 6;
const MONTHS_AHEAD = 12;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const { rules } = useSpaceProfile();
  const current = monthKey(useToday(), rules);
  const [params, setParams] = useSearchParams();
  const asked = params.get('mes');
  const month = asked !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : current;
  const q = useCuadraQuery({ ...queryDefs.budget(ws, month), keepPrevious: true });
  const name = formatMonthName(Number(month.slice(5)));
  const step = (n: number) => {
    const next = shiftMonth(month, n);
    setParams(next === current ? {} : { mes: next }, { replace: true });
  };

  const header = (
    <PageHeader
      title={t('upcoming.budget')}
      actions={
        <span className="up-month">
          <IconButton icon={ChevronLeft} label={t('upcoming.month.prev')} onClick={() => step(-1)} />
          <span aria-live="polite">{month.slice(0, 4) === current.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`}</span>
          <IconButton icon={ChevronRight} label={t('upcoming.month.next')} disabled={month >= shiftMonth(current, MONTHS_AHEAD)} onClick={() => step(1)} />
        </span>
      }
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up">{header}<Skeleton rows={7} /></div>;
  const b = q.data;
  if (b.field === null) return <div className="up">{header}<EmptyState variant="no-results" message={t('upcoming.budget.noField')} /></div>;
  const { out } = b;
  // Lo que solo está por salir aún no se ha gastado.
  const loose = out.unbudgeted.filter((r) => r.usedMinor !== 0);
  const none = out.rows.length + b.in.rows.length === 0;
  return (
    <div className="up">
      {header}
      {out.rows.length === 0 ? null : (
        <HeroAmount
          label={t(month < current ? 'upcoming.budget.was' : 'upcoming.budget.remaining')}
          minor={out.remainingMinor}
          currency={currency}
          meta={t(out.committedMinor > 0 ? 'upcoming.budget.usedAnd' : 'upcoming.budget.used', { used: words.money(out.usedMinor), total: words.money(out.amountMinor), committed: words.money(out.committedMinor) })}
        />
      )}
      {none ? <Start month={month} other={loose.length === 0 ? null : <Loose b={b} rows={loose} />} /> : null}
      <Rows b={b} rows={byNeed(out.rows)} label={t('upcoming.budget.caps')} />
      <Rows b={b} rows={byNeed(b.in.rows)} label={t('upcoming.budget.goals')} />
      {none ? null : <Loose b={b} rows={loose} />}
    </div>
  );
}

function useOpen(b: BudgetMonth) {
  const go = useGo();
  const ws = useWorkspaceId();
  const { rules } = useSpaceProfile();
  return (optionId: Id | null) => {
    const to = movementsHref(ws, spentFilter(b, optionId, rules));
    return { href: hrefOf(to), onOpen: () => go(to) };
  };
}

function Rows({ b, rows, label }: { b: BudgetMonth; rows: readonly BudgetRow[]; label: string }) {
  const t = useT();
  const currency = useCurrency();
  const open = useOpen(b);
  const width = useBreakpoint();
  const wide = atLeast(width, 'expanded');
  if (rows.length === 0) return null;
  const cap = (r: BudgetRow) => <span className="up-cap"><Cap month={b.month} optionId={r.optionId} name={r.label} minor={r.amountMinor} direction={r.direction} size="table" /></span>;
  if (!wide)
    return (
      <section className="up-part" aria-label={label}>
        <List label={label}>
          {rows.map((r) => (
            <ListItem
              key={r.optionId}
              className="up-under up-row"
              title={r.label}
              trailing={<AmountText minor={r.usedMinor} currency={currency} neutral />}
              muted={!r.active}
              {...open(r.optionId)}
              control={
                <BudgetLine r={r}>
                  <span className="up-cap">
                    <span>{t(r.direction === 'in' ? 'upcoming.budget.ofGoal' : 'upcoming.budget.of')}</span>
                    <Cap month={b.month} optionId={r.optionId} name={r.label} minor={r.amountMinor} direction={r.direction} size="table" align={width === 'compact' ? 'start' : 'end'} />
                  </span>
                </BudgetLine>
              }
            />
          ))}
        </List>
      </section>
    );
  const columns: TableColumn<BudgetRow>[] = [
    { key: 'name', header: b.field?.label ?? '', width: '16rem', render: (r) => <a href={open(r.optionId).href}>{r.label}</a> },
    { key: 'gauge', header: t('upcoming.budget.how'), grow: true, render: (r) => <BudgetLine r={r} /> },
    { key: 'used', header: t(rows[0]!.direction === 'in' ? 'upcoming.budget.col.in' : 'upcoming.budget.col.used'), align: 'end', numeric: true, width: '9rem', render: (r) => <AmountText minor={r.usedMinor} currency={currency} size="table" neutral /> },
    { key: 'committed', header: t('upcoming.budget.col.committed'), align: 'end', numeric: true, width: '9rem', render: (r) => (r.committedMinor === 0 ? '' : <AmountText minor={r.committedMinor} currency={currency} size="table" neutral />) },
    { key: 'cap', header: t(rows[0]!.direction === 'in' ? 'upcoming.budget.col.goal' : 'upcoming.budget.col.cap'), align: 'end', numeric: true, width: '10rem', render: cap },
  ];
  return (
    <section className="up-part" aria-label={label} data-editables="">
      <Table variant="summary" caption={label} columns={columns} rows={rows} rowKey={(r) => r.optionId} />
    </section>
  );
}

/** Lo que se gastó fuera del presupuesto, con su tope a un toque. */
function Loose({ b, rows }: { b: BudgetMonth; rows: readonly UnbudgetedRow[] }) {
  const t = useT();
  const currency = useCurrency();
  const open = useOpen(b);
  if (rows.length === 0) return null;
  return (
    <section className="up-part" aria-labelledby="up-loose">
      <div className="up-part__head">
        <h2 id="up-loose" className="t-title-lg">{t('upcoming.budget.loose')}</h2>
        <AmountText minor={b.out.unbudgetedMinor} currency={currency} neutral />
      </div>
      <List label={t('upcoming.budget.loose')}>
        {rows.map((r) => (
          <ListItem
            key={r.optionId ?? 'none'}
            className="up-under up-row"
            title={r.label ?? t('upcoming.budget.none')}
            muted={!r.active}
            trailing={<AmountText minor={r.usedMinor} currency={currency} neutral />}
            {...open(r.optionId)}
            {...(r.optionId === null || !r.active ? {} : { control: <span className="up-cap"><Cap month={b.month} optionId={r.optionId} name={r.label ?? ''} minor={0} direction="out" /></span> })}
          />
        ))}
      </List>
    </section>
  );
}

/** Sin topes: los que salen de lo que se gasta un mes normal, para retocarlos y ponerlos de una vez. */
function Start({ month, other }: { month: string; other: ReactNode }) {
  const t = useT();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.budgetProposal(ws, month));
  if (q.data === undefined) return <Skeleton rows={6} />;
  const items = q.data.items.slice(0, PROPOSED);
  return items.length === 0 ? (other ?? <EmptyState message={t('upcoming.budget.empty')} />) : <Proposal key={month} month={month} items={items} from={q.data.monthsUsed} />;
}

function Proposal({ month, items, from }: { month: string; items: BudgetProposal['items']; from: number }) {
  const t = useT();
  const ws = useWorkspaceId();
  const amount = useAmountField();
  const [texts, setTexts] = useState<Record<Id, string>>(() => Object.fromEntries(items.map((i) => [i.optionId, amount.text(i.amountMinor)])));
  const [tried, setTried] = useState(false);
  const apply = useCuadraMutation((c, list: { optionId: Id; direction: 'in' | 'out'; amountMinor: number }[]) => c.budgets.setMany(ws, { fromMonth: month, items: list }), {
    successToast: (_, list) => ({ key: 'upcoming.toast.budget', params: { n: list.length } }),
    undo: (c) => c.budgets.setMany(ws, { fromMonth: month, items: items.map((i) => ({ optionId: i.optionId, direction: i.direction, amountMinor: i.currentMinor })) }),
  });
  const read = items.map((i) => ({ optionId: i.optionId, direction: i.direction, amountMinor: amount.readOrZero(texts[i.optionId] ?? '') }));
  return (
    <form
      className="up-part up-proposal"
      aria-labelledby="up-proposal"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (read.every((r) => r.amountMinor !== null)) apply.mutate(read.flatMap((r) => (r.amountMinor === null || r.amountMinor === 0 ? [] : [{ ...r, amountMinor: r.amountMinor }])));
      }}
    >
      <h2 id="up-proposal" className="t-title-lg">{t('upcoming.budget.normal', { n: from })}</h2>
      <div className="up-proposal__rows">
        {items.map((i) => (
          <Field key={i.optionId} label={i.label} {...(tried && amount.readOrZero(texts[i.optionId] ?? '') === null ? { error: t('upcoming.form.bad.amount') } : {})}>
            <Input inputMode="decimal" className="num" prefix={amount.prefix} value={texts[i.optionId] ?? ''} onChange={(e) => setTexts({ ...texts, [i.optionId]: e.currentTarget.value })} autoComplete="off" />
          </Field>
        ))}
      </div>
      <Button type="submit" variant="filled" loading={apply.isPending}>{t('upcoming.budget.use')}</Button>
    </form>
  );
}
