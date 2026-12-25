// Unidad de trabajo (ARCHITECTURE.md 3.6): una mutación = UNA transacción SQL + como mucho UNA acción de
// historial + UN ChangeEvent tras el COMMIT. Todo servicio que escribe pasa por `mutate`.
//
// Patrón obligatorio dentro de fn: (1) leer estado previo, (2) validar duro → DomainError, (3) escribir,
// (4) ctx.audit.record con el diff, (5) ctx.touch(...). Si no se toca ninguna tabla no hay evento.
// Antes del COMMIT, la acción entra en la cadena del historial y sella los movimientos que tocó
// (integrity/seal.ts). Tocar movimientos sin dejar acción es un fallo de programación: se deshace todo.
import type { EventAction, EventBus, TableName } from './events';
import { DomainError } from './errors';
import type { DomainFact } from './facts';
import { clearForeignMarks, hasUnsealed, sealAction } from './integrity/seal';
import type { Clock, IdGen, SqlDriver, SqlExecutor } from './ports';
import type { AuditWriter } from './services/audit';
import type { DemoBuilder } from './services/demo';
import type { Id, Mutation, Warning } from './types';

/** Lo que reciben todos los servicios del núcleo. */
export interface CoreDeps {
  driver: SqlDriver;
  clock: Clock;
  ids: IdGen;
  events: EventBus;
  /** Escritor del historial (services/audit.ts). `mutate` lo envuelve para imponer una acción por guardado. */
  audit: AuditWriter;
  locale: string;
  /** Solo dentro de `compose`: los avisos de todo lo que se hizo, los mire o no quien compone. */
  onWarn?: (w: Warning) => void;
  /** Solo dentro de `compose` (deshacer no): lo que no se podría enseñar ni deshacer se rechaza. */
  composing?: boolean;
  /** `compose` se quedó colgado: lo pedido por fuera que aún espera turno no se hace (gate.ts). */
  onStuck?: () => void;
  /** Quien arma un libro de ejemplo aparte, para meterlo de una vez (services/demo.ts). */
  demoBuilder?: DemoBuilder;
}

export interface UowCtx {
  tx: SqlExecutor;
  clock: Clock;
  ids: IdGen;
  audit: AuditWriter;
  touch(...tables: TableName[]): void;
  warn(w: Warning): void;
  /** Un umbral que se acaba de cruzar (facts.ts). Sale en el evento, tras el COMMIT. null: no se cruzó nada. */
  fact(f: DomainFact | null): void;
  /** Fija el espacio del evento cuando se resuelve dentro de la propia transacción (evita una ida previa). */
  setWorkspaceId(id: Id | null): void;
}

export class UowError extends Error {
  override readonly name = 'UowError';
}

/** Abre transacción, ejecuta fn, hace COMMIT y emite UN ChangeEvent. Todo servicio que escribe pasa por aquí. */
export async function mutate<T>(
  deps: CoreDeps,
  workspaceId: Id | null,
  reason: string,
  fn: (ctx: UowCtx) => Promise<T>,
): Promise<Mutation<T>> {
  let resolvedWorkspaceId: Id | null = workspaceId;
  const touched = new Set<TableName>();
  const warnings: Warning[] = [];
  const warningKeys = new Set<string>();
  const facts = new Map<string, DomainFact>();
  let auditActionId: Id | null = null;
  let action: EventAction | null = null;
  let open = true;

  const value = await deps.driver.transaction(async (tx) => {
    const ctx: UowCtx = {
      tx,
      clock: deps.clock,
      ids: deps.ids,
      audit: {
        async record(executor, entry) {
          if (!open) throw new UowError('el historial se escribió fuera de su unidad de trabajo');
          if (executor !== tx) throw new UowError('el historial debe escribirse con el tx de la unidad de trabajo');
          if (auditActionId !== null) {
            throw new UowError('una unidad de trabajo escribe como mucho una acción de historial (I-10)');
          }
          const id = await deps.audit.record(executor, entry);
          auditActionId = id;
          action = { id, action: entry.action, entityType: entry.entityType, entityId: entry.entityId, params: entry.params };
          touched.add('audit_log');
          return id;
        },
      },
      touch(...tables) {
        for (const t of tables) touched.add(t);
      },
      warn(w) {
        const key = JSON.stringify(w);
        if (!warningKeys.has(key)) {
          warningKeys.add(key);
          warnings.push(w);
        }
      },
      fact(f) {
        if (f !== null) facts.set(JSON.stringify(f), f);
      },
      setWorkspaceId(id) {
        resolvedWorkspaceId = id;
      },
    };
    await clearForeignMarks(tx);
    let result: T;
    try {
      result = await fn(ctx);
    } finally {
      open = false;
    }
    // El historial se encadena aquí, con todo ya escrito: ningún servicio puede olvidarse de hacerlo.
    const mayHaveMovements =
      touched.has('transactions') || touched.has('transaction_field_values') || touched.has('transaction_taxes') || touched.has('batches');
    let allCleared = false;
    if (auditActionId !== null) allCleared = await sealAction(tx, auditActionId, mayHaveMovements);
    else if (touched.has('transactions') || touched.has('transaction_field_values')) {
      throw new DomainError('write_without_history', { reason });
    }
    // Lo que marcaron los triggers manda sobre lo que dijo el servicio con touch().
    if (!allCleared && (await hasUnsealed(tx))) throw new DomainError('write_without_history', { reason });
    return result;
  });

  if (deps.onWarn !== undefined) warnings.forEach(deps.onWarn);
  if (touched.size > 0) {
    deps.events.emit({ workspaceId: resolvedWorkspaceId, tables: [...touched], reason, action, facts: [...facts.values()] });
  }
  return { value, warnings, auditActionId, ...(facts.size === 0 ? {} : { facts: [...facts.values()] }) };
}

/** Lectura consistente: varias consultas dentro de una sola transacción, sin historial ni eventos. */
export function readTx<T>(deps: Pick<CoreDeps, 'driver'>, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
  return deps.driver.transaction(fn);
}
