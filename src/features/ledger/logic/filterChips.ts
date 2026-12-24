// Los criterios de un filtro, como trozos de una frase que se lee de corrido: «Este mes», «solo salidas», «de Caja»,
// «en Comida», «desde RD$500.00», «por completar». Cada uno, con el filtro que quedaría sin él. El periodo no sale aquí:
// tiene su propio selector.
import {
  FILTER_FLAGS,
  FILTER_LINKS,
  mayBeName,
  normalizeSearch,
  readAsName,
  readQuery,
  resolvePeriod,
  saysName,
  saysWords,
  withoutPiece,
  type Account,
  type Clock,
  type Currency,
  type DateRange,
  type Field,
  type FieldCondition,
  type IsoDate,
  type Minor,
  type PeriodRules,
  type QueryPiece,
  type TxFilter,
} from '../../../core';
import { dateLead, pieceLabel } from '../../../app/data/searchWords';
import { getLocale } from '../../../i18n/format';

export interface FilterChip {
  id: string;
  /** «solo», «de», «en». Vacío si el trozo se entiende solo («por completar»). */
  lead: string;
  value: string;
  without: TxFilter;
}

export interface ChipsCtx {
  accounts: readonly Account[];
  fields: readonly Field[];
  money: (minor: Minor) => string;
  date: (iso: string) => string;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Nombre de lo que no es cuenta ni campo (impuesto, deuda, factura, fijo…), si la pantalla lo sabe. */
  names?: ReadonlyMap<string, string>;
  /** Con hoy y la moneda, cada monto o fecha dicho al buscar sale en su propia ficha. */
  today?: IsoDate;
  currency?: Currency;
  /** Cómo cuenta el espacio sus meses y semanas: «este mes» escrito es el suyo. */
  rules?: PeriodRules;
}

/** Los nombres que puede tener algo en este espacio: sus cuentas y las opciones de sus campos (entre ellas, las personas). */
export const spaceNames = (accounts: readonly Account[], fields: readonly Field[]): string[] => [...accounts.map((a) => a.name), ...fields.flatMap((f) => f.options.map((o) => o.label))];

/**
 * Lo que trae un número y se llama justo así («Caja 2») se busca como nombre, y en «Caja 2 marzo» el número es del nombre si
 * lo completa: la misma regla que la consulta, con los nombres que la pantalla tiene a mano.
 */
function dataPieces(text: string, today: IsoDate, rules: PeriodRules | undefined, names: readonly string[]): QueryPiece[] {
  const pieces = readQuery(text, today, rules);
  const name = readAsName(text, today, rules);
  if ((mayBeName(pieces) || name !== null) && saysName(text, names)) return [];
  const completes = name?.some((p) => p.type === 'word' && p.whole === true && names.some((n) => saysWords(p.terms[0]!, normalizeSearch(n))));
  return completes === true ? name! : pieces;
}

/** «Categoría» en medio de una frase; «ITBIS» se queda igual. */
export const inline = (label: string): string => (/^\p{Lu}\p{Ll}/u.test(label) ? label[0]!.toLocaleLowerCase() + label.slice(1) : label);

/** «Caja», «Caja o Banco», «Caja y 3 más». */
function many(names: readonly string[], t: ChipsCtx['t']): string {
  if (names.length > 2) return t('ledger.filter.many', { first: names[0]!, n: names.length - 1 });
  return new Intl.ListFormat(getLocale(), { type: 'disjunction' }).format(names);
}

function range(min: string | undefined, max: string | undefined, t: ChipsCtx['t']): { lead: string; value: string } {
  if (min !== undefined && min === max) return { lead: t('ledger.filter.of'), value: min };
  if (min !== undefined && max !== undefined) return { lead: t('ledger.filter.from'), value: t('ledger.filter.between', { min, max }) };
  return min !== undefined ? { lead: t('ledger.filter.from'), value: min } : { lead: t('ledger.filter.upTo'), value: max ?? '' };
}

function conditionText(cond: FieldCondition, field: Field | undefined, ctx: ChipsCtx): { lead: string; value: string } {
  const { t } = ctx;
  const label = field?.label ?? t('ledger.value.unknownField');
  // «desde 3 a 9» no dice de qué: el nombre del campo va delante.
  const named = (r: { lead: string; value: string }) => ({ lead: label, value: `${r.lead} ${r.value}` });
  switch (cond.op) {
    case 'any_of': {
      const value = many(cond.optionIds.map((id) => field?.options.find((o) => o.id === id)?.label ?? t('ledger.value.unknownOption')), t);
      return { lead: field?.role === 'category' ? t('ledger.filter.in') : field?.role === 'contact' ? t('ledger.filter.with') : label, value };
    }
    case 'empty':
      return { lead: t('ledger.filter.without'), value: inline(label) };
    case 'not_empty':
      return { lead: t('ledger.filter.with'), value: inline(label) };
    case 'is':
      return { lead: label, value: inline(t(cond.value ? 'ledger.value.yes' : 'ledger.value.no')) };
    case 'contains':
      return { lead: label, value: `«${cond.value}»` };
    case 'between':
      return named(range(cond.min === undefined ? undefined : String(cond.min), cond.max === undefined ? undefined : String(cond.max), t));
    case 'date_between':
      return named(range(cond.from === undefined ? undefined : ctx.date(cond.from), cond.to === undefined ? undefined : ctx.date(cond.to), t));
  }
}

/** ¿El periodo deja fuera alguna fecha? */
export function isDateLimited(filter: TxFilter): boolean {
  const p = filter.period;
  if (p === undefined) return false;
  return 'preset' in p ? p.preset !== 'all' : p.from !== undefined || p.to !== undefined;
}

export function filterChips(filter: TxFilter, ctx: ChipsCtx): FilterChip[] {
  const { t } = ctx;
  const chips: FilterChip[] = [];
  const without = (key: keyof TxFilter): TxFilter => {
    const rest: TxFilter = { ...filter };
    delete rest[key];
    return rest;
  };
  const add = (id: keyof TxFilter, chip: { lead: string; value: string }, rest = without(id)) => chips.push({ id, ...chip, without: rest });

  if (filter.kinds !== undefined && filter.kinds.length > 0) add('kinds', { lead: t('ledger.filter.only'), value: many(filter.kinds.map((k) => t(`ledger.filter.kind.${k}`)), t) });
  const accounts = filter.accountIds ?? [];
  if (accounts.length > 0) {
    const names = accounts.map((id) => ctx.accounts.find((a) => a.id === id)?.name ?? t('ledger.value.unknownAccount'));
    add('accountIds', { lead: t('ledger.filter.of'), value: many(names, t) });
  }
  for (const cond of filter.fields ?? []) {
    const rest = (filter.fields ?? []).filter((c) => c !== cond);
    chips.push({ id: `field:${cond.fieldId}`, ...conditionText(cond, ctx.fields.find((f) => f.id === cond.fieldId), ctx), without: rest.length > 0 ? { ...filter, fields: rest } : without('fields') });
  }
  if (filter.amount !== undefined && (filter.amount.min !== undefined || filter.amount.max !== undefined)) {
    const { min, max } = filter.amount;
    add('amount', range(min === undefined ? undefined : ctx.money(min), max === undefined ? undefined : ctx.money(max), t));
  }
  chips.push(...textChips(filter, ctx));
  if (filter.status !== undefined && filter.status !== 'active') add('status', { lead: t(filter.status === 'voided' ? 'ledger.filter.only' : 'ledger.filter.with'), value: t('ledger.filter.voided') });
  if (filter.ids !== undefined) add('ids', { lead: t('ledger.filter.only'), value: t('ledger.filter.chosen', { n: filter.ids.length }) });
  if (filter.taxIds !== undefined && filter.taxIds.length > 0) {
    const names = filter.taxIds.flatMap((id) => ctx.names?.get(id) ?? []);
    add('taxIds', { lead: t('ledger.filter.with'), value: names.length === filter.taxIds.length ? many(names, t) : t('ledger.filter.someTaxes', { n: filter.taxIds.length }) });
  }
  // Con nombre, «de la deuda Juana»; sin él, «de una deuda».
  for (const key of ['batchId', ...FILTER_LINKS] as const) {
    const id = filter[key];
    if (id === undefined) continue;
    const name = ctx.names?.get(id);
    add(key, name === undefined ? { lead: t('ledger.filter.of'), value: t(`ledger.filter.${key}.one`) } : { lead: t(`ledger.filter.${key}`), value: name });
  }
  for (const key of FILTER_FLAGS) if (filter[key] !== undefined) add(key, { lead: '', value: t(`ledger.filter.${key}.${filter[key] ? 'yes' : 'no'}`) });
  return chips;
}

/** El filtro con eso escrito en el buscador; sin nada, sin la clave. */
function withText(filter: TxFilter, text: string): TxFilter {
  const out: TxFilter = { ...filter, text };
  if (text === '') delete out.text;
  return out;
}

/**
 * Lo buscado. Lo que se entendió como monto o fecha se ve aparte y se quita solo; las palabras van juntas. Todas las
 * fichas tienen un `id` que empieza por `text`: tocarlas abre el buscador.
 */
function textChips(filter: TxFilter, { t, today, currency, rules, accounts, fields }: ChipsCtx): FilterChip[] {
  const text = filter.text?.trim() ?? '';
  if (text === '') return [];
  const said = (value: string, rest: string): FilterChip => ({ id: 'text', lead: t('ledger.filter.with'), value: `«${value}»`, without: withText(filter, rest) });
  const pieces = today === undefined || currency === undefined ? [] : dataPieces(text, today, rules, spaceNames(accounts, fields));
  const data = pieces.filter((p) => p.type !== 'word');
  if (today === undefined || currency === undefined || data.length === 0) return [said(text, '')];
  const words = pieces.filter((p) => p.type === 'word');
  const raws = (list: readonly QueryPiece[]) => list.map((p) => p.raw).join(' ');
  // Las palabras, como se escribieron («factura de luz»), si no hay un monto o una fecha en medio.
  const [first, last] = [words[0], words.at(-1)];
  const together = first !== undefined && !data.some((p) => p.start > first.start && p.end < last!.end);
  return [
    ...(first === undefined ? [] : [said(together ? text.slice(first.start, last!.end) : raws(words), raws(data))]),
    ...data.map((p) => ({
      id: `text:${p.start}`,
      lead: p.type === 'amount' ? t('ledger.filter.of') : dateLead(p.from, p.to),
      value: pieceLabel(p, currency, today),
      without: withText(filter, withoutPiece(text, p)),
    })),
  ];
}

const isAllDates = (period: DateRange | undefined): boolean => period !== undefined && 'preset' in period && period.preset === 'all';

/**
 * Lo escrito en el buscador de la lista, con su periodo. Una fecha dicha que cae fuera del periodo abre «Todo», a la
 * vista en su selector; al quitarla vuelve el periodo de antes (`before`), salvo que quien mira haya puesto otro.
 */
export function withSearchText(filter: TxFilter, text: string, clock: Clock & { rules?: PeriodRules }, before: DateRange | null, names: readonly string[] = []): { filter: TxFilter; before: DateRange | null } {
  const next = withText(filter, text);
  const dates = (value: string) => dataPieces(value, clock.today(), clock.rules, names).flatMap((p) => (p.type === 'date' ? [p] : []));
  const said = dates(text);
  const key = (list: typeof said) => list.map((p) => `${p.from}/${p.to}`).join();
  // Si la fecha dicha no cambia, el periodo no se toca.
  if (key(said) === key(dates(filter.text ?? ''))) return { filter: next, before };
  const base = before !== null && isAllDates(filter.period) ? before : filter.period;
  const range = resolvePeriod(base, clock);
  const outside = said.some((p) => (range.from !== null && p.from < range.from) || (range.to !== null && p.to > range.to));
  if (outside) return { filter: { ...next, period: { preset: 'all' } }, before: base ?? null };
  if (base !== undefined) next.period = base;
  return { filter: next, before: null };
}

/** Cambia (o quita, con `null`) la condición de un campo. */
export function setFieldCondition(filter: TxFilter, fieldId: string, cond: FieldCondition | null): TxFilter {
  const others = (filter.fields ?? []).filter((c) => c.fieldId !== fieldId);
  const fields = cond === null ? others : [...others, cond];
  const out: TxFilter = { ...filter };
  if (fields.length > 0) out.fields = fields;
  else delete out.fields;
  return out;
}

/** Alterna un valor en una lista (tipos, cuentas, opciones). */
export function toggle<T>(list: readonly T[] | undefined, value: T): T[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}
