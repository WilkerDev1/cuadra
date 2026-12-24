// Por venir → Presupuesto: lo que queda del mes, y cada categoría contra su tope. Hasta tres van en piezas; desde cuatro,
// en filas, y el tope se cambia en la fila. Sin ninguno, se pregunta por las categorías de este libro.
import { useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CategoryIcon } from '../../../app/data/categories';
import { useCurrency, useFieldOptions, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { monthKey, shiftMonth, type BudgetMonth, type BudgetProposal, type BudgetRow, type Id, type UnbudgetedRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName } from '../../../i18n/format';
import { AmountText, Banner, Button, EditableValue, EmptyState, FEW, HeroAmount, List, ListItem, MonthStepper, PageHeader, Pieces, Skeleton, Table, type TableColumn } from '../../../ui';
import { BudgetLine, Cap, CapFigure } from '../components/budget';
import { BudgetPiece, MoreBudget, StartBudget } from '../components/budgetPieces';
import { CapSheet, type Asked } from '../components/CapSheet';
import { useAmountField, useWords } from '../components/words';
import { byNeed, proposedRows, spentFilter, untouched } from '../logic/budget';
import '../upcoming.css';

/** Con más que estas de entrada, nadie las revisa: las demás salen debajo, sin tope. */
const PROPOSED = 6;
/** Con gastos, las categorías que no los tienen se enseñan hasta llenar esto; las demás, con «Ver las…». */
const AT_ONCE = 8;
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
  const go = useGo();
  const options = useFieldOptions(q.data?.field?.id);
  const [capAsked, setAsked] = useState<Asked | null>(null);
  const name = formatMonthName(Number(month.slice(5)));
  const step = (n: number) => {
    const next = shiftMonth(month, n);
    setParams(next === current ? {} : { mes: next }, { replace: true });
  };

  const header = (
    <PageHeader
      title={t('upcoming.budget')}
      tools={
        <MonthStepper label={month.slice(0, 4) === current.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`} onStep={step} nextDisabled={month >= shiftMonth(current, MONTHS_AHEAD)} />
      }
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined || (q.data.field !== null && options.isPending)) return <div className="up">{header}<Skeleton rows={7} /></div>;
  const b = q.data;
  if (b.field === null) return <div className="up">{header}<EmptyState message={t('upcoming.budget.noField')} action={<Button variant="filled" onClick={() => go(resolveTo('workspace', 'ajustes/campos', ws))}>{t('upcoming.budget.makeField')}</Button>} /></div>;
  const { out } = b;
  // Lo que solo está por salir aún no se ha gastado.
  const loose = out.unbudgeted.filter((r) => r.usedMinor !== 0);
  // A un mes pasado ya no se le busca qué más limitar.
  const rest = month < current ? [] : untouched(options.data ?? [], [...out.rows, ...b.in.rows, ...loose]);
  const none = out.rows.length + b.in.rows.length === 0;
  // Sin topes, la cifra es lo gastado: por ahí se empieza, y debajo, cómo quedaría con topes.
  const spent = none && out.unbudgetedMinor !== 0;
  const caps = [...byNeed(out.rows), ...byNeed(b.in.rows)];
  const few = !none && caps.length <= FEW;
  return (
    <div className="up">
      {header}
      {/* Con un solo tope, lo que queda ya lo dice su pieza. */}
      {out.rows.length === 0 || (few && out.rows.length === 1) ? null : (
        <HeroAmount
          label={t(month < current ? 'upcoming.budget.was' : 'upcoming.budget.remaining')}
          minor={out.remainingMinor}
          currency={currency}
          meta={t(out.committedMinor > 0 ? 'upcoming.budget.usedAnd' : 'upcoming.budget.used', { used: words.money(out.usedMinor), total: words.money(out.amountMinor), committed: words.money(out.committedMinor) })}
        />
      )}
      {spent ? <HeroAmount label={t(month < current ? 'upcoming.budget.spentWas' : 'upcoming.budget.spent')} minor={out.unbudgetedMinor} currency={currency} /> : null}
      {none ? <NoCaps b={b} loose={loose} rest={rest} past={month < current} onAsk={setAsked} /> : null}
      {few ? (
        <>
          <Pieces label={t('upcoming.budget.caps')}>
            {caps.map((r) => <BudgetPiece key={r.optionId} b={b} r={r} alone={caps.length === 1} onAsk={setAsked} />)}
          </Pieces>
          <Loose b={b} rows={loose} />
          <MoreBudget b={b} rest={rest} onAsk={setAsked} />
        </>
      ) : (
        <>
          <Rows b={b} rows={byNeed(out.rows)} label={t('upcoming.budget.caps')} />
          <Rows b={b} rows={byNeed(b.in.rows)} label={t('upcoming.budget.goals')} />
          {none ? null : <Loose b={b} rows={loose} rest={rest} />}
        </>
      )}
      <CapSheet month={b.month} asked={capAsked} onClose={() => setAsked(null)} />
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

type Align = 'start' | 'end';

/** `cap`: otro modo de cambiar el tope. En la propuesta aún no se guarda nada. */
function Rows({ b, rows, label, cap: other }: { b: BudgetMonth; rows: readonly BudgetRow[]; label: string; cap?: (r: BudgetRow, align: Align) => ReactNode }) {
  const t = useT();
  const currency = useCurrency();
  const open = useOpen(b);
  const width = useBreakpoint();
  const wide = atLeast(width, 'expanded');
  if (rows.length === 0) return null;
  const cap = (r: BudgetRow, align: Align) => other?.(r, align) ?? <Cap month={b.month} optionId={r.optionId} name={r.label} minor={r.amountMinor} direction={r.direction} size="table" align={align} />;
  if (!wide)
    return (
      <section className="up-part" aria-label={label}>
        <List label={label}>
          {rows.map((r) => (
            <ListItem
              key={r.optionId}
              className="up-under up-row"
              lead={<CategoryIcon id={r.optionId} />}
              title={r.label}
              trailing={<AmountText minor={r.usedMinor} currency={currency} neutral />}
              muted={!r.active}
              {...open(r.optionId)}
              control={
                r.amountMinor === 0 ? <span className="up-cap">{cap(r, 'start')}</span> : (
                  <BudgetLine r={r}>
                    <span className="up-cap">
                      <span>{t(r.direction === 'in' ? 'upcoming.budget.ofGoal' : 'upcoming.budget.of')}</span>
                      {cap(r, width === 'compact' ? 'start' : 'end')}
                    </span>
                  </BudgetLine>
                )
              }
            />
          ))}
        </List>
      </section>
    );
  const columns: TableColumn<BudgetRow>[] = [
    { key: 'name', header: b.field?.label ?? '', width: '16rem', render: (r) => <span className="up-cat"><CategoryIcon id={r.optionId} size="sm" /><a href={open(r.optionId).href}>{r.label}</a></span> },
    { key: 'gauge', header: t('upcoming.budget.how'), grow: true, render: (r) => (r.amountMinor === 0 ? null : <BudgetLine r={r} />) },
    { key: 'used', header: t(rows[0]!.direction === 'in' ? 'upcoming.budget.col.in' : 'upcoming.budget.col.used'), align: 'end', numeric: true, width: '9rem', render: (r) => <AmountText minor={r.usedMinor} currency={currency} size="table" neutral /> },
    { key: 'committed', header: t('upcoming.budget.col.committed'), align: 'end', numeric: true, width: '9rem', render: (r) => (r.committedMinor === 0 ? '' : <AmountText minor={r.committedMinor} currency={currency} size="table" neutral />) },
    { key: 'cap', header: t(rows[0]!.direction === 'in' ? 'upcoming.budget.col.goal' : 'upcoming.budget.col.cap'), align: 'end', numeric: true, width: '10rem', render: (r) => <span className="up-cap">{cap(r, 'end')}</span> },
  ];
  return (
    <section className="up-part" aria-label={label} data-editables="">
      <Table variant="summary" caption={label} columns={columns} rows={rows} rowKey={(r) => r.optionId} />
    </section>
  );
}

/** Lo que no tiene tope, con el suyo a un toque: primero lo gastado y después, `rest`, lo que aún no. `readOnly`: mientras se decide una propuesta. */
function Loose({ b, rows, rest = [], readOnly = false }: { b: BudgetMonth; rows: readonly UnbudgetedRow[]; rest?: readonly UnbudgetedRow[]; readOnly?: boolean }) {
  const t = useT();
  const currency = useCurrency();
  const open = useOpen(b);
  const [all, setAll] = useState(false);
  const every = [...rows, ...rest];
  const most = rows.length === 0 ? every.length : Math.max(rows.length, AT_ONCE);
  if (every.length === 0) return null;
  // Sin topes ni gastos no hay nada que comparar: se pregunta.
  const title = t(rows.length + b.out.rows.length + b.in.rows.length === 0 ? 'upcoming.budget.ask' : 'upcoming.budget.loose');
  return (
    <section className="up-part" aria-labelledby="up-loose">
      <div className="up-part__head">
        <h2 id="up-loose" className="t-title-lg">{title}</h2>
        {rows.length === 0 ? null : <AmountText minor={rows.reduce((sum, r) => sum + r.usedMinor, 0)} currency={currency} neutral />}
      </div>
      <List label={title}>
        {(all ? every : every.slice(0, most)).map((r) => {
          const fixed = readOnly || r.optionId === null || !r.active;
          const cap = fixed ? {} : { control: <span className="up-cap"><Cap month={b.month} optionId={r.optionId!} name={r.label ?? ''} minor={0} direction="out" /></span> };
          const said = r.label ?? t('upcoming.budget.none');
          // Sin gasto no hay movimientos que abrir ni cifra que decir.
          if (r.usedMinor === 0) return <ListItem key={r.optionId} className="up-row" lead={<CategoryIcon id={r.optionId} />} title={said} {...cap} />;
          return (
            <ListItem
              key={r.optionId ?? 'none'}
              className={readOnly ? 'up-row' : 'up-under up-row'}
              {...(r.optionId === null ? {} : { lead: <CategoryIcon id={r.optionId} /> })}
              title={said}
              muted={!r.active}
              trailing={<AmountText minor={r.usedMinor} currency={currency} neutral />}
              {...open(r.optionId)}
              {...cap}
            />
          );
        })}
      </List>
      {all || every.length <= most ? null : (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t('upcoming.budget.all', { n: every.length })}
        </Button>
      )}
    </section>
  );
}

/** Sin topes: los que salen de lo que se gasta un mes normal, para retocarlos y ponerlos de una vez; sin historia, las categorías. */
function NoCaps({ b, loose, rest, past, onAsk }: { b: BudgetMonth; loose: readonly UnbudgetedRow[]; rest: readonly UnbudgetedRow[]; past: boolean; onAsk: (asked: Asked) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.budgetProposal(ws, b.month));
  if (q.data === undefined) return <Skeleton rows={6} />;
  const items = q.data.items.slice(0, PROPOSED);
  if (items.length > 0) return <Proposal key={b.month} b={b} items={items} from={q.data.monthsUsed} loose={loose} />;
  if (loose.length + rest.length === 0) return <EmptyState message={t('upcoming.budget.empty')} />;
  // A un mes pasado no se le estrenan topes: se enseña en qué se fue.
  return past ? <Loose b={b} rows={loose} /> : <StartBudget b={b} loose={loose} rest={rest} onAsk={onAsk} />;
}

function Proposal({ b, items, from, loose }: { b: BudgetMonth; items: BudgetProposal['items']; from: number; loose: readonly UnbudgetedRow[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const amount = useAmountField();
  const [caps, setCaps] = useState<Record<Id, number>>({});
  const apply = useCuadraMutation((c, list: { optionId: Id; direction: 'in' | 'out'; amountMinor: number }[]) => c.budgets.setMany(ws, { fromMonth: b.month, items: list }), {
    successToast: (_, list) => ({ key: 'upcoming.toast.budget', params: { n: list.length } }),
    undo: (c) => c.budgets.setMany(ws, { fromMonth: b.month, items: items.map((i) => ({ optionId: i.optionId, direction: i.direction, amountMinor: i.currentMinor })) }),
  });
  const rows = proposedRows(b, items, caps);
  const chosen = rows.filter((r) => r.amountMinor > 0);
  const inside = new Set(items.map((i) => i.optionId));
  const title = t('upcoming.budget.normal', { n: from });
  const part = useRef<HTMLDivElement>(null);
  const use = () => {
    // Un tope mal escrito sigue abierto con su motivo: se arregla antes, y no se guarda el que se quería cambiar.
    const wrong = part.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (wrong != null) wrong.focus();
    else apply.mutate(chosen.map(({ optionId, direction, amountMinor }) => ({ optionId, direction, amountMinor })));
  };
  return (
    <>
      <div ref={part} className="up-part">
        <div className="up-part__head up-part__head--do">
          <h2 className="t-title-lg">{title}</h2>
          <Button variant="filled" loading={apply.isPending} disabled={chosen.length === 0} onClick={use}>
            {t('upcoming.budget.use')}
          </Button>
        </div>
        <Rows
          b={b}
          rows={rows}
          label={title}
          cap={(r, align) => (
            <EditableValue
              label={t('upcoming.budget.capOf', { name: r.label })}
              value={amount.text(r.amountMinor)}
              type="decimal"
              align={align}
              placeholder={t('upcoming.budget.add')}
              display={<CapFigure minor={r.amountMinor} size="table" />}
              validate={(v) => (amount.readOrZero(v) === null ? t('upcoming.form.bad.amount') : null)}
              onSave={(v) => setCaps((all) => ({ ...all, [r.optionId]: amount.readOrZero(v) ?? 0 }))}
            />
          )}
        />
      </div>
      <Loose b={b} rows={loose.filter((r) => r.optionId === null || !inside.has(r.optionId))} readOnly />
    </>
  );
}
