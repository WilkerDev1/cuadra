// La lógica de la pantalla de Impuestos, sin React y sin cuentas: las cifras las da `cuadra.fiscal`.
import { addDays, isIsoDate, paperDate, shiftMonth, outsideFormats, suggestIncomeType, suggestPurchaseType, type CategoryType, type FileProblem, type Filing, type FiscalDocument, type FiscalFilePreview, type FiscalIssue, type FiscalMonth, type FiscalProfileInput, type FiscalSequence, type Id, type IsoDate, type It1Sheet, type Minor, type MonthObligation, type Obligation, type SheetBox, type StoredFiscalProfile, type Voucher } from '../../core';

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

/**
 * Se le retuvo ISR: en un pago al exterior, el concepto decide la casilla del IR-17. A crédito el ISR va en el pago y no
 * en la factura, así que también vale lo retenido a esa persona en el mes.
 */
export const heldIsr = (m: Pick<FiscalMonth, 'withheld'>, f: Pick<FiscalIssue, 'ref' | 'contact'>): boolean =>
  m.withheld.made.isr.some((l) => l.ref.id === f.ref?.id || (f.contact !== null && l.contact?.id === f.contact.id));

/** Lo que cambia un papel, los impuestos de un movimiento, el 608 o el IT-1: en un periodo cerrado ya no se puede. */
const LOCKS: ReadonlySet<Fix['fix']['do']> = new Set(['add_voucher', 'edit_number', 'set_modifies', 'vat_to_cost', 'confirm_estimate', 'set_withholding_box', 'voucher_data', 'edit_tax', 'void_unused', 'card_withheld']);
export const locksWhenClosed = (action: Fix['fix']['do']): boolean => LOCKS.has(action);
/** Lo escrito en el papel no cabe en lo que se pagó. El ITBIS es de este movimiento; la propina y lo demás, del papel entero. */
export function paperOver(own: { amountMinor: Minor; vatMinor: Minor }, extrasMinor: Minor, others: { amountMinor: Minor; vatMinor: Minor } | null): boolean {
  return own.vatMinor > own.amountMinor || (others !== null && own.vatMinor + others.vatMinor + extrasMinor > own.amountMinor + others.amountMinor);
}
/** El primer mes declarado ya está cerrado: ni él ni el saldo con el que se empieza se cambian. */
export const sinceClosed = (since: string | null | undefined, closedThrough: IsoDate | null): boolean => since != null && closedThrough !== null && closedThrough >= `${since}-01`;

/** Por qué no se escribe la hoja de un comprobante: la fecha de su movimiento o, si no, el mes en que se informa. */
export function paperLock(txDate: IsoDate, paper: Pick<Voucher, 'docDate' | 'reportMonth'>, closedThrough: IsoDate | null): 'movement' | 'paper' | null {
  if (closedThrough === null) return null;
  if (txDate <= closedThrough) return 'movement';
  return paperDate(paper.docDate, paper.reportMonth) <= closedThrough ? 'paper' : null;
}

/** Volver a marcar empieza por lo que se declaró. Si se dijo que no tocaba, no se declaró nada. */
export function markStart(filing: Filing | undefined, bookCreditMinor: Minor, today: IsoDate): { date: IsoDate; reference: string; creditMinor: Minor } {
  if (filing === undefined || filing.status === 'not_applicable') return { date: today, reference: '', creditMinor: bookCreditMinor };
  return { date: filing.filedAt, reference: filing.reference, creditMinor: filing.figures?.['newCreditMinor'] ?? bookCreditMinor };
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

export type PaidColumn = keyof It1Sheet['paid'];
const COLUMNS: readonly PaidColumn[] = ['local', 'services', 'imports'];
const PAID = { '22': 'local', '23': 'services', '24': 'imports' } as const;
/** Del 45 al 56 del Anexo A, lo pagado en compras: cada casilla tiene sus tres columnas. */
export const isPaidBox = (box: string): boolean => box.startsWith('A') && num(box) >= 45;

/** La casilla, por su número. La del pagado, sumando sus columnas. */
export function it1Box(sheet: Pick<It1Sheet, 'annex' | 'boxes' | 'paid'>, id: string): SheetBox | undefined {
  if (!isPaidBox(id)) return (id.startsWith('A') ? sheet.annex : sheet.boxes).find((b) => b.box === id);
  const found = COLUMNS.flatMap((c) => sheet.paid[c].filter((b) => b.box === id));
  if (found.length === 0) return undefined;
  return { ...found[0]!, amountMinor: found.reduce((n, b) => n + b.amountMinor, 0), ids: [...new Set(found.flatMap((b) => b.ids))], confirmed: found.every((b) => b.confirmed) };
}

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
  const roots = isPaidBox(box) ? COLUMNS.map((c) => sheet.paid[c]) : [box.startsWith('A') ? sheet.annex : sheet.boxes];
  for (const list of roots) walk(list, box, new Set());
  return out;
}
export const cited = (documents: readonly FiscalDocument[], ids: ReadonlySet<string>): FiscalDocument[] => documents.filter((d) => d.ids.some((id) => ids.has(id)));

// ── Qué se escribe ───────────────────────────────────────────────────────────────────

/** hand: se escribe. form: la calcula el formulario. sent: la trae de un formato de envío ya subido. */
export type Filled = 'hand' | 'form' | 'sent';

/** Del instructivo y la hoja de la DGII (docs/FISCAL.md). Lo que no está aquí lo calcula el formulario. */
const TYPED: ReadonlySet<string> = new Set([
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 25, 27, 28, 29, 30, 31, 43, 45, 46, 47, 49, 50, 51, 53, 54].map((n) => `A${n}`),
  ...[2, 3, 4, 5, 8, 11, 12, 13, 14, 15, 28, 29, 31, 32, 37, 39, 40, 42, 43, 44, 45, 47, 48, 61, 66].map(String),
]);
export function it1Filled(box: string, sent607: boolean): Filled {
  if (box === 'A44' || (sent607 && /^A[1-8]$/.test(box))) return 'sent';
  return TYPED.has(box) ? 'hand' : 'form';
}
/** Quien factura en papel y sube su 607 no escribe del 1 al 8 del Anexo A. Sin saberlo, se escriben. */
export const from607 = (p: Pick<StoredFiscalProfile, 'billing' | 'unknown'> | null): boolean => p !== null && p.billing === 'paper' && p.unknown?.includes('billing') !== true;
/** Del 1 al 10 del Anexo A se escribe también cuántos comprobantes son. */
export const it1Count = (b: Pick<SheetBox, 'box' | 'ids'>): number | null => (/^A([1-9]|10)$/.test(b.box) ? b.ids.length : null);

/** Del IR-17 se escriben los conceptos y, de la liquidación, lo compensable, lo pagado a cuenta, el saldo y los cargos. */
const IR17_TYPED: readonly number[] = [5, 6, 7, 10, 11];
export const ir17Filled = (boxes: readonly SheetBox[], b: SheetBox): Filled => (b.from === 'entries' || IR17_TYPED.includes(ir17Total(boxes, b.box)) ? 'hand' : 'form');

/** Las partes del IT-1 en el orden del formulario, solo con lo que lleva algo. */
export type PartRow = SheetBox & { column?: PaidColumn };
export interface SheetPart {
  id: 'sales' | 'how' | 'kind' | 'withheld' | 'info' | 'paid' | 'income' | 'settle' | 'others' | 'total';
  rows: PartRow[];
  /** La casilla 54 del Anexo A, en puntos básicos, cuando hay que escribirla. */
  coefficientBp: number | null;
}
const between = (list: readonly SheetBox[], from: number, to: number) => list.filter((b) => num(b.box) >= from && num(b.box) <= to);
export function it1Parts(sheet: Pick<It1Sheet, 'annex' | 'boxes' | 'paid' | 'proportionBp'>, all: boolean): SheetPart[] {
  const paid = COLUMNS.flatMap((column) => sheet.paid[column].map((b): PartRow => ({ ...b, column })));
  // Se declara con ventas gravadas y exentas a la vez, o con ITBIS en proporcionalidad.
  const bp = sheet.proportionBp;
  const asksBp = bp !== null && (all || (bp > 0 && bp < 10_000) || paid.some((b) => b.box === 'A53' && b.amountMinor !== 0));
  const parts: Array<[SheetPart['id'], PartRow[]]> = [
    ['sales', between(sheet.annex, 1, 11)],
    ['how', between(sheet.annex, 12, 19)],
    ['kind', between(sheet.annex, 20, 26)],
    ['withheld', between(sheet.annex, 27, 33)],
    ['info', between(sheet.annex, 43, 44)],
    ['paid', paid],
    ['income', between(sheet.boxes, 1, 15)],
    ['settle', between(sheet.boxes, 16, 38)],
    ['others', between(sheet.boxes, 39, 67)],
    ['total', between(sheet.boxes, 68, 68)],
  ];
  return parts
    // La hoja las calcula en el orden en que las necesita; el formulario las lleva por su número.
    .map(([id, rows]) => ({ id, rows: (all ? rows : rows.filter((b) => b.amountMinor !== 0 || b.box === '68')).toSorted((a, b) => num(a.box) - num(b.box)), coefficientBp: id === 'paid' && asksBp ? bp : null }))
    .filter((p) => p.rows.length > 0 || p.coefficientBp !== null);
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
