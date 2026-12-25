// Referencias cortas (`mov_k7qm_3`) en vez de identificadores: un modelo copia mal un UUID, y uno que se inventara podría
// existir. Viven lo que su sesión y solo valen en el espacio donde se dieron. Lo de en medio es la marca de la sesión:
// todas cuentan desde 1, así que sin ella el 3 de otra conversación señalaría aquí otra cosa.
import type { Id } from '../types';
import { refText, type Said } from './out';

export const REF_KINDS = {
  espacio: 'esp',
  movimiento: 'mov',
  cuenta: 'cta',
  categoria: 'cat',
  persona: 'per',
  deuda: 'deu',
  factura: 'fac',
  fijo: 'fij',
  meta: 'met',
  san: 'san',
  cuenta_contable: 'con',
  conciliacion: 'est',
  cambio: 'cam',
  pregunta: 'pre',
} as const;
export type RefKind = keyof typeof REF_KINDS;
export const REF_NAMES: Record<RefKind, string> = {
  espacio: 'un libro',
  movimiento: 'un movimiento',
  cuenta: 'una cuenta',
  categoria: 'una categoría',
  persona: 'una persona',
  deuda: 'una deuda',
  factura: 'una factura',
  fijo: 'un pago o cobro fijo',
  meta: 'una meta de ahorro',
  san: 'un san',
  cuenta_contable: 'una cuenta contable',
  conciliacion: 'una conciliación',
  cambio: 'un cambio del historial',
  pregunta: 'una pregunta del contador',
};
const KIND_OF = new Map<string, RefKind>(Object.entries(REF_KINDS).map(([kind, prefix]) => [prefix, kind as RefKind]));
/** Sin vocales (no forman palabras) ni lo que se confunde al copiar: l y 1, o y 0. */
const LETTERS = 'bcdfghjkmnpqrstvwxyz23456789';
const MARK = `[${LETTERS}]{4}`;
/** La marca puede faltar: es una referencia mal copiada, no un nombre. */
const SHAPE = new RegExp(`^([a-z]{3})_(?:(${MARK})_)?\\d{1,9}$`);
/** Las que van dentro de un texto más largo. */
const INSIDE = new RegExp(`\\b[a-z]{3}_${MARK}_\\d{1,9}\\b`, 'g');
/** Una referencia dada, con lo que es: lo que hace falta para volver a darla en otra sesión. */
export type Given = readonly [ref: string, kind: RefKind, id: Id];

/** Una por sesión, y otra al volver a abrir la app. Son 614 656: con dos letras coincidiría una de cada 784. */
export const newMark = (): string => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)), (b) => LETTERS[b % LETTERS.length]!).join('');

/** Por dónde seguir una lista larga: con qué se pidió y desde dónde. No se enseña nada de esto. */
export interface Continuation {
  tool: string;
  input: Readonly<Record<string, unknown>>;
  cursor: string;
}
/** `foreign`: de otra sesión, o sin marca. No se mira si existe, ni se dice. */
type Lost = { ok: false; why: 'unknown' | 'foreign' };
export type Found = { ok: true; id: Id; kind: RefKind } | { ok: false; why: 'kind'; is: RefKind } | Lost;

export class RefBook {
  private readonly byId = new Map<string, string>();
  private readonly entries = new Map<string, { space: Id; kind: RefKind; id: Id }>();
  private readonly counters = new Map<string, number>();
  private readonly pages = new Map<string, Continuation & { space: Id }>();

  /** La marca la pone quien abre la sesión (`newMark`). */
  constructor(private readonly mark: string) {
    if (!new RegExp(`^${MARK}$`).test(mark)) throw new Error(`marca de sesión: ${mark}`);
  }

  private next(prefix: string): Said {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return refText(prefix, this.mark, n);
  }

  /** La misma cosa, siempre la misma referencia. `space` de un espacio es él mismo. */
  give(space: Id, kind: RefKind, id: Id): Said {
    const key = `${space} ${kind} ${id}`;
    const known = this.byId.get(key);
    if (known !== undefined) return known as Said;
    const ref = this.next(REF_KINDS[kind]);
    this.byId.set(key, ref);
    this.entries.set(ref, { space, kind, id });
    return ref;
  }

  /** La marca que lleva: '' si le falta. null: no tiene forma de referencia, es un nombre u otra cosa. */
  private static markOf(text: string): string | null {
    const m = SHAPE.exec(text);
    return m !== null && (KIND_OF.has(m[1]!) || m[1] === 'mas') ? (m[2] ?? '') : null;
  }
  static looksLikeRef(text: string): boolean {
    return RefBook.markOf(text.trim()) !== null;
  }
  private lost(text: string): Lost {
    const mark = RefBook.markOf(text);
    return { ok: false, why: mark === null || mark === this.mark ? 'unknown' : 'foreign' };
  }

  /** De otro espacio es como si no existiera: ni siquiera se dice que la hay. */
  find(space: Id, kind: RefKind | null, text: string): Found {
    const ref = text.trim();
    const entry = this.entries.get(ref);
    if (entry === undefined || (entry.space !== space && entry.kind !== 'espacio')) return this.lost(ref);
    if (kind !== null && entry.kind !== kind) return { ok: false, why: 'kind', is: entry.kind };
    return { ok: true, id: entry.id, kind: entry.kind };
  }

  /** Las de ese espacio que salen en `text`. Se guardan con una respuesta que puede volver a darse. */
  mentioned(space: Id, text: string): Given[] {
    return [...new Set(text.match(INSIDE))].flatMap((ref): Given[] => {
      const entry = this.entries.get(ref);
      return entry === undefined || (entry.space !== space && entry.kind !== 'espacio') ? [] : [[ref, entry.kind, entry.id]];
    });
  }
  /** `text` con esas referencias dadas por esta sesión: las de antes de cerrar la app ya no valen. */
  renew(space: Id, text: string, given: readonly Given[]): string {
    const now = new Map<string, string>(given.map(([ref, kind, id]) => [ref, this.give(kind === 'espacio' ? id : space, kind, id)]));
    return text.replace(INSIDE, (ref) => now.get(ref) ?? ref);
  }

  page(space: Id, continuation: Continuation): Said {
    const ref = this.next('mas');
    this.pages.set(ref, { ...continuation, space });
    return ref;
  }
  resume(space: Id, tool: string, text: string): { ok: true; page: Continuation } | Lost {
    const ref = text.trim();
    const page = this.pages.get(ref);
    return page === undefined || page.space !== space || page.tool !== tool ? this.lost(ref) : { ok: true, page };
  }
}
