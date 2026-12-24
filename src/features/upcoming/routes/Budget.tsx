// Por venir → Presupuesto: si alcanza hasta fin de mes y, si no, de dónde sacarlo. El mes entero corre contra su tope, y cada
// categoría contra el suyo. Hasta tres van en piezas; desde cuatro, en filas, y el tope se cambia en la fila. Sin ninguno, se pregunta por las categorías de este libro.
import { useContext, useRef, useState, type ReactNode } from 'react';
import { ChartNoAxesGantt, CircleCheck, TriangleAlert } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { CategoryIcon, useCategories } from '../../../app/data/categories';
import { useCurrency, useFieldOptions, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PROPOSAL_PARAM } from '../../../app/proposals/edit';
import { useProposed } from '../../../app/proposals/useProposed';
import { InspectorContext, RestPanel } from '../../../app/registry/inspector';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { monthKey, shiftMonth, type BudgetMonth, type BudgetProposal, type BudgetRow, type Id, type PeriodRules, type UnbudgetedRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName } from '../../../i18n/format';
import { AmountText, Banner, Button, EditableValue, EmptyState, FEW, List, ListItem, MonthStepper, PageHeader, Pieces, Skeleton, tintVars } from '../../../ui';
import { BudgetLine, Cap, CapFigure } from '../components/budget';
import { BudgetPiece, MoreBudget, StartBudget } from '../components/budgetPieces';
import { BudgetExport, BudgetTable } from '../components/BudgetTable';
import { CapSheet, type Asked } from '../components/CapSheet';
import { Biggest, Cover, Due, useShort } from '../components/Cover';
import { tileLook } from '../components/looks';
import { MonthTrack } from '../components/PaceBar';
import { TableToggle, useTableView } from '../components/TableView';
import { useAmountField, useWords } from '../components/words';
import { aDay, byNeed, proposedRows, roughly, spentFilter, untouched } from '../logic/budget';
import '../upcoming.css';

/** Con más que estas de entrada, nadie las revisa: las demás salen debajo, sin tope. */
const PROPOSED = 6;
/** Con gastos, las categorías que no los tienen se enseñan hasta llenar esto; las demás, con «Ver las…». */
const AT_ONCE = 8;
const MONTHS_AHEAD = 12;

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const { rules } = useSpaceProfile();
  const current = monthKey(useToday(), rules);
  const [params, setParams] = useSearchParams();
  // «Cambiar» en una propuesta de tope: se abre su mes y su hoja, con la cifra propuesta escrita.
  const { proposed, onSaved } = useProposed();
  const cap = proposed?.proposal.preview.entries.find((e) => /^audit\.budget\.set/.test(e.message));
  const asked = params.get('mes') ?? (cap?.params?.['month'] as string | undefined) ?? null;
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

  const table = useTableView();
  const beside = useContext(InspectorContext).mode === 'inspector';
  const short = useShort(q.data);
  const stepper = <MonthStepper label={month.slice(0, 4) === current.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`} onStep={step} nextDisabled={month >= shiftMonth(current, MONTHS_AHEAD)} />;
  const header = <PageHeader title={t('upcoming.budget')} tools={stepper} />;
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined || (q.data.field !== null && options.isPending)) return <div className="up">{header}<Skeleton rows={7} /></div>;
  const b = q.data;
  const suggested: Asked | null = cap === undefined || cap.entityId === null || b.month !== month ? null : {
    optionId: cap.entityId,
    name: String(cap.params?.['label'] ?? ''),
    minor: [...b.out.rows, ...b.in.rows].find((r) => r.optionId === cap.entityId)?.amountMinor ?? 0,
    suggest: Number(cap.params?.['amountMinor']),
    direction: cap.params?.['direction'] === 'in' ? 'in' : 'out',
  };
  const closeCap = () => {
    setAsked(null);
    // Cerrar sin guardar deja la propuesta esperando donde estaba.
    if (params.has(PROPOSAL_PARAM)) setParams(month === current ? {} : { mes: month }, { replace: true });
  };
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
  const open = openOf(ws, b, go, rules);
  // El mes va junto a la cifra que cambia; sin cifra, en la cabecera.
  const headed = out.rows.length > (few ? 1 : 0);
  const tools = headed || spent ? {} : { tools: stepper };
  // De un mes que no ha empezado, lo que ya se sabe que sale.
  const moved = out.usedMinor !== 0 || out.unbudgetedMinor !== 0;
  const cover = short.length === 0 ? null : <Cover b={b} short={short} />;
  return (
    <div className="up">
      {none ? <PageHeader title={t('upcoming.budget')} {...tools} /> : (
        <PageHeader
          title={t('upcoming.budget')}
          {...tools}
          actions={
            <>
              {table ? <BudgetExport b={b} rows={caps} /> : null}
              <TableToggle icon={ChartNoAxesGantt} label={t('upcoming.budget.table.off')} />
            </>
          }
        />
      )}
      {/* Con un solo tope, lo que queda ya lo dice su pieza. */}
      {headed ? <Head b={b} past={month < current} stepper={stepper} /> : null}
      {spent ? (
        <div className="up-sum">
          <section className="up-head__figure" aria-label={t('upcoming.budget')}>
            <p className="up-head__label">{t(month < current ? 'upcoming.budget.spentWas' : 'upcoming.budget.spent')}</p>
            <AmountText minor={out.unbudgetedMinor} currency={currency} size="l" neutral animate />
          </section>
          {stepper}
        </div>
      ) : null}
      {table || none ? null : cover !== null ? (
        <RestPanel title={t('upcoming.cover')} inline="up-part">
          <div className="up-rest">{cover}{beside ? <Biggest b={b} under /> : null}</div>
        </RestPanel>
      ) : moved ? (
        <RestPanel title={t('upcoming.budget.big')}><div className="up-rest"><Biggest b={b} />{out.committedMinor > 0 ? <Due b={b} under /> : null}</div></RestPanel>
      ) : out.committedMinor > 0 ? <RestPanel title={t('upcoming.budget.due')}><Due b={b} /></RestPanel> : null}
      {none ? <NoCaps b={b} loose={loose} rest={rest} past={month < current} onAsk={setAsked} /> : null}
      {table && !none ? <BudgetTable b={b} rows={caps} open={open} /> : few ? (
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
      <CapSheet month={b.month} asked={capAsked ?? suggested} onClose={closeCap} onSaved={onSaved} />
    </div>
  );
}

/** Lo que queda y cuánto es al día; la carrera del mes; y en qué acaba a este paso. */
function Head({ b, past, stepper }: { b: BudgetMonth; past: boolean; stepper: ReactNode }) {
  const t = useT();
  const words = useWords();
  const currency = useCurrency();
  const { out } = b;
  // El último día, lo que queda ya es para hoy y es en lo que acaba: no se dice tres veces.
  const last = b.daysLeft === 1;
  const end = last || out.projectedMinor === null ? null : out.projectedMinor - out.amountMinor;
  return (
    <section className="up-race" aria-label={t('upcoming.budget')}>
      <div className="up-sum">
        <div className="up-head__figure">
          <p className="up-head__label">{t(out.remainingMinor < 0 ? 'upcoming.budget.passed' : past ? 'upcoming.budget.was' : 'upcoming.budget.remaining')}</p>
          <AmountText minor={Math.abs(out.remainingMinor)} currency={currency} size="l" neutral animate />
          {last || out.perDayMinor === null || out.perDayMinor === 0 || out.remainingMinor <= 0 ? null : <p className="up-head__meta">{t('upcoming.budget.perDayLeft', { amount: words.money(aDay(out.perDayMinor, currency.minorDigits)), n: b.daysLeft })}</p>}
        </div>
        {stepper}
      </div>
      <div className="up-race__run">
        <p className="up-race__legend">
          <span data-kind="used">{t('upcoming.budget.usedNow', { amount: words.money(out.usedMinor) })}</span>
          {out.committedMinor > 0 ? <span data-kind="committed">{t('upcoming.budget.committedNow', { amount: words.money(out.committedMinor) })}</span> : null}
          <span>{t('upcoming.budget.ofAmount', { amount: words.money(out.amountMinor) })}</span>
        </p>
        <MonthTrack b={b} side={out} />
      </div>
      {end === null || end === 0 ? null : (
        <p className="up-race__end" data-over={end > 0 || undefined}>
          {end > 0 ? <TriangleAlert aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}
          {t(end > 0 ? 'upcoming.budget.atRisk' : 'upcoming.budget.atEase', { amount: words.money(roughly(Math.abs(end), currency.minorDigits)) })}
        </p>
      )}
    </section>
  );
}

function useOpen(b: BudgetMonth) {
  const go = useGo();
  const ws = useWorkspaceId();
  const { rules } = useSpaceProfile();
  return openOf(ws, b, go, rules);
}
/** Una categoría abre los movimientos que suman su cifra. */
const openOf = (ws: Id, b: BudgetMonth, go: (to: string) => void, rules: PeriodRules) => (optionId: Id | null) => {
  const to = movementsHref(ws, spentFilter(b, optionId, rules));
  return { href: hrefOf(to), onOpen: () => go(to) };
};

type Align = 'start' | 'end';

/** `cap`: otro modo de cambiar el tope. En la propuesta aún no se guarda nada. */
function Rows({ b, rows, label, cap: other }: { b: BudgetMonth; rows: readonly BudgetRow[]; label: string; cap?: (r: BudgetRow, align: Align) => ReactNode }) {
  const t = useT();
  const currency = useCurrency();
  const categories = useCategories();
  const tints = (r: BudgetRow) => tintVars(tileLook(categories.get(r.optionId) ?? { label: r.label }).tint);
  const open = useOpen(b);
  const width = useBreakpoint();
  if (rows.length === 0) return null;
  const cap = (r: BudgetRow, align: Align) => other?.(r, align) ?? <Cap month={b.month} optionId={r.optionId} name={r.label} minor={r.amountMinor} direction={r.direction} size="table" align={align} />;
  return (
    <section className="up-part" aria-label={label} data-editables="">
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
                <span className="up-tinted" style={tints(r)}>
                  <BudgetLine r={r}>
                    <span className="up-cap">
                      <span>{t(r.direction === 'in' ? 'upcoming.budget.ofGoal' : 'upcoming.budget.of')}</span>
                      {cap(r, width === 'compact' ? 'start' : 'end')}
                    </span>
                  </BudgetLine>
                </span>
              )
            }
          />
        ))}
      </List>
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
