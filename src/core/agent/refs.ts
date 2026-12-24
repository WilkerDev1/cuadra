// Referencias cortas (`mov_3`, `per_1`) en vez de identificadores: un modelo copia mal un UUID, y uno que se inventara
// podría existir. Viven lo que la conversación o la conexión, y solo valen en el espacio donde se dieron. Una conexión de
// fuera dura más que la app abierta: sigue contando por donde iba, y un `mov_3` de ayer no señala hoy otra cosa.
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
};
const KIND_OF = new Map<string, RefKind>(Object.entries(REF_KINDS).map(([kind, prefix]) => [prefix, kind as RefKind]));
const SHAPE = /^([a-z]{3})_(\d{1,9})$/;

/** Por dónde seguir una lista larga: con qué se pidió y desde dónde. No se enseña nada de esto. */
export interface Continuation {
  tool: string;
  input: Readonly<Record<string, unknown>>;
  cursor: string;
}
export type Found = { ok: true; id: Id } | { ok: false; why: 'unknown' } | { ok: false; why: 'kind'; is: RefKind };

export class RefBook {
  private readonly byId = new Map<string, string>();
  private readonly entries = new Map<string, { space: Id; kind: RefKind; id: Id }>();
  private readonly counters: Map<string, number>;
  private readonly pages = new Map<string, Continuation & { space: Id }>();

  /** `from`: hasta dónde se llegó antes (`counts`). */
  constructor(from: Readonly<Record<string, number>> = {}) {
    this.counters = new Map(Object.entries(from));
  }
  counts(): Record<string, number> {
    return Object.fromEntries(this.counters);
  }

  private next(prefix: string): Said {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return refText(prefix, n);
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

  /** ¿Tiene forma de referencia? Un nombre como «mov_3» no se busca por nombre. */
  static looksLikeRef(text: string): boolean {
    const m = SHAPE.exec(text.trim());
    return m !== null && (KIND_OF.has(m[1]!) || m[1] === 'mas');
  }

  /** De otro espacio es como si no existiera: ni siquiera se dice que la hay. */
  find(space: Id, kind: RefKind | null, text: string): Found & { kind?: RefKind } {
    const entry = this.entries.get(text.trim());
    if (entry === undefined || (entry.space !== space && entry.kind !== 'espacio')) return { ok: false, why: 'unknown' };
    if (kind !== null && entry.kind !== kind) return { ok: false, why: 'kind', is: entry.kind };
    return { ok: true, id: entry.id, kind: entry.kind };
  }

  page(space: Id, continuation: Continuation): Said {
    const ref = this.next('mas');
    this.pages.set(ref, { ...continuation, space });
    return ref;
  }
  resume(space: Id, tool: string, text: string): Continuation | null {
    const page = this.pages.get(text.trim());
    return page === undefined || page.space !== space || page.tool !== tool ? null : page;
  }
}
