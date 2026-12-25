// El escenario: guarda el último momento y reparte una sola voz. Sin React y sin temporizadores propios.
//
//   play  → alguien lo enseña (`claim`)            → se anuncia una vez y el aviso no sale
//         → nadie en 400 ms (la persona ya se fue) → sale un aviso con el mismo texto
//
// Un hecho llega dos veces: del libro y, si quien lo provocó trae «Deshacer», de su pantalla. Es uno solo: se queda el
// aviso de la segunda.
import { grade, type Moment, type MomentContext, type MomentKind } from './momentOf';

/** Cuánto espera un momento a que una pantalla lo enseñe antes de caer a un aviso. */
export const CLAIM_MS = 400;
/** Una respuesta no cae a nada: su aviso ya salió. Espera algo más porque la lista vuelve a leer la base. */
export const RESPONSE_MS = 1200;

export interface StageDeps {
  /** Dice el texto por la vía de los avisos (`ariaNotify` o región viva). */
  announce(m: Moment): void;
  /** Muestra un aviso con el texto del momento. */
  toast(m: Moment): void;
  /** Fecha local, para contar las celebraciones del día. */
  today(): string;
  /** `setTimeout` que devuelve cómo cancelarlo. */
  after(ms: number, fn: () => void): () => void;
}

export interface ClaimOptions {
  /** La pantalla ya lo dice por su cuenta (el foco va al título, o hay una región viva): no se anuncia otra vez. */
  spoken?: boolean;
}

export interface Stage {
  /** `fallback` sustituye al aviso corriente si nadie lo enseña (por ejemplo, uno con «Deshacer»). */
  play(m: Moment, fallback?: () => void): void;
  /** El momento que este componente puede enseñar, o `null`. No cambia nada: se llama al pintar. */
  open(kind: MomentKind, accepts: (subjectId: Moment['subjectId']) => boolean, claimant: object): Moment | null;
  /** «Lo enseño yo». Falso si otro llegó antes o si ya se acabó la espera. */
  claim(m: Moment, claimant: object, opts?: ClaimOptions): boolean;
  subscribe(listener: () => void): () => void;
  context(): MomentContext;
}

interface Turn {
  moment: Moment;
  claimant: object | null;
  /** Se acabó la espera: ya nadie puede enseñarlo. */
  over: boolean;
  fallback: (() => void) | undefined;
  /** Deja de esperar y, si hacía falta una voz, la da. */
  close(): void;
  stopWaiting(): void;
}

export function createStage(deps: StageDeps): Stage {
  const listeners = new Set<() => void>();
  let turn: Turn | null = null;
  let celebrated: { day: string; kinds: Set<MomentKind> } = { day: '', kinds: new Set() };

  const context = (): MomentContext => {
    const day = deps.today();
    if (celebrated.day !== day) celebrated = { day, kinds: new Set() };
    return { celebratedToday: celebrated.kinds };
  };
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  return {
    play(raw, fallback) {
      if (turn !== null && !turn.over && turn.moment.kind === raw.kind && turn.moment.subjectId === raw.subjectId && fallback !== undefined) {
        turn.fallback = fallback;
        return;
      }
      // Dos seguidos: el primero no se pierde, dice lo suyo en un aviso.
      if (turn !== null && turn.claimant === null && !turn.over) turn.close();
      const moment = grade(raw, context());
      if (moment.level === 'celebrate') celebrated.kinds.add(moment.kind);
      const next: Turn = {
        moment,
        claimant: null,
        over: false,
        fallback,
        close() {
          next.stopWaiting();
          next.over = true;
          if (moment.level !== 'response') (next.fallback ?? (() => deps.toast(moment)))();
        },
        stopWaiting: () => undefined,
      };
      turn = next;
      next.stopWaiting = deps.after(moment.level === 'response' ? RESPONSE_MS : CLAIM_MS, () => {
        next.close();
        notify();
      });
      notify();
    },
    open(kind, accepts, claimant) {
      if (turn === null || turn.over || turn.moment.kind !== kind || !accepts(turn.moment.subjectId)) return null;
      return turn.claimant === null || turn.claimant === claimant ? turn.moment : null;
    },
    claim(m, claimant, opts) {
      if (turn === null || turn.over || turn.moment !== m) return false;
      if (turn.claimant !== null) return turn.claimant === claimant;
      turn.stopWaiting();
      turn.claimant = claimant;
      if (m.level !== 'response' && opts?.spoken !== true) deps.announce(m);
      notify();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    context,
  };
}
