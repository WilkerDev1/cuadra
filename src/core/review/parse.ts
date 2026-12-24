// El archivo llega por WhatsApp: se lee como si lo hubiera escrito alguien con mala intención. Aquí se mira la forma
// (tipos, tamaños, ids, repetidos) y se vuelve a armar solo con lo conocido. Si cada valor vale en este libro lo
// deciden después las mismas comprobaciones que al anotar a mano.
import { DomainError } from '../errors';
import { isIsoDate } from '../dates';
import { isUuidV7 } from '../ids';
import { Money } from '../money';
import { CLASS_DIGIT, isLedgerCode } from '../books/catalog';
import type { ContactKind, FieldValue, Id, LedgerClass, TaxAmount, TaxIdKind } from '../types';
import type { TransferDraft, TxDraft } from '../services/transactions';
import { charLength, isStorableDate, MAX_DESCRIPTION_LENGTH, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from '../services/validation';
import { SHEET_KEYS, type OptionSheet, type ReviewEntryLine, type ReviewFile, type ReviewOp, type ReviewOption, type ReviewQuestion, type ReviewTax } from './types';

export const REVIEW_FORMAT = 'cuadra-review';
export const REVIEW_VERSION = 2;
/** Más que esto no es la revisión de un mes. */
export const MAX_OPS = 50_000;
export const MAX_QUESTIONS = 1_000;
export const MAX_QUESTION_LENGTH = 500;
export const MAX_ANSWER_LENGTH = 2_000;
const MAX_ITEMS = 1_000;
const MAX_OPTIONS = 5_000;
const MAX_FIELDS_PER_OP = 100;
const MAX_ENTRY_LINES = 200;
const MAX_TAXES = 200;
const MAX_TAXES_PER_OP = 20;
const CONTACT_KINDS: readonly unknown[] = ['customer', 'supplier', 'both', 'other'] satisfies ContactKind[];
const TAX_ID_KINDS: readonly unknown[] = ['rnc', 'cedula', 'passport', 'other'] satisfies TaxIdKind[];

const invalid = (reason: string, extra: Record<string, unknown> = {}) => new DomainError('review_invalid', { reason, ...extra });

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function check(ok: boolean, reason: string): asserts ok {
  if (!ok) throw invalid(reason);
}

const isId = (x: unknown): x is Id => typeof x === 'string' && isUuidV7(x);
const isSeal = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{32}$/.test(x);
const isTimestamp = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(x) && !Number.isNaN(Date.parse(x));

function id(x: unknown, reason: string): Id {
  check(isId(x), reason);
  return x;
}
function text(x: unknown, max: number, reason: string): string {
  check(typeof x === 'string' && x.length <= max * 4, reason);
  // Fuera caracteres de control (salvo salto de línea y tabulador) y marcas que invierten lo que se lee.
  const clean = x.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
  check(charLength(clean) <= max, reason);
  return clean;
}
function list(x: unknown, max: number, reason: string): unknown[] {
  check(Array.isArray(x) && x.length <= max, reason);
  return x;
}

function fieldValue(x: unknown): FieldValue {
  check(isObj(x), 'value');
  const v = x['value'];
  switch (x['type']) {
    case 'text':
      return { type: 'text', value: text(v, MAX_NOTES_LENGTH, 'value') };
    case 'number':
      check(typeof v === 'number' && Number.isFinite(v), 'value');
      return { type: 'number', value: v };
    case 'date':
      check(isStorableDate(v), 'value');
      return { type: 'date', value: v };
    case 'bool':
      check(typeof v === 'boolean', 'value');
      return { type: 'bool', value: v };
    case 'list':
      return { type: 'list', optionId: id(x['optionId'], 'value') };
    default:
      throw invalid('value');
  }
}

/** Entradas propias de un objeto con ids por clave ('__proto__' no es un id). */
function byId(x: unknown, reason: string): Array<[Id, unknown]> {
  check(isObj(x), reason);
  const entries = Object.entries(x);
  check(entries.length <= MAX_FIELDS_PER_OP, reason);
  return entries.map(([k, v]) => [id(k, reason), v]);
}

function taxesOf(x: unknown, reason: string): TaxAmount[] {
  const taxes = list(x, MAX_TAXES_PER_OP, reason).map((t): TaxAmount => {
    check(isObj(t), reason);
    const { baseMinor, amountMinor } = t;
    check(Money.isValidAmount(baseMinor) && Money.isValidAmount(amountMinor), reason);
    return { taxId: id(t['taxId'], reason), baseMinor, amountMinor };
  });
  unique(taxes.map((t) => t.taxId), reason);
  return taxes;
}

function draftOf(x: unknown): TxDraft | TransferDraft {
  check(isObj(x), 'draft');
  const amountMinor = x['amountMinor'];
  const date = x['date'];
  check(Money.isValidAmount(amountMinor) && isStorableDate(date), 'draft');
  const description = text(x['description'], MAX_DESCRIPTION_LENGTH, 'draft');
  check(description.trim() !== '', 'draft');
  const common = {
    amountMinor,
    date,
    description,
    notes: text(x['notes'] ?? '', MAX_NOTES_LENGTH, 'draft'),
    values: Object.fromEntries(byId(x['values'] ?? {}, 'draft').map(([k, v]) => [k, fieldValue(v)])),
  };
  if (x['fromAccountId'] !== undefined) {
    return { fromAccountId: id(x['fromAccountId'], 'draft'), toAccountId: id(x['toAccountId'], 'draft'), ...common };
  }
  const kind = x['kind'];
  check(kind === 'income' || kind === 'expense', 'draft');
  const taxes = x['taxes'] === undefined ? [] : taxesOf(x['taxes'], 'draft');
  return { accountId: id(x['accountId'], 'draft'), kind, ...common, ...(taxes.length === 0 ? {} : { taxes }) };
}

/** Los ids del catálogo que propone Cuadra salen de una clave y no son uuidv7 (books/chart.stableId). */
const isLedgerId = (x: unknown): x is Id => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[78][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);

function entryLineOf(x: unknown): ReviewEntryLine {
  check(isObj(x), 'entry');
  const { ledgerAccountId, code, class: cls, debitMinor, creditMinor } = x;
  check(isLedgerId(ledgerAccountId) && isLedgerCode(code) && typeof cls === 'string' && Object.hasOwn(CLASS_DIGIT, cls), 'entry');
  check(code.startsWith(CLASS_DIGIT[cls as LedgerClass]), 'entry');
  check(Number.isSafeInteger(debitMinor) && Number.isSafeInteger(creditMinor) && (debitMinor === 0) !== (creditMinor === 0), 'entry');
  check(Money.isValidAmount(debitMinor === 0 ? creditMinor : debitMinor), 'entry');
  const name = text(x['name'], MAX_LABEL_LENGTH, 'entry').trim();
  check(name !== '', 'entry');
  return { ledgerAccountId, code, name, class: cls as LedgerClass, debitMinor: debitMinor as number, creditMinor: creditMinor as number, note: text(x['note'] ?? '', MAX_NOTES_LENGTH, 'entry').trim() };
}

/** Un nombre, una ficha o los datos sueltos que traiga. Si el RNC es de verdad lo mira quien la guarda. */
function sheetOf(x: unknown): Partial<OptionSheet> {
  check(isObj(x), 'sheet');
  const out: Partial<OptionSheet> = {};
  for (const key of SHEET_KEYS) {
    const v = x[key];
    if (v === undefined) continue;
    if (key === 'label') {
      out.label = text(v, MAX_LABEL_LENGTH, 'sheet').trim();
      check(out.label !== '', 'sheet');
    } else if (key === 'kind') {
      check(CONTACT_KINDS.includes(v), 'sheet');
      out.kind = v as ContactKind;
    } else if (key === 'taxId') {
      if (v === null) out.taxId = null;
      else {
        check(isObj(v) && TAX_ID_KINDS.includes(v['kind']), 'sheet');
        out.taxId = { kind: v['kind'] as TaxIdKind, value: text(v['value'], MAX_LABEL_LENGTH, 'sheet').trim() };
        check(out.taxId.value !== '', 'sheet');
      }
    } else if (key === 'creditDays') {
      check(v === null || (Number.isSafeInteger(v) && (v as number) >= 0), 'sheet');
      out.creditDays = v as number | null;
    } else if (key === 'creditLimitMinor') {
      check(v === null || Money.isValidAmount(v), 'sheet');
      out.creditLimitMinor = v;
    } else out[key] = text(v, key === 'phone' ? MAX_LABEL_LENGTH : key === 'notes' ? MAX_NOTES_LENGTH : MAX_DESCRIPTION_LENGTH, 'sheet').trim();
  }
  return out;
}

function opOf(x: unknown): ReviewOp {
  check(isObj(x), 'op');
  if (x['op'] === 'option') {
    const [set, was] = [sheetOf(x['set']), sheetOf(x['was'])];
    const keys = Object.keys(set);
    check(keys.length > 0 && JSON.stringify(keys) === JSON.stringify(Object.keys(was)), 'sheet');
    return { op: 'option', optionId: id(x['optionId'], 'op'), set, was };
  }
  if (x['op'] === 'journal') {
    const memo = text(x['memo'], MAX_NOTES_LENGTH, 'entry').trim();
    const date = x['date'];
    check(memo !== '' && isStorableDate(date), 'entry');
    return { op: 'journal', id: id(x['id'], 'entry'), date, memo, lines: list(x['lines'], MAX_ENTRY_LINES, 'entry').map(entryLineOf) };
  }
  if (x['op'] === 'add') {
    const draft = draftOf(x['draft']);
    const own = id(x['id'], 'op');
    if (!('fromAccountId' in draft)) return { op: 'add', id: own, draft };
    const otherId = id(x['otherId'], 'op');
    check(otherId !== own, 'op');
    return { op: 'add', id: own, otherId, draft };
  }
  const transactionId = id(x['transactionId'], 'op');
  const seal = x['seal'];
  check(isSeal(seal), 'op');
  switch (x['op']) {
    case 'classify': {
      const values = Object.fromEntries(byId(x['values'], 'op').map(([k, v]) => [k, v === null ? null : fieldValue(v)]));
      check(Object.keys(values).length > 0, 'op');
      return { op: 'classify', transactionId, seal, values };
    }
    case 'note': {
      const description = x['description'] === undefined ? undefined : text(x['description'], MAX_DESCRIPTION_LENGTH, 'op').trim();
      const notes = x['notes'] === undefined ? undefined : text(x['notes'], MAX_NOTES_LENGTH, 'op').trim();
      check(description !== '' && (description !== undefined || notes !== undefined), 'op');
      return { op: 'note', transactionId, seal, ...(description === undefined ? {} : { description }), ...(notes === undefined ? {} : { notes }) };
    }
    case 'taxes':
      return { op: 'taxes', transactionId, seal, taxes: taxesOf(x['taxes'], 'op') };
    case 'void':
      return { op: 'void', transactionId, seal, reason: x['reason'] === null ? null : text(x['reason'], MAX_NOTES_LENGTH, 'op'), ...(x['movedTo'] === undefined ? {} : { movedTo: id(x['movedTo'], 'op') }) };
    default:
      throw invalid('op');
  }
}

function optionOf(x: unknown): ReviewOption {
  check(isObj(x), 'option');
  const label = text(x['label'], MAX_LABEL_LENGTH, 'option').trim();
  const color = x['color'];
  const appliesTo = x['appliesTo'];
  check(label !== '' && (color === null || (typeof color === 'string' && /^[#a-z0-9-]{1,32}$/i.test(color))), 'option');
  check(appliesTo === 'both' || appliesTo === 'in' || appliesTo === 'out', 'option');
  return { id: id(x['id'], 'option'), fieldId: id(x['fieldId'], 'option'), label, color, appliesTo };
}

function taxOf(x: unknown): ReviewTax {
  check(isObj(x), 'tax');
  const { key, kind, rateBp } = x;
  const name = text(x['name'], MAX_LABEL_LENGTH, 'tax').trim();
  check(name !== '' && (key === null || (typeof key === 'string' && /^[a-z0-9_]{1,64}$/.test(key))), 'tax');
  check((kind === 'vat' || kind === 'withholding') && typeof rateBp === 'number' && Number.isSafeInteger(rateBp) && rateBp >= 0, 'tax');
  return { id: id(x['id'], 'tax'), key, name, kind, rateBp };
}

function questionOf(x: unknown): ReviewQuestion {
  check(isObj(x), 'question');
  const { askedAt, answer, answeredAt, closedAt } = x;
  const body = text(x['text'], MAX_QUESTION_LENGTH, 'question');
  check(body.trim() !== '' && isTimestamp(askedAt), 'question');
  check((answer === null) === (answeredAt === null) && (answeredAt === null || isTimestamp(answeredAt)), 'question');
  check(closedAt === null || isTimestamp(closedAt), 'question');
  const transactionIds = [...new Set(list(x['transactionIds'], MAX_ITEMS, 'question').map((t) => id(t, 'question')))];
  return {
    id: id(x['id'], 'question'), text: body, askedAt, transactionIds, closedAt, answeredAt,
    answer: answer === null ? null : text(answer, MAX_ANSWER_LENGTH, 'question'),
  };
}

function unique(ids: readonly string[], reason: string): void {
  check(new Set(ids).size === ids.length, reason);
}

export const isReview = (raw: unknown): boolean => isObj(raw) && raw['format'] === REVIEW_FORMAT;

/** Devuelve la devolución hecha solo de lo que se reconoce, o lanza review_invalid. */
export function parseReview(raw: unknown): ReviewFile {
  check(isObj(raw) && raw['format'] === REVIEW_FORMAT, 'format');
  const version = raw['formatVersion'];
  check(typeof version === 'number' && Number.isInteger(version) && version >= 1, 'format');
  if (version > REVIEW_VERSION) throw new DomainError('backup_from_newer_version', { formatVersion: version, current: REVIEW_VERSION });
  const { base, createdAt, period, closeThrough } = raw;
  check(isObj(base) && typeof base['pos'] === 'number' && Number.isSafeInteger(base['pos']) && base['pos'] >= 1, 'base');
  check(typeof base['hash'] === 'string' && /^[0-9a-f]{64}$/.test(base['hash']), 'base');
  check(isTimestamp(createdAt), 'created_at');
  check(typeof period === 'string' && isIsoDate(`${period}-01`), 'period');
  check(closeThrough === null || isStorableDate(closeThrough), 'close_through');
  const ops = list(raw['ops'], MAX_OPS, 'ops').map(opOf);
  const options = list(raw['options'], MAX_OPTIONS, 'options').map(optionOf);
  const taxes = raw['taxes'] === undefined ? [] : list(raw['taxes'], MAX_TAXES, 'taxes').map(taxOf);
  const questions = list(raw['questions'], MAX_QUESTIONS, 'questions').map(questionOf);
  // Dos propuestas para lo mismo no tienen orden: el archivo no lo hizo Cuadra.
  unique(ops.map((o) => (o.op === 'add' || o.op === 'journal' ? `${o.op}:${o.id}` : `${o.op}:${o.op === 'option' ? o.optionId : o.transactionId}`)), 'repeated');
  unique(ops.flatMap((o) => (o.op === 'add' ? [o.id, ...(o.otherId === undefined ? [] : [o.otherId])] : [])), 'repeated');
  unique(options.map((o) => o.id), 'repeated');
  unique(taxes.map((x) => x.id), 'repeated');
  unique(questions.map((q) => q.id), 'repeated');
  return {
    format: REVIEW_FORMAT,
    formatVersion: version as ReviewFile['formatVersion'],
    id: id(raw['id'], 'id'),
    workspaceId: id(raw['workspaceId'], 'workspace'),
    base: { pos: base['pos'], hash: base['hash'] },
    createdAt,
    period,
    from: text(raw['from'], MAX_LABEL_LENGTH, 'from').trim(),
    ops,
    options,
    ...(taxes.length === 0 ? {} : { taxes }),
    questions,
    closeThrough,
  };
}
