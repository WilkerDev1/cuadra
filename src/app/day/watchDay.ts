// El cambio de día. Una app abierta toda la noche no se entera sola de que ya es mañana: aquí se mira al volver a
// ella, al recuperar el foco y a medianoche. Sin React, para poder probarlo con un reloj y una página de mentira.
import type { Clock, Id, IsoDate } from '../../core';

export interface DayWatchDeps {
  clock: Clock;
  page: Pick<Window, 'addEventListener' | 'removeEventListener'> & {
    document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  };
  /** La fecha local ya no es la que enseña la interfaz (medianoche, otra zona horaria, el reloj del aparato). */
  onDayChange(today: IsoDate): void;
  /** Espacios sin archivar. Se pide una vez por día, no en cada vuelta a la app. */
  activeWorkspaces(): Promise<readonly Id[]>;
  /** `schedules.runDue`: repetirlo no duplica nada. */
  runDue(workspaceId: Id): Promise<unknown>;
  onError(error: unknown): void;
}

export interface DayWatch {
  /** Con el libro bloqueado no se escribe nada: lo vencido espera a que se abra. */
  setOpen(open: boolean): void;
  /** Hay un espacio nuevo, o volvió uno archivado: le toca lo suyo sin esperar a mañana. */
  spacesChanged(): void;
  /** Se restauró un respaldo: es otro libro, y nada de lo hecho hoy cuenta. */
  bookReplaced(): void;
  stop(): void;
}

/**
 * Con la app a la vista se mira la fecha cada minuto, y no solo a medianoche: un aparato que se duerme para también
 * los temporizadores, y al despertar con la app delante no siempre llega un `visibilitychange`.
 */
export const TICK_MS = 60_000;
/** Un poco después de las doce, para no leer aún la fecha de ayer. */
const SLACK_MS = 250;

/** Lo que falta para el día siguiente en hora local: 23 o 25 horas el día que cambia la hora. */
export function msToNextDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

export function watchDay(deps: DayWatchDeps): DayWatch {
  const { clock, page } = deps;
  let shown = clock.today();
  let open = false;
  let stopped = false;
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Día en que ya se registró lo vencido de cada espacio. */
  const done = new Map<Id, IsoDate>();
  /** Día en que quedaron todos: evita leer la lista de espacios en cada vuelta a la app. */
  let settled: IsoDate | null = null;

  const allowed = () => open && !stopped;

  async function pass(): Promise<void> {
    const today = clock.today();
    if (settled === today) return;
    let complete = true;
    for (const id of await deps.activeWorkspaces()) {
      if (!allowed()) return;
      if (done.get(id) === today) continue;
      try {
        await deps.runDue(id);
        done.set(id, today);
      } catch (error) {
        // Un espacio que falla (libro sin espacio en disco, cedido a otra pestaña) no impide los demás.
        complete = false;
        if (!stopped) deps.onError(error);
      }
    }
    if (complete && !again) settled = today;
  }

  async function run(): Promise<void> {
    if (!allowed()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await pass();
      } while (again && allowed());
    } catch (error) {
      if (!stopped) deps.onError(error);
    } finally {
      running = false;
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    if (stopped) return;
    const rest = msToNextDay(clock.now()) + SLACK_MS;
    timer = setTimeout(tick, page.document.visibilityState === 'visible' ? Math.min(rest, TICK_MS) : rest);
  }

  /** ¿Cambió el día? La interfaz se entera siempre, también bloqueada; escribir puede tener que esperar. */
  function turn(): boolean {
    const today = clock.today();
    if (today === shown) return false;
    shown = today;
    deps.onDayChange(today);
    return true;
  }
  function tick(): void {
    if (turn()) void run();
    schedule();
  }
  /** Al volver a la app se reintenta además lo que falló. */
  function wake(): void {
    if (page.document.visibilityState === 'visible') {
      turn();
      void run();
    }
    schedule();
  }

  page.document.addEventListener('visibilitychange', wake);
  page.addEventListener('focus', wake);
  schedule();

  return {
    setOpen(value) {
      open = value;
      if (!value) return;
      turn();
      void run();
      schedule();
    },
    spacesChanged() {
      settled = null;
      void run();
    },
    bookReplaced() {
      done.clear();
      settled = null;
      void run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      page.document.removeEventListener('visibilitychange', wake);
      page.removeEventListener('focus', wake);
    },
  };
}
