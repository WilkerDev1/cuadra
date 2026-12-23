// El catálogo de un espacio, ya resuelto: lo guardado, lo que falta por guardar y a qué cuenta va cada cosa. Puro.
//
// Mientras nadie cambia nada, no hay filas: el catálogo de serie se calcula y sus ids salen siempre iguales, así que
// lo que se abre hoy se puede volver a abrir mañana. El primer cambio lo guarda entero, con esos mismos ids.
import { sha256Hex } from '../sha256';
import type { AccountType, AppliesTo, Direction, Id, IsoDate, LedgerAccount, LedgerClass } from '../types';
import {
  CARD_PREFIX,
  chartKindOf,
  compareCodes,
  defaultChart,
  HELD_PREFIX,
  isEngineKey,
  MONEY_PREFIX,
  nextCode,
  type ChartKind,
  type EngineKey,
} from './catalog';
import { naturalDirection, proposeAccount } from './propose';
import type { Ref, TaxKind } from './rules';

export type LinkSource = 'account' | 'option_in' | 'option_out' | 'tax_in' | 'tax_out';
export interface LedgerLink {
  source: LinkSource;
  sourceId: Id;
  ledgerAccountId: Id;
  /** Desde cuándo vale; null: desde siempre. Manda el más reciente que no pase de la fecha del apunte. */
  fromDate: IsoDate | null;
}

export interface ChartMoney {
  id: Id;
  name: string;
  type: AccountType;
  /** Guarda el dinero de un san: ni es efectivo ni es una cuenta de la persona. */
  heldFor?: 'san';
}
export interface ChartCategory {
  id: Id;
  fieldId: Id;
  key: string | null;
  label: string;
  appliesTo: AppliesTo;
  active: boolean;
  mergedIntoId: Id | null;
}
export interface ChartTax {
  id: Id;
  name: string;
  kind: TaxKind;
}

export interface ChartInput {
  workspaceId: Id;
  templateId: string | null;
  /** En su orden de pantalla. */
  money: readonly ChartMoney[];
  categories: readonly ChartCategory[];
  taxes: readonly ChartTax[];
  stored: readonly LedgerAccount[];
  links: readonly LedgerLink[];
}

export interface BookAccount extends LedgerAccount {
  /** false: es de serie y todavía no se ha guardado. */
  stored: boolean;
  /** Cuentas de dinero que van a ella. Con alguna, no admite asientos, categorías ni impuestos. */
  moneyAccountIds: Id[];
}

/** 'none': va a sin clasificar, porque no se supo proponer nada o porque alguien lo dejó ahí. */
export type LinkHow = 'explicit' | 'proposed' | 'none';

export interface Chart {
  workspaceId: Id;
  kind: ChartKind;
  /** Ya hay catálogo guardado. */
  started: boolean;
  /** Por código. Incluye las archivadas. */
  accounts: BookAccount[];
  byId: ReadonlyMap<Id, BookAccount>;
  money: ReadonlyMap<Id, ChartMoney>;
  categories: ReadonlyMap<Id, ChartCategory>;
  taxes: ReadonlyMap<Id, ChartTax>;
  /** Fechas en las que cambia algún enlace: las sumas se parten ahí. */
  boundaries: IsoDate[];
  system(key: EngineKey): BookAccount;
  /** La cuenta de un apunte con esa fecha. */
  resolve(ref: Ref, date: IsoDate): BookAccount;
  /** Lo mismo para categorías e impuestos, diciendo si lo decidió alguien o es la propuesta. */
  linkOf(ref: LinkedRef, date: IsoDate): { account: BookAccount; how: LinkHow; since: IsoDate | null };
  /** A dónde iría si nadie hubiera dicho nada. null: una cuenta de dinero cuya cuenta propia ya no existe. */
  defaultOf(ref: LinkedRef): { account: BookAccount; how: LinkHow } | null;
}
export type LinkedRef = Extract<Ref, { to: 'option' | 'tax' | 'money' }>;

/** Id con forma de uuid (versión 8, «a medida») que sale siempre igual para la misma clave. */
export function stableId(workspaceId: Id, key: string): Id {
  const h = sha256Hex(`cuadra.books:${workspaceId}:${key}`);
  const variant = ((Number.parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Por quién cuenta una opción: si se fusionó, por su destino. Un salto basta (merged_into_id no hace cadenas).
 * Aislado aquí: cuando exista `core/canonical.ts`, se llama a su `canonicalOf`.
 */
export const canonicalCategory = (categories: ReadonlyMap<Id, Pick<ChartCategory, 'mergedIntoId'>>, id: Id): Id => categories.get(id)?.mergedIntoId ?? id;

export function buildChart(input: ChartInput): Chart {
  const kind = chartKindOf(input.templateId);
  const accounts = new Map<Id, BookAccount>(input.stored.map((a) => [a.id, { ...a, stored: true, moneyAccountIds: [] }]));
  const byKey = new Map([...accounts.values()].filter((a) => a.systemKey !== null).map((a) => [a.systemKey as string, a]));
  const used = new Set([...accounts.values()].map((a) => a.code));

  const add = (key: string, systemKey: string | null, code: string, name: string, cls: LedgerClass): BookAccount => {
    const free = used.has(code) ? nextCode(code.slice(0, code.lastIndexOf('.')), used) : code;
    used.add(free);
    const account: BookAccount = {
      id: stableId(input.workspaceId, key), workspaceId: input.workspaceId, code: free, name, class: cls, systemKey,
      archivedAt: null, stored: false, moneyAccountIds: [],
    };
    accounts.set(account.id, account);
    if (systemKey !== null) byKey.set(systemKey, account);
    return account;
  };
  for (const a of defaultChart(kind)) if (!byKey.has(a.key)) add(a.key, a.key, a.code, a.name, a.class);

  // ── Enlaces explícitos, del más viejo al más nuevo ──
  const links = new Map<string, Array<{ account: BookAccount; fromDate: IsoDate | null }>>();
  for (const l of input.links) {
    const account = accounts.get(l.ledgerAccountId);
    if (account === undefined) continue;
    const key = `${l.source}:${l.sourceId}`;
    links.set(key, [...(links.get(key) ?? []), { account, fromDate: l.fromDate }]);
  }
  for (const list of links.values()) list.sort((a, b) => ((a.fromDate ?? '') < (b.fromDate ?? '') ? -1 : 1));
  const explicit = (source: LinkSource, id: Id, date: IsoDate) => {
    const link = links.get(`${source}:${id}`)?.filter((l) => l.fromDate === null || l.fromDate <= date).at(-1);
    if (link === undefined) return null;
    const loose = link.account.systemKey === 'unclassified_in' || link.account.systemKey === 'unclassified_out';
    return { account: link.account, how: loose ? 'none' : 'explicit', since: link.fromDate } as const;
  };

  // ── Cuentas de dinero: cada una con la suya si nadie dijo otra cosa ──
  const money = new Map(input.money.map((m) => [m.id, m]));
  const ownMoney = new Map<Id, BookAccount>();
  for (const m of input.money) {
    const linked = links.get(`account:${m.id}`)?.map((l) => l.account) ?? [];
    if (linked.length === 0) {
      const card = m.type === 'card';
      const own =
        accounts.get(stableId(input.workspaceId, `account:${m.id}`)) ??
        add(`account:${m.id}`, null, nextCode(m.heldFor !== undefined ? HELD_PREFIX : card ? CARD_PREFIX : MONEY_PREFIX, used), m.name, card ? 'liability' : 'asset');
      ownMoney.set(m.id, own);
      linked.push(own);
    }
    for (const a of linked) if (!a.moneyAccountIds.includes(m.id)) a.moneyAccountIds.push(m.id);
  }

  const categories = new Map(input.categories.map((c) => [c.id, c]));
  const taxes = new Map(input.taxes.map((t) => [t.id, t]));
  const system = (key: EngineKey): BookAccount => byKey.get(key)!;
  // Una cuenta de dinero no recibe categorías, y una archivada no se propone.
  const available = new Set([...byKey].filter(([, a]) => a.moneyAccountIds.length === 0 && a.archivedAt === null).map(([k]) => k));
  const proposals = new Map<string, BookAccount | null>();
  const proposed = (c: ChartCategory, direction: Direction): BookAccount | null => {
    const cacheKey = `${c.id}:${direction}`;
    let found = proposals.get(cacheKey);
    if (found === undefined) {
      const key = proposeAccount(c, direction, available);
      found = key === null ? null : byKey.get(key)!;
      proposals.set(cacheKey, found);
    }
    return found;
  };

  // Una devolución va a la misma cuenta que la compra: si la categoría es de un solo sentido, manda ese.
  const categoryOf = (ref: Extract<Ref, { to: 'option' }>) => {
    const id = canonicalCategory(categories, ref.id);
    const c = categories.get(id);
    return { id, c, natural: (c === undefined ? null : naturalDirection(c)) ?? ref.direction };
  };
  const defaultOf: Chart['defaultOf'] = (ref) => {
    if (ref.to === 'money') {
      const own = ownMoney.get(ref.id) ?? accounts.get(stableId(input.workspaceId, `account:${ref.id}`));
      return own === undefined ? null : { account: own, how: 'proposed' };
    }
    const d = ref.direction;
    if (ref.to === 'tax') {
      const withheld = taxes.get(ref.id)?.kind === 'withholding';
      // ITBIS: el que cobro lo debo, el que pago lo adelanto. Retenciones, al revés.
      return { account: system(withheld ? (d === 'in' ? 'withholding_advance' : 'withholding_payable') : d === 'in' ? 'vat_payable' : 'vat_advance'), how: 'proposed' };
    }
    const { c, natural } = categoryOf(ref);
    const guess = c === undefined ? null : proposed(c, natural);
    return guess !== null ? { account: guess, how: 'proposed' } : { account: system(d === 'in' ? 'unclassified_in' : 'unclassified_out'), how: 'none' };
  };
  const linkOf: Chart['linkOf'] = (ref, date) => {
    if (ref.to === 'money') {
      const first = links.get(`account:${ref.id}`)?.[0]?.account;
      const found = explicit('account', ref.id, date) ?? defaultOf(ref) ?? (first === undefined ? null : { account: first, how: 'explicit' as const });
      if (found === null) throw new RangeError(`cuenta de dinero desconocida: ${ref.id}`);
      return { since: null, ...found };
    }
    if (ref.to === 'tax') return explicit(`tax_${ref.direction}`, ref.id, date) ?? { ...defaultOf(ref)!, since: null };
    const { id, natural } = categoryOf(ref);
    return explicit(`option_${ref.direction}`, id, date) ?? (natural === ref.direction ? null : explicit(`option_${natural}`, id, date)) ?? { ...defaultOf(ref)!, since: null };
  };

  const list = [...accounts.values()].sort((a, b) => compareCodes(a.code, b.code));
  return {
    workspaceId: input.workspaceId,
    kind,
    started: input.stored.length > 0,
    accounts: list,
    byId: accounts,
    money,
    categories,
    taxes,
    boundaries: [...new Set(input.links.flatMap((l) => (l.fromDate === null ? [] : [l.fromDate])))].sort(),
    system,
    resolve(ref, date) {
      if (ref.to === 'system') return system(ref.key);
      if (ref.to === 'ledger') {
        const account = accounts.get(ref.id);
        if (account === undefined) throw new RangeError(`cuenta del catálogo desconocida: ${ref.id}`);
        return account;
      }
      return linkOf(ref, date).account;
    },
    linkOf,
    defaultOf,
  };
}

/** ¿Guarda el dinero de un san? */
export const isHeld = (chart: Pick<Chart, 'money'>, account: Pick<BookAccount, 'moneyAccountIds'>): boolean => account.moneyAccountIds.some((id) => chart.money.get(id)?.heldFor !== undefined);

/** ¿Se puede archivar? Las del motor y las que reciben algo, no. Lo que recibió en meses ya cerrados no lo impide. */
export function isArchivable(chart: Chart, account: BookAccount): boolean {
  if (isEngineKey(account.systemKey) || account.moneyAccountIds.length > 0) return false;
  const refs = [...chart.categories.values()].filter((c) => c.mergedIntoId === null).flatMap((c) => (['in', 'out'] as const).map((direction) => ({ to: 'option', id: c.id, direction }) as const));
  const taxes = [...chart.taxes.keys()].flatMap((id) => (['in', 'out'] as const).map((direction) => ({ to: 'tax', id, direction }) as const));
  const last = '9999-12-31';
  return ![...refs, ...taxes].some((ref) => chart.resolve(ref, last).id === account.id);
}
