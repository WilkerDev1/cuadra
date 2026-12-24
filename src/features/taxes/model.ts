// La lógica de la pantalla de Impuestos, sin React y sin cuentas: las cifras las da `cuadra.fiscal`.
import { addDays, isIsoDate, shiftMonth, outsideFormats, suggestIncomeType, suggestPurchaseType, type CategoryType, type FileProblem, type FiscalDocument, type FiscalFilePreview, type FiscalIssue, type FiscalMonth, type FiscalProfileInput, type FiscalSequence, type Id, type IsoDate, type It1Sheet, type Minor, type MonthObligation, type Obligation, type SheetBox } from '../../core';

// ── El mes ───────────────────────────────────────────────────────────────────────────

/** Qué mes enseñar dentro de un periodo de Análisis. */
export function monthIn({ from, to }: { from: IsoDate | null; to: IsoDate }, start: string | undefined, today: IsoDate): string | undefined {
  const [first, last] = [from?.slice(0, 7) ?? '', to.slice(0, 7)];
  if (first === last) return last;
  if (start === undefined) return undefined;
  if (start >= first && start <= last) return start;
  return last < today.slice(0, 7) ? last : today.slice(0, 7);
}

export const FORMS = ['606', '607', '608', '609', 'it1', 'ir17'] as const;
export type FormId = (typeof FORMS)[number];
export const isForm = (key: string | undefined): key is FormId => (FORMS as readonly string[]).includes(key ?? '');
/** Los que se bajan. Las otras dos hojas se escriben a mano en la Oficina Virtual. */
export const isFileForm = (key: FormId): key is '606' | '607' | '608' | '609' => key !== 'it1' && key !== 'ir17';

// ── Lo que se presenta ───────────────────────────────────────────────────────────────

/** Lo que vence el mismo día. Sin día confirmado, lo del mismo mes. */
export interface DueGroup<T extends Obligation = MonthObligation> {
  key: string;
  date: IsoDate;
  confirmed: boolean;
  items: T[];
}
export function dueGroups<T extends Obligation>(list: readonly T[]): DueGroup<T>[] {
  const out = new Map<string, DueGroup<T>>();
  // Lo que no tiene día va detrás de lo que sí lo tiene, en su mes.
  const order = (o: Obligation) => (o.confirmed ? o.dueDate : `${o.dueDate.slice(0, 7)}-99`);
  for (const o of list.toSorted((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))) {
    const key = o.confirmed ? o.dueDate : o.dueDate.slice(0, 7);
    const group = out.get(key);
    if (group === undefined) out.set(key, { key, date: o.dueDate, confirmed: o.confirmed, items: [o] });
    else group.items.push(o);
  }
  return [...out.values()];
}
/** Nada que declarar. El consumo del 607 no va en su archivo, pero se declara. */
export const isEmpty = (o: Pick<MonthObligation, 'figures'>): boolean => o.figures?.['count'] === 0 && (o.figures['consumers'] ?? 0) === 0;
/** Sin nada este mes, esa hoja ni se presenta. */
export const skipsMonth = (o: Pick<MonthObligation, 'figures' | 'whenEmpty'>): boolean => isEmpty(o) && o.whenEmpty === 'skip';

export const toFile = (m: FiscalMonth): MonthObligation[] => m.obligations.filter((o) => o.state !== 'filed');
export const filed = (m: FiscalMonth): MonthObligation[] => m.obligations.filter((o) => o.state === 'filed');

// ── La cifra ─────────────────────────────────────────────────────────────────────────

export type AccountLine = 'charged' | 'advanced' | 'withheld' | 'carried' | 'made';
export interface MonthAccount {
  /** pay: hay que pagar. credit: queda a favor. */
  kind: 'pay' | 'credit';
  minor: Minor;
  /** Lo que se paga es solo lo retenido a otros, y además queda esto a favor. */
  alsoCreditMinor: Minor;
  lines: Array<{ id: AccountLine; minor: Minor }>;
}
/** De dónde sale lo que se paga con el IT-1, línea a línea y con su signo. */
export function accountOf({ vat }: FiscalMonth): MonthAccount {
  const credit = vat.newCreditMinor > 0;
  const lines: MonthAccount['lines'] = [
    { id: 'charged', minor: vat.chargedMinor },
    { id: 'advanced', minor: -vat.advancedMinor },
    { id: 'withheld', minor: -vat.withheldMinor },
    { id: 'carried', minor: -vat.carried.amountMinor },
    // Con saldo a favor, lo retenido a otros se paga aparte: no entra en esa cuenta.
    { id: 'made', minor: credit ? 0 : vat.withholdingToPayMinor },
  ];
  const kept = lines.filter((l) => l.minor !== 0 || l.id === 'charged' || l.id === 'advanced');
  if (vat.totalMinor === 0 && credit) return { kind: 'credit', minor: vat.newCreditMinor, alsoCreditMinor: 0, lines: kept };
  return { kind: 'pay', minor: vat.totalMinor, alsoCreditMinor: vat.newCreditMinor, lines: kept };
}

/** Cómo se llama lo retenido de un lado: dice de qué impuesto es, para no confundirlo con la línea de ITBIS de la cifra. */
export function withheldLabel(side: 'made' | 'suffered', { vatMinor, isrMinor }: { vatMinor: Minor; isrMinor: Minor }): string {
  if (vatMinor === 0 && isrMinor === 0) return `taxes.withheld.${side}`;
  return `taxes.withheld.${side}.${isrMinor === 0 ? 'vat' : vatMinor === 0 ? 'isr' : 'both'}`;
}

// ── Lo que falta ─────────────────────────────────────────────────────────────────────

/** Sin mi RNC no sale ningún archivo: es de la persona y no de un movimiento, así que no viene en `issues`. */
export interface OwnTaxId {
  code: 'own_tax_id';
  fix: { do: 'own_tax_id' };
}
export type Fix = FiscalIssue | OwnTaxId;
const OWN: OwnTaxId = { code: 'own_tax_id', fix: { do: 'own_tax_id' } };

/**
 * Se arreglan de uno en uno. Lo que cambió después de presentar no es un dato que falte: se ve en su formulario.
 * Primero lo que arregla más de una vez: mi RNC y el tipo de gasto de una categoría.
 */
export function fixesOf(m: Pick<FiscalMonth, 'issues' | 'profile' | 'obligations'>): Fix[] {
  const list = m.issues.filter((i) => i.fix.do !== 'refile');
  const own = m.profile !== null && m.profile.taxId === null && m.obligations.some((o) => isForm(o.key) && isFileForm(o.key));
  return [...(own ? [OWN] : []), ...list.filter((i) => i.code === 'untyped'), ...list.filter((i) => i.code !== 'untyped')];
}
/**
 * De cuál se habla: el movimiento como se anotó o, sin concepto, la persona o el número. `who` es la persona cuando el
 * nombre no la dice ya. `null`: es algo tuyo y no de un papel.
 */
export function subjectOf(f: Fix): { name: string | null; who: string | null; totalMinor: Minor | null } {
  if (!('data' in f)) return { name: null, who: null, totalMinor: null };
  const { from, to, number } = f.data;
  // Un hueco en tu numeración no tiene movimiento: son los números.
  if (f.code === 'own_gap') return { name: from === to ? String(from) : `${from} – ${to}`, who: null, totalMinor: null };
  if (f.code === 'card_withheld' || f.code === 'it1_check') return { name: null, who: null, totalMinor: null };
  const contact = f.contact?.name ?? null;
  const name = f.description !== '' ? f.description : (contact ?? (typeof number === 'string' && number !== '' ? number : null));
  return { name, who: contact !== null && name !== null && !name.includes(contact) ? contact : null, totalMinor: f.totalMinor === 0 ? null : f.totalMinor };
}
/** Varios datos en una línea. El punto va pegado a lo de antes: nunca abre renglón. */
export const dots = (parts: ReadonlyArray<string | null | false | undefined>): string => parts.filter(Boolean).join('\u00a0· ');
/** El concepto sin el nombre de la persona, que ya va de título: «Cobro de factura — Cooperativa» → «Cobro de factura». */
export function without(description: string, name: string): string {
  return name === '' ? description : description.replace(name, '').replace(/^[\s—–·:-]+|[\s—–·:-]+$/g, '');
}
/** Las primeras que se enseñan y cuántas quedan. Nunca «y 1 más»: en su sitio cabe esa. */
export function firstFixes(list: readonly Fix[], most = 3): { shown: Fix[]; more: number } {
  const shown = list.slice(0, list.length === most + 1 ? list.length : most);
  return { shown, more: list.length - shown.length };
}
export function fixKey(f: Fix): string {
  if (!('data' in f)) return f.code;
  return `${f.code}:${f.fix.do === 'set_type' ? f.fix.optionId : (f.voucherId ?? f.ref?.id ?? '')}:${String(f.data['from'] ?? f.data['check'] ?? '')}`;
}
/** De qué movimiento es: con eso se cuenta el avance y se encadena lo que queda del mismo. */
export const paperOf = (f: Fix): string => ('data' in f && f.fix.do !== 'set_type' ? (f.ref?.id ?? f.voucherId ?? fixKey(f)) : fixKey(f));
/**
 * El que toca: el que se pidió, si sigue ahí; si no, el que se estaba mirando (`here`), o lo que le quede a su movimiento,
 * y si no, el primero que no se haya dejado para luego.
 */
export function currentFix(list: readonly Fix[], skipped: ReadonlySet<string>, asked: string | null, here?: { key: string | null; paper: string | null }): Fix | null {
  const open = list.filter((f) => !skipped.has(fixKey(f)));
  return open.find((f) => fixKey(f) === asked) ?? open.find((f) => fixKey(f) === here?.key) ?? open.find((f) => paperOf(f) === here?.paper) ?? open[0] ?? null;
}

/** Los comprobantes que esa nota puede estar corrigiendo: los de la misma persona, del mismo lado y no posteriores. */
export function correctable(docs: readonly FiscalDocument[], note: Pick<FiscalIssue, 'ref' | 'contact' | 'date'>): FiscalDocument[] {
  const side = docs.find((d) => d.ref.id === note.ref?.id)?.side;
  return docs.filter((d) => note.contact !== null && d.contact?.id === note.contact.id && d.side === side && d.ref.id !== note.ref?.id && d.date <= note.date && d.number !== null && !/^[BE](04|34)/.test(d.number)).toSorted((a, b) => b.date.localeCompare(a.date));
}

// ── De una casilla a sus movimientos ─────────────────────────────────────────────────

export type Measure = 'baseMinor' | 'vatMinor' | 'vatWithheldMinor' | 'isrWithheldMinor' | 'totalMinor';
const num = (box: string) => Number(box.replace('A', ''));
/** Qué suma de cada documento la casilla del IT-1. */
export function it1Measure(box: string): Measure {
  const n = num(box);
  if (box.startsWith('A')) return n >= 45 ? 'vatMinor' : n >= 27 && n <= 33 ? 'vatWithheldMinor' : n >= 12 && n <= 19 ? 'totalMinor' : 'baseMinor';
  return n === 30 || n >= 50 ? 'vatWithheldMinor' : n >= 16 && n <= 38 ? 'vatMinor' : 'baseMinor';
}

/** Casillas que salen de otras y no de documentos: se explican con las que las forman. */
export function isBalance(form: 'it1' | 'ir17', { box, from }: Pick<SheetBox, 'box' | 'from'>): boolean {
  if (form === 'ir17') return from !== 'entries';
  return !box.startsWith('A') && ((num(box) >= 26 && num(box) <= 29) || (num(box) >= 31 && num(box) <= 38) || num(box) >= 61);
}
/** Los totales del IR-17 cambian de número según el año del formulario y van siempre en el mismo orden. */
export function ir17Total(boxes: readonly SheetBox[], box: string): number {
  return num(box) - Math.min(...boxes.filter((b) => b.from !== 'entries').map((b) => num(b.box)));
}
/** Una nota de crédito resta. */
export const signed = (d: FiscalDocument, measure: Measure): Minor => (/^[BE](04|34)/.test(d.number ?? '') ? -d[measure] : d[measure]);

const PAID = { '22': 'local', '23': 'services', '24': 'imports' } as const;
/** Los `ids` que hay detrás de una casilla del IT-1, bajando por las casillas de las que sale. */
export function it1Ids(sheet: Pick<It1Sheet, 'annex' | 'boxes' | 'paid'>, box: string): Set<string> {
  const out = new Set<string>();
  const walk = (list: readonly SheetBox[], id: string, seen: ReadonlySet<string>) => {
    const found = list.find((b) => b.box === id);
    if (found === undefined || seen.has(id)) return;
    for (const x of found.ids) out.add(x);
    const column = PAID[id as keyof typeof PAID];
    const next = new Set([...seen, id]);
    for (const part of found.of) {
      if (column !== undefined) walk(sheet.paid[column], part, new Set());
      else walk(list.some((b) => b.box === part) ? list : sheet.annex, part, next);
    }
  };
  walk(box.startsWith('A') ? sheet.annex : sheet.boxes, box, new Set());
  return out;
}
export const cited = (documents: readonly FiscalDocument[], ids: ReadonlySet<string>): FiscalDocument[] => documents.filter((d) => d.ids.some((id) => ids.has(id)));

/** Las partes del IT-1 en el orden del formulario, solo con lo que hay que escribir. */
export interface SheetPart {
  id: 'sales' | 'how' | 'kind' | 'withheld' | 'advance' | 'income' | 'settle' | 'others' | 'total';
  rows: SheetBox[];
}
const between = (list: readonly SheetBox[], from: number, to: number) => list.filter((b) => num(b.box) >= from && num(b.box) <= to);
export function it1Parts(sheet: Pick<It1Sheet, 'annex' | 'boxes' | 'paid'>, all: boolean): SheetPart[] {
  const parts: SheetPart[] = [
    { id: 'sales', rows: between(sheet.annex, 1, 11) },
    { id: 'how', rows: between(sheet.annex, 12, 19) },
    { id: 'kind', rows: between(sheet.annex, 20, 26) },
    { id: 'withheld', rows: between(sheet.annex, 27, 33) },
    { id: 'income', rows: between(sheet.boxes, 1, 15) },
    { id: 'settle', rows: between(sheet.boxes, 16, 38) },
    { id: 'others', rows: between(sheet.boxes, 39, 67) },
    { id: 'total', rows: between(sheet.boxes, 68, 68) },
  ];
  // La hoja las calcula en el orden en que las necesita; el formulario las lleva por su número.
  return parts.map((p) => ({ ...p, rows: (all ? p.rows : p.rows.filter((b) => b.amountMinor !== 0 || b.box === '68')).toSorted((a, b) => num(a.box) - num(b.box)) })).filter((p) => p.rows.length > 0);
}

/** Lo que se pega en la casilla de la Oficina Virtual: sin moneda y sin miles. */
export const boxText = (minor: Minor): string => `${minor < 0 ? '-' : ''}${Math.floor(Math.abs(minor) / 100)}.${String(Math.abs(minor) % 100).padStart(2, '0')}`;

// ── Los datos fiscales ───────────────────────────────────────────────────────────────

export const WHO = ['company', 'natural', 'rst', 'unsure'] as const;
export type Who = (typeof WHO)[number];
export const isWho = (v: string | null): v is Who => (WHO as readonly string[]).includes(v ?? '');
/** Lo que ya se sabe solo con tocar una pieza. */
export function startOf(who: Who): FiscalProfileInput {
  switch (who) {
    case 'company': return { person: 'company', regime: 'ordinary', vatPayer: true };
    case 'natural': return { person: 'natural', regime: 'ordinary', vatPayer: true };
    case 'rst': return { person: 'natural', regime: 'rst_income' };
    case 'unsure': return { person: 'unknown', regime: 'unknown' };
  }
}

/** Lo que se pegó no es un número: es el enlace del QR o el XML entero. */
export const looksLikeEcf = (text: string): boolean => /^\s*(\uFEFF?<|https?:\/\/)/i.test(text);

/** Los meses que se ofrecen como primero que se declara: cinco años hacia atrás desde este, más el que ya esté puesto. */
export function sinceMonths(now: string, chosen: string | null): string[] {
  const months = Array.from({ length: 61 }, (_, i) => shiftMonth(now, -i));
  return chosen === null || months.includes(chosen) ? months : [...months, chosen].toSorted().reverse();
}

/** «2026-12» → el primero de ese mes, para los formatos de fecha. */
export const firstOf = (month: string): IsoDate => (isIsoDate(`${month}-01`) ? `${month}-01` : '2000-01-01');

// ── El archivo ───────────────────────────────────────────────────────────────────────

export interface Blocker {
  code: FileProblem['code'];
  count: number;
  /** El primero, para abrirlo. */
  ref: FileProblem['ref'];
}
/** Por qué no sale el archivo, junto lo repetido. Si sale, lo que conviene mirar antes de subirlo. */
export function whyBlocked(p: Pick<FiscalFilePreview, 'text' | 'problems'>): Blocker[] {
  const want = p.text === null ? 'blocks' : 'warns';
  const out = new Map<Blocker['code'], Blocker>();
  for (const x of p.problems) {
    if (x.severity !== want) continue;
    const found = out.get(x.code);
    if (found === undefined) out.set(x.code, { code: x.code, count: 1, ref: x.ref });
    else found.count += 1;
  }
  return [...out.values()];
}
/** «20261105» → «2026-11-05». */
export const fileDate = (text: string): IsoDate => text.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');

// ── Tipos por categoría ──────────────────────────────────────────────────────────────

export type Side = 'purchase' | 'income';
export const sidesOf = (c: Pick<CategoryType, 'appliesTo'>): Side[] => (c.appliesTo === 'both' ? ['purchase', 'income'] : c.appliesTo === 'in' ? ['income'] : ['purchase']);
export const typeOf = (c: CategoryType, side: Side): number | null => (side === 'purchase' ? c.purchaseType : c.incomeType);
/**
 * Las categorías de cada formato, una por lado. Las que por su nombre no son compra ni venta (nómina, impuestos) no
 * salen, salvo que ya tengan un tipo puesto. La pantalla de tipos y la cuenta de Ajustes leen de aquí.
 */
export function typeRows(list: readonly CategoryType[]): Array<{ c: CategoryType; side: Side }> {
  return list.filter((c) => c.active).flatMap((c) => sidesOf(c).filter((side) => typeOf(c, side) !== null || !outsideFormats(c.label)).map((side) => ({ c, side })));
}
/** Las que no tienen tipo y cuyo nombre lo dice. */
export function proposals(list: readonly CategoryType[]): Array<{ optionId: Id; side: Side; type: number }> {
  return list.flatMap((c) =>
    sidesOf(c).flatMap((side) => {
      const type = typeOf(c, side) !== null ? null : side === 'purchase' ? suggestPurchaseType(c.label) : suggestIncomeType(c.label);
      return type === null ? [] : [{ optionId: c.optionId, side, type }];
    }),
  );
}

// ── Mis comprobantes ─────────────────────────────────────────────────────────────────

/** «B0100000120», «120» o «00000120» → 120. */
export function rangeNumber(text: string): number | null {
  const digits = text.trim().toUpperCase().replace(/^[BE]\d{2}(?=\d)/, '').replace(/[\s.\-]/g, '');
  return /^\d{1,10}$/.test(digits) && Number(digits) > 0 ? Number(digits) : null;
}
const SOON_DAYS = 45;
/** Conviene pedir otros: quedan menos de la décima parte, o vencen pronto. */
export function sequenceTone(s: Pick<FiscalSequence, 'state' | 'remaining' | 'from' | 'to' | 'expiresOn'>, today: IsoDate): 'ok' | 'warn' | 'off' {
  if (s.state !== 'active') return 'off';
  return s.remaining * 10 <= s.to - s.from + 1 || (s.expiresOn !== null && s.expiresOn <= addDays(today, SOON_DAYS)) ? 'warn' : 'ok';
}
