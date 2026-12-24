// La cuenta de los impuestos, separada de dónde se guardan: vale igual para un movimiento, un cargo de una deuda o
// una línea de factura. Puro: lo usan los servicios y la vista previa del formulario, y dan lo mismo.
//
//   base   lo que se cobra o se paga sin ITBIS
//   bruto  base + ITBIS: lo que dice la factura
//   total  bruto − retenciones: lo que se mueve de verdad (el monto del movimiento)
//
// Reglas de redondeo (al centavo más cercano, la mitad hacia arriba; el ISR retenido, la mitad hacia abajo):
// - Desde el bruto se redondea la base y el ITBIS es el resto: la suma siempre da el bruto.
// - Desde la base se redondea cada ITBIS y el bruto es la suma.
// - Desde el total con retenciones se busca el bruto cuya cuenta da exactamente ese total. Siempre hay uno: al subir
//   el bruto un centavo, el total sube como mucho uno. Si hay varios, el más redondo.
// - Lo escrito a mano manda: el recibo dice lo que dice. Lo que no se escribió se calcula alrededor.
import { DomainError, isDomainError } from './errors';
import { applyRate, applyRateHalfDown, baseWithin } from './fiscal/do/rounding';
import { MAX_MINOR, Money } from './money';
import { shareOut } from './split';
import type { Direction, Id, IsoDate, Minor, Tax, TaxAmount } from './types';

export type TaxRule = Pick<Tax, 'id' | 'key' | 'kind' | 'rateBp' | 'appliesTo' | 'sortOrder' | 'active' | 'from' | 'to'>;
export type TaxRules = ReadonlyMap<Id, TaxRule>;

/**
 * Un impuesto tal como se pide. Sin montos: se calcula con su tasa. Con `baseMinor`: solo esa parte lo lleva (lo
 * exento de una factura del súper). Con `amountMinor`: el recibo trae ese impuesto y no se discute.
 */
export interface TaxInput {
  taxId: Id;
  baseMinor?: Minor;
  amountMinor?: Minor;
}

/** Qué monto se está dando: lo que se movió, lo que dice la factura o lo que cuesta sin ITBIS. */
export type TaxAnchor = 'total' | 'gross' | 'base';

export interface TaxBreakdown {
  baseMinor: Minor;
  vatMinor: Minor;
  /** base + ITBIS. */
  grossMinor: Minor;
  withheldMinor: Minor;
  /** bruto − retenido: el monto del movimiento. */
  totalMinor: Minor;
  /** Una por impuesto, en el orden del juego. */
  lines: TaxAmount[];
}

/** Las retenciones de ITBIS se calculan sobre el ITBIS; las demás (ISR), sobre la base. */
export const VAT_WITHHOLDING_PREFIX = 'ret_itbis';
export const isVatWithholding = (t: Pick<Tax, 'key' | 'kind'>): boolean => t.kind === 'withholding' && (t.key ?? '').startsWith(VAT_WITHHOLDING_PREFIX);

/** Lo que da su tasa sobre una base. El ISR retenido redondea la mitad hacia abajo (fiscal/do/rounding.ts dice por qué). */
const rated = (rule: Pick<Tax, 'key' | 'kind' | 'rateBp'>, base: Minor): Minor =>
  rule.kind === 'withholding' && !isVatWithholding(rule) ? applyRateHalfDown(base, rule.rateBp) : applyRate(base, rule.rateBp);

export type TaxRejection =
  | 'direction' // ese impuesto es solo de ventas o solo de compras
  | 'inactive' // ya no vale en esa fecha
  | 'repeated'
  | 'over_amount' // no cabe en el monto
  | 'needs_vat' // retención de ITBIS sin ITBIS
  | 'on_payment' // una retención en una compra a crédito: va cuando se paga
  | 'movement'; // transferencias, saldos iniciales y cobros de factura no llevan
export const taxRejected = (reason: TaxRejection, more: Record<string, unknown> = {}) => new DomainError('tax_not_applicable', { reason, ...more });

interface Item {
  rule: TaxRule;
  base: Minor | undefined;
  amount: Minor | undefined;
}

const byOrder = (a: TaxRule, b: TaxRule): number => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function toItems(inputs: readonly TaxInput[], rules: TaxRules): { vats: Item[]; withholdings: Item[] } {
  const items = inputs.map((input): Item => {
    const rule = rules.get(input.taxId);
    if (rule === undefined) throw new DomainError('not_found', { entity: 'tax', id: input.taxId });
    for (const amount of [input.baseMinor, input.amountMinor]) {
      if (amount !== undefined && !Money.isValidAmount(amount)) throw new DomainError('invalid_amount', { amount, taxId: input.taxId });
    }
    return { rule, base: input.baseMinor, amount: input.amountMinor };
  });
  if (new Set(items.map((i) => i.rule.id)).size !== items.length) throw taxRejected('repeated');
  items.sort((a, b) => byOrder(a.rule, b.rule));
  return { vats: items.filter((i) => i.rule.kind === 'vat'), withholdings: items.filter((i) => i.rule.kind === 'withholding') };
}

/** Suma con null como «no cabe en un entero seguro». */
const plus = (...xs: Minor[]): Minor => xs.reduce((a, b) => Money.add(a, b), 0);

interface Solver {
  /** null: los impuestos no caben en ese bruto. */
  at(gross: Minor): TaxBreakdown | null;
  /** El bruto más pequeño en el que cabe lo escrito a mano. */
  min: Minor;
  /** Lo mismo desde la parte sin ITBIS que comparten los impuestos sin base propia. */
  fromBase(base: Minor): TaxBreakdown | null;
}

function solver(vats: readonly Item[], withholdings: readonly Item[]): Solver {
  // Con base propia: apartan su trozo del bruto.
  const fixed = vats.filter((v) => v.base !== undefined).map((v) => ({ rule: v.rule, base: v.base!, amount: v.amount ?? rated(v.rule, v.base!) }));
  // Sin base: comparten lo que queda. Unos traen el monto escrito y otros se calculan.
  const shared = vats.filter((v) => v.base === undefined);
  const auto = shared.filter((v) => v.amount === undefined);
  const autoRate = auto.reduce((sum, v) => sum + v.rule.rateBp, 0);
  const written = plus(...shared.map((v) => v.amount ?? 0));
  const set = plus(...fixed.map((f) => plus(f.base, f.amount)), written);
  const min = shared.length > 0 ? set : Math.max(plus(...fixed.map((f) => f.amount)), ...fixed.map((f) => plus(f.base, f.amount)), 0);

  const finish = (gross: Minor, sharedBase: Minor, autoAmounts: readonly Minor[]): TaxBreakdown | null => {
    const lines: TaxAmount[] = vats.map((v) => {
      const own = fixed.find((f) => f.rule.id === v.rule.id);
      if (own) return { taxId: v.rule.id, baseMinor: own.base, amountMinor: own.amount };
      return { taxId: v.rule.id, baseMinor: sharedBase, amountMinor: v.amount ?? autoAmounts[auto.indexOf(v)]! };
    });
    const vatMinor = plus(...lines.map((l) => l.amountMinor));
    const baseMinor = gross - vatMinor;
    if (baseMinor < 0) return null;
    for (const w of withholdings) {
      const from = isVatWithholding(w.rule) ? vatMinor : baseMinor;
      const base = w.base ?? from;
      const amount = w.amount ?? rated(w.rule, base);
      if (base > from || amount > base) return null;
      lines.push({ taxId: w.rule.id, baseMinor: base, amountMinor: amount });
    }
    const withheldMinor = plus(...lines.slice(vats.length).map((l) => l.amountMinor));
    if (withheldMinor > gross) return null;
    return { baseMinor, vatMinor, grossMinor: gross, withheldMinor, totalMinor: gross - withheldMinor, lines };
  };

  return {
    min,
    at(gross) {
      if (gross < min) return null;
      if (shared.length === 0) return finish(gross, 0, []);
      const rest = gross - set;
      const base = baseWithin(rest, autoRate);
      const amounts = autoRate === 0 ? auto.map(() => 0) : Money.allocate(rest - base, auto.map((v) => v.rule.rateBp));
      return finish(gross, base, amounts);
    },
    fromBase(base) {
      const amounts = auto.map((v) => rated(v.rule, base));
      return finish(plus(set, base, ...amounts), base, amounts);
    },
  };
}

const trailingZeros = (n: Minor): number => {
  if (n === 0) return 20;
  let count = 0;
  for (let x = n; x % 10 === 0; x /= 10) count += 1;
  return count;
};
const roundness = (b: TaxBreakdown): number => trailingZeros(b.grossMinor) + trailingZeros(b.baseMinor);

/** El bruto cuya cuenta da ese total. Bisección: al subir un centavo el bruto, el total sube como mucho uno. */
function fromTotal(s: Solver, total: Minor): TaxBreakdown | null {
  let lo = s.min;
  const first = s.at(lo);
  // Lo escrito a mano en las retenciones puede no caber en el mínimo: se empieza donde quepa.
  if (first !== null && first.totalMinor > total) return null;
  const totalAt = (gross: Minor): Minor => s.at(gross)?.totalMinor ?? -1;
  let hi = Math.max(total, lo) + 1;
  while (totalAt(hi) <= total) {
    if (hi >= MAX_MINOR) return null;
    lo = hi;
    hi = Math.min(hi * 2, MAX_MINOR);
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (totalAt(mid) <= total) lo = mid;
    else hi = mid;
  }
  const found = s.at(lo);
  if (found === null || found.totalMinor !== total) return null;
  let best = found;
  for (const step of [-1, 1]) {
    for (let g = lo + step, n = 0; n < 32 && g >= s.min; g += step, n += 1) {
      const other = s.at(g);
      if (other === null || other.totalMinor !== total) break;
      if (roundness(other) > roundness(best)) best = other;
    }
  }
  return best;
}

/** La cuenta completa. `tax_not_applicable` si los impuestos no caben en el monto. */
export function computeTaxes(anchor: TaxAnchor, amountMinor: Minor, inputs: readonly TaxInput[], rules: TaxRules): TaxBreakdown {
  if (!Money.isValidAmount(amountMinor)) throw new DomainError('invalid_amount', { amount: amountMinor });
  const { vats, withholdings } = toItems(inputs, rules);
  if (vats.length === 0 && withholdings.some((w) => isVatWithholding(w.rule))) throw taxRejected('needs_vat');
  const s = solver(vats, withholdings);
  const result = anchor === 'base' ? s.fromBase(amountMinor) : anchor === 'gross' || withholdings.length === 0 ? s.at(amountMinor) : fromTotal(s, amountMinor);
  if (result === null) throw taxRejected('over_amount', { amountMinor });
  return result;
}

/** La cuenta de un movimiento ya guardado: monto y líneas. */
export function readBreakdown(amountMinor: Minor, lines: readonly TaxAmount[], rules: Pick<ReadonlyMap<Id, Pick<Tax, 'kind'>>, 'get'>): TaxBreakdown {
  let vatMinor = 0;
  let withheldMinor = 0;
  for (const l of lines) {
    if (rules.get(l.taxId)?.kind === 'withholding') withheldMinor = Money.add(withheldMinor, l.amountMinor);
    else vatMinor = Money.add(vatMinor, l.amountMinor);
  }
  const grossMinor = Money.add(amountMinor, withheldMinor);
  return { baseMinor: Money.sub(grossMinor, vatMinor), vatMinor, grossMinor, withheldMinor, totalMinor: amountMinor, lines: [...lines] };
}

export const sameTaxes = (a: readonly TaxAmount[], b: readonly TaxAmount[]): boolean =>
  a.length === b.length && a.every((x) => b.some((y) => x.taxId === y.taxId && x.baseMinor === y.baseMinor && x.amountMinor === y.amountMinor));

/**
 * ¿Salieron de la tasa, o alguien los escribió a mano? `slackMinor`: centavos de más o de menos que se perdonan; la suma
 * de varias partes de un recibo se separa de la cuenta del total hasta un centavo por parte.
 */
export function followsRates(amountMinor: Minor, lines: readonly TaxAmount[], rules: TaxRules, slackMinor = 0): boolean {
  if (lines.length === 0) return true;
  const inputs = lines.map((l) => ({ taxId: l.taxId }));
  const now = readBreakdown(amountMinor, lines, rules);
  const near = (a: Minor, b: Minor) => Math.abs(a - b) <= slackMinor;
  const matches = (expected: TaxAmount[]) =>
    expected.every((x) => lines.some((y) => x.taxId === y.taxId && near(x.baseMinor, y.baseMinor) && near(x.amountMinor, y.amountMinor)));
  try {
    return (
      matches(computeTaxes('gross', now.grossMinor, inputs, rules).lines) ||
      (now.baseMinor >= 0 && matches(computeTaxes('base', now.baseMinor, inputs, rules).lines))
    );
  } catch {
    return false;
  }
}

/** En el orden en que se leen de la tabla. */
const stored = (lines: TaxAmount[]): TaxAmount[] => lines.sort((a, b) => (a.taxId < b.taxId ? -1 : 1));

/** De qué es base una línea: de todo lo que hay (sin ITBIS, o el ITBIS entero) o, si es null, de un trozo que apuntó alguien. */
function wholeBase(line: TaxAmount, all: TaxBreakdown, rules: Pick<ReadonlyMap<Id, Pick<Tax, 'kind' | 'key'>>, 'get'>): 'vat' | 'net' | null {
  const rule = rules.get(line.taxId);
  if (rule !== undefined && isVatWithholding(rule)) return line.baseMinor === all.vatMinor ? 'vat' : null;
  return line.baseMinor === all.baseMinor ? 'net' : null;
}

/**
 * Un recibo donde cada ITBIS grava su trozo y lo demás va exento, llevado a otro total: los trozos crecen a la vez y
 * entre todos lo llenan justo. null si no es el caso (dos impuestos sobre lo mismo).
 */
function scaleParts(old: TaxBreakdown, after: Minor, lines: readonly TaxAmount[], whole: readonly boolean[], rules: TaxRules): TaxAmount[] | null {
  const isVat = (l: TaxAmount) => rules.get(l.taxId)?.kind === 'vat';
  const parts = lines.map((l) => (isVat(l) ? plus(l.baseMinor, l.amountMinor) : 0));
  const rest = old.grossMinor - plus(...parts);
  if (rest < 0) return null;
  let gross = Money.mulDiv(after, old.grossMinor, old.totalMinor);
  // Con retenciones, el bruto es lo movido más lo retenido, que a su vez sale del bruto: se ajusta hasta que casan.
  for (let n = 0; n < 16; n += 1) {
    const shares = shareOut(gross, [...parts, rest]);
    const out = lines.map((l, i): TaxAmount => {
      if (!isVat(l)) return l;
      const baseMinor = baseWithin(shares[i]!, rules.get(l.taxId)!.rateBp);
      return { taxId: l.taxId, baseMinor, amountMinor: shares[i]! - baseMinor };
    });
    const vatMinor = plus(...out.map((l) => (isVat(l) ? l.amountMinor : 0)));
    let withheld = 0;
    lines.forEach((l, i) => {
      if (isVat(l)) return;
      const rule = rules.get(l.taxId)!;
      const [from, was] = isVatWithholding(rule) ? [vatMinor, old.vatMinor] : [gross - vatMinor, old.baseMinor];
      const baseMinor = whole[i] ? from : Math.min(from, Money.mulDiv(l.baseMinor, from, Math.max(was, 1)));
      out[i] = { taxId: l.taxId, baseMinor, amountMinor: rated(rule, baseMinor) };
      withheld = plus(withheld, out[i]!.amountMinor);
    });
    if (after + withheld === gross) return out;
    gross = after + withheld;
  }
  return null;
}

/**
 * Cambió el monto y nadie tocó los impuestos. Si seguían la tasa se recalculan (los de una parte de la compra, con su
 * base en la misma proporción); los escritos a mano se quedan y tienen que caber.
 */
export function rescaleTaxes(before: Minor, after: Minor, lines: readonly TaxAmount[], rules: TaxRules, slackMinor = 0): TaxAmount[] {
  if (lines.length === 0 || before === after) return [...lines];
  if (followsRates(before, lines, rules, slackMinor)) return stored(computeTaxes('total', after, lines.map((l) => ({ taxId: l.taxId })), rules).lines);
  const old = readBreakdown(before, lines, rules);
  const whole = lines.map((l) => wholeBase(l, old, rules) !== null);
  const calculated = lines.every((l) => {
    const rule = rules.get(l.taxId);
    return rule !== undefined && Math.abs(rated(rule, l.baseMinor) - l.amountMinor) <= Math.max(slackMinor, 1);
  });
  if (calculated && before > 0) {
    const scaled = scaleParts(old, after, lines, whole, rules);
    if (scaled !== null) return stored(scaled);
    for (let less = 0; less <= lines.length; less += 1) {
      const scaled = lines.map(({ taxId, baseMinor }, i): TaxInput => (whole[i] ? { taxId } : { taxId, baseMinor: Math.max(Money.mulDiv(baseMinor, after, before) - less, 0) }));
      try {
        return stored(computeTaxes('total', after, scaled, rules).lines);
      } catch (e) {
        if (!isDomainError(e, 'tax_not_applicable')) throw e; // al redondear cada base pueden pasarse por un centavo
      }
    }
  }
  // Escrito a mano: el impuesto se queda. Su base también, salvo que fuera todo lo que había.
  const kept = lines.map(({ taxId, baseMinor, amountMinor }, i): TaxInput => (whole[i] ? { taxId, amountMinor } : { taxId, baseMinor, amountMinor }));
  return stored(computeTaxes('total', after, kept, rules).lines);
}

/**
 * Un recibo repartido en partes: qué impuestos le tocan a cada una. `lines` son los del recibo entero y `amounts` suma
 * su monto. Lo que sale siempre cumple:
 * - cada línea suma, entre todas las partes, la del recibo: ni un centavo de más ni de menos;
 * - en cada parte, base + ITBIS − retenido es su monto, y nada es negativo.
 *
 * Si seguían la tasa, cada parte hace su propia cuenta y los centavos de diferencia van a la última (o a la anterior,
 * si ahí no caben). Los escritos a mano se reparten en proporción al monto.
 */
export function shareTaxes(lines: readonly TaxAmount[], amounts: readonly Minor[], rules: TaxRules): TaxAmount[][] {
  if (lines.length === 0) return amounts.map(() => []);
  const receipt = readBreakdown(plus(...amounts), lines, rules);
  const vat = lines.map((l) => rules.get(l.taxId)?.kind !== 'withholding');
  // La que es base de todo el recibo lo es también de cada parte.
  const wholeOf = lines.map((l) => wholeBase(l, receipt, rules));
  const byRate = wholeOf.every((w) => w !== null) && followsRates(receipt.totalMinor, lines, rules, amounts.length);
  const taxOf: Minor[][] = byRate
    ? amounts.map((amount) => {
        const own = computeTaxes('total', amount, lines.map((l) => ({ taxId: l.taxId })), rules).lines;
        return lines.map((l) => own.find((o) => o.taxId === l.taxId)!.amountMinor);
      })
    : (() => {
        const shares = lines.map((l) => shareOut(l.amountMinor, amounts));
        return amounts.map((_, i) => shares.map((s) => s[i]!));
      })();

  /** Lo que queda sin ITBIS en una parte. Negativo: le tocó más impuesto del que cabe. */
  const net = (i: number): Minor => amounts[i]! - taxOf[i]!.reduce((s, t, x) => s + (vat[x] ? t : -t), 0);
  const last = amounts.length - 1;
  // Primero el ITBIS y después lo retenido, que se calcula sobre él.
  for (const x of [...lines.keys()].sort((a, b) => Number(vat[b]) - Number(vat[a]))) {
    let left = lines[x]!.amountMinor - taxOf.reduce((s, t) => s + t[x]!, 0);
    for (let i = last; i >= 0 && left !== 0; i -= 1) {
      const room = left > 0 ? (vat[x] ? Math.max(net(i), 0) : left) : vat[x] ? taxOf[i]![x]! : Math.min(taxOf[i]![x]!, Math.max(net(i), 0));
      const step = Math.sign(left) * Math.min(Math.abs(left), room);
      taxOf[i]![x]! += step;
      left -= step;
    }
    taxOf[last]![x]! += left;
  }
  // En partes de pocos centavos el redondeo puede pasarse: lo que no cabe se va a la parte con más sitio.
  for (let i = 0; i <= last; i += 1) {
    while (net(i) < 0) {
      const x = [...lines.keys()].filter((k) => vat[k]).reduce((a, b) => (taxOf[i]![b]! > taxOf[i]![a]! ? b : a));
      const to = amounts.reduce((best, _, j) => (net(j) > net(best) ? j : best), 0);
      const step = Math.min(-net(i), taxOf[i]![x]!, net(to));
      taxOf[i]![x]! -= step;
      taxOf[to]![x]! += step;
    }
  }
  const bases = lines.map((l, x) => (wholeOf[x] === null ? shareOut(l.baseMinor, amounts) : null));
  return amounts.map((_, i) => {
    const vatMinor = taxOf[i]!.reduce((s, t, x) => s + (vat[x] ? t : 0), 0);
    return stored(
      lines
        .map((l, x) => ({ taxId: l.taxId, baseMinor: bases[x]?.[i] ?? (wholeOf[x] === 'vat' ? vatMinor : net(i)), amountMinor: taxOf[i]![x]! }))
        .filter((l) => l.baseMinor > 0 || l.amountMinor > 0),
    );
  });
}

/** ¿Vale ese día? Manda la fecha del movimiento, no la de hoy: lo de junio se anota con la tasa de junio. */
export const inForce = (t: Pick<Tax, 'active' | 'from' | 'to'>, date: IsoDate): boolean =>
  t.active && (t.from === null || date >= t.from) && (t.to === null || date <= t.to);

/**
 * La tasa que ese día hace las veces de `taxId`: ella misma si valía, o la que ocupa su sitio (mismo tipo y mismo orden:
 * así se crean las que sustituyen a otra). null si ese día no había ninguna.
 */
export function taxInForce(rules: TaxRules, taxId: Id, date: IsoDate): Id | null {
  const tax = rules.get(taxId);
  if (tax === undefined) return null;
  if (inForce(tax, date)) return tax.id;
  return [...rules.values()].find((x) => x.kind === tax.kind && x.sortOrder === tax.sortOrder && inForce(x, date))?.id ?? null;
}

/**
 * Lo que se va a guardar con un movimiento: comprueba que cada impuesto valga en ese sentido y esa fecha, y calcula lo
 * que falte. `keep`: los que ya tenía, que se conservan pase lo que pase con la tasa.
 */
export function resolveTaxes(
  input: { amountMinor: Minor; direction: Direction; date: IsoDate; taxes: readonly TaxInput[]; keep?: ReadonlySet<Id> },
  rules: TaxRules,
): TaxAmount[] {
  if (input.taxes.length === 0) return [];
  for (const { taxId } of input.taxes) {
    const rule = rules.get(taxId);
    if (rule === undefined) throw new DomainError('not_found', { entity: 'tax', id: taxId });
    if (rule.appliesTo !== 'both' && rule.appliesTo !== input.direction) throw taxRejected('direction', { taxId });
    if (!inForce(rule, input.date) && input.keep?.has(taxId) !== true) throw taxRejected('inactive', { taxId, from: rule.from, to: rule.to });
  }
  return stored(computeTaxes('total', input.amountMinor, input.taxes, rules).lines);
}

/** Lo que una factura puede separarse de la tasa por redondear cada línea: un 2 %, un peso como mucho. */
const lineRounding = (vat: Minor): Minor => Math.max(1, Math.min(100, Math.trunc(vat / 50)));

/**
 * Las líneas de un movimiento con el ITBIS tal como lo trae la factura, que no siempre es la tasa sobre el total (propina,
 * partes exentas). `vat` da el monto de cada tasa puesta; `amountMinor` es lo que de verdad se pagó, y no cambia: lo
 * retenido se calcula sobre ese ITBIS y la retención de ISR, sobre lo que queda sin él. Lo que se retuvo solo de una parte,
 * o con un monto escrito a mano, se queda como estaba.
 */
export function printedTaxes(amountMinor: Minor, lines: readonly TaxAmount[], vat: ReadonlyMap<Id, Minor>, rules: Pick<ReadonlyMap<Id, Pick<Tax, 'kind' | 'key' | 'rateBp'>>, 'get'>): TaxInput[] {
  const rate = (id: Id) => rules.get(id)?.rateBp ?? 0;
  const isVat = (id: Id) => rules.get(id)?.kind === 'vat';
  const written = [...new Set([...lines.filter((l) => isVat(l.taxId)).map((l) => l.taxId), ...vat.keys()])].flatMap((taxId): TaxAmount[] => {
    const old = lines.find((l) => l.taxId === taxId);
    const amount = vat.get(taxId) ?? old?.amountMinor ?? 0;
    if (rate(taxId) === 0) return old === undefined ? [] : [old];
    return amount === 0 ? [] : [{ taxId, baseMinor: Math.round((amount * 10_000) / rate(taxId)), amountMinor: amount }];
  });
  const total = written.reduce((s, l) => s + l.amountMinor, 0);
  const held = lines.filter((l) => !isVat(l.taxId));
  const isVatHeld = (id: Id) => {
    const rule = rules.get(id);
    return rule !== undefined && isVatWithholding(rule);
  };
  // Sin ITBIS no hay de qué retenerlo: con la factura en cero, esa retención se va con él.
  const before = readBreakdown(amountMinor, lines, rules);
  const whole = (l: TaxAmount) => wholeBase(l, before, rules) !== null;
  const byRate = (l: TaxAmount) => Math.abs(rated(rules.get(l.taxId)!, l.baseMinor) - l.amountMinor) <= 1;
  const vatHeld = held.filter((l) => total > 0 && isVatHeld(l.taxId)).map((l): TaxAmount => {
    const baseMinor = whole(l) ? total : Math.min(l.baseMinor, total);
    return { taxId: l.taxId, baseMinor, amountMinor: byRate(l) ? applyRate(baseMinor, rate(l.taxId)) : Math.min(l.amountMinor, baseMinor) };
  });
  const isr = held.filter((l) => !isVatHeld(l.taxId));
  const follows = (l: TaxAmount) => whole(l) && byRate(l);
  const isrBp = isr.reduce((s, l) => s + (follows(l) ? rate(l.taxId) : 0), 0);
  const fixed = isr.reduce((s, l) => s + (follows(l) ? 0 : l.amountMinor), 0);
  // pagado = neto + ITBIS − ITBIS retenido − lo retenido que no cambia − tasa × neto
  const more = amountMinor - total + fixed + vatHeld.reduce((s, l) => s + l.amountMinor, 0);
  const near = Math.round((more * 10_000) / (10_000 - isrBp));
  const fits = (net: Minor) => net - isr.reduce((s, l) => s + (follows(l) ? applyRateHalfDown(net, rate(l.taxId)) : 0), 0) === more;
  // Al redondear, dos netos pueden dar lo mismo: si el que había vale, no se mueve ni un centavo.
  const net = [before.baseMinor, near, near - 1, near + 1].find(fits) ?? near;
  const isrHeld = isr.map((l): TaxAmount => ({ taxId: l.taxId, baseMinor: whole(l) ? net : l.baseMinor, amountMinor: follows(l) ? applyRateHalfDown(net, rate(l.taxId)) : l.amountMinor }));
  // Un ITBIS redondeado hacia arriba, o línea a línea, pide más base de la que hay: vale la que cabe en lo pagado. Si se separa más que eso, no cabe y se dice al guardar.
  const gross = amountMinor + [...vatHeld, ...isrHeld].reduce((s, l) => s + l.amountMinor, 0);
  const vats = written.map((l): TaxAmount => {
    const room = gross - l.amountMinor;
    return l.baseMinor > room && room > 0 && l.amountMinor - applyRate(room, rate(l.taxId)) <= lineRounding(l.amountMinor) ? { ...l, baseMinor: room } : l;
  });
  return [...vats, ...vatHeld, ...isrHeld];
}
