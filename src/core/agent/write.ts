// Lo que pasa cuando una IA llama a una herramienta de escribir, igual para todas las puertas: se ensaya, `decide.ts` dice
// si entra solo o espera en una tarjeta, y se contesta lo que quedó. La herramienta solo dijo qué llamadas hacer
// (`plan.ts`). La misma llamada con los mismos datos en diez minutos no se repite.
import type { Also, BalanceChange, Compose, Composition, WrittenMovement } from '../compose';
import type { Services } from '../index';
import { sha256Hex } from '../sha256';
import type { Actor, AuditEntry, Id, Minor, Warning } from '../types';
import type { SqlExecutor } from '../ports';
import { previewOf, type AgentProposalsService, type AgentProposalStatus, type NewAgentProposal } from '../services/proposals';
import { decide, HOUR, type Level, type Permit, type Verdict, type Why } from './decide';
import { count, fingerprint, joined, own, phrase, quote, storedReply, wordOf, type OutObject, type Said } from './out';
import { runPlan, type Plan } from './plan';
import type { Given } from './refs';
import { ToolFault, type Desk, type Piece, type Planned, type WritingTool } from './tool';

/** Quién está llamando y qué se le deja. Lo pone la puerta por la que entra, nunca lo que manda el modelo. */
export interface Door {
  /** De qué conexión. null: el asistente de dentro. */
  connection: Id | null;
  actor: Actor;
  /** Lo que puede ahora en ese libro. Con `tx`, mirado desde dentro de la transacción que va a guardar. */
  level(space: Id, tx?: SqlExecutor): Promise<Level>;
  /** El tope por movimiento que puso la persona en ese libro, si puso alguno. */
  limit(space: Id): Promise<Minor | undefined>;
  /** Ya entró en la conversación un documento o un texto que la persona no escribió. */
  afterDocument?: boolean;
}

/** Lo único de Cuadra que hace falta para escribir: ensayar y guardar, y apuntar lo propuesto. */
export interface Writer {
  compose: Compose<Services>;
  agentProposals: AgentProposalsService;
}

/** Entre decidir y guardar le cambiaron lo que puede: no se guarda con lo de antes. */
class Withdrawn extends Error {}

export type Outcome = 'entered' | 'proposed' | 'changed' | 'rehearsed';
export interface Written {
  value: OutObject;
  outcome: Outcome;
  show: readonly Piece[];
}

export const WHY_WORDS: Readonly<Record<Why, string>> = {
  nothing: 'no había nada que cambiar',
  never: 'eso no se ofrece',
  read_only: 'esta conexión solo puede leer',
  person_only: 'eso lo hace la persona en su pantalla',
  document_lines: 'las líneas de un documento se revisan en Conciliar o en Traer',
  opening: 'es un saldo inicial',
  identity: 'cambia el RNC, el teléfono, el correo o el límite de crédito de alguien',
  no_money_settle: 'salda o perdona una deuda sin que entre dinero',
  automatic: 'deja un fijo que se anota solo, sin nadie delante',
  no_way_back: 'no se puede deshacer',
  too_many: 'son demasiadas cosas a la vez',
  from_file: 'viene con un archivo',
  after_document: 'en esta conversación entró un documento',
  doubt: 'hay algo que conviene mirar',
  propose_only: 'esta conexión solo propone',
  changes_existing: 'cambia algo que ya estaba',
  not_new: 'mueve dinero o cambia algo que ya estaba',
  not_listed: 'eso todavía no entra sin que la persona lo mire',
  hour_limit: 'se pasó de los cambios por hora',
  void_limit: 'se pasó de las anulaciones por hora',
  amount_limit: 'pasa del tope por movimiento',
  no_amount_limit: 'aún no hay con qué saber qué monto es normal en este libro',
};

const PROPOSED = 'Quedó en propuesta y NO está anotado. La persona lo acepta o lo descarta en Cuadra, en Pendientes. No digas que quedó anotado.';
const ENTERED = 'Quedó anotado. La persona puede deshacerlo en el Historial.';
const SHOWN = 20;

/** Las claves en orden: dos llamadas iguales dan el mismo texto aunque lleguen ordenadas de otra forma. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

type Shown = Pick<Composition<unknown>, 'entries' | 'balances' | 'warnings' | 'movements'>;

/** Lo que quedaría o quedó: las frases del historial, los saldos de antes y después y los avisos. */
async function describe(desk: Desk, c: Shown, planned: Planned): Promise<OutObject> {
  const ctx = { currency: desk.currency, fields: await desk.fields(), accounts: await desk.accounts() };
  const change = (e: AuditEntry) => {
    const { did, lines } = desk.phrases.change(e, ctx);
    return {
      que: quote(did),
      detalle: lines.slice(0, 12).map((l) => ({ campo: quote(l.label), ...(l.old === null ? {} : { antes: quote(l.old) }), ...(l.new === null ? {} : { ahora: quote(l.new) }) })),
    };
  };
  const balance = (b: BalanceChange) => ({ de: quote(b.name), ...(b.beforeMinor === null ? {} : { antes: desk.money(b.beforeMinor) }), despues: desk.money(b.afterMinor) });
  const warned = c.warnings.flatMap((w: Warning) => {
    const said = desk.phrases.warning(w, ctx);
    return said === null ? [] : [quote(said)];
  });
  return {
    cambios: c.entries.slice(0, SHOWN).map(change),
    ...(c.entries.length > SHOWN ? { y_mas: phrase`${count(c.entries.length - SHOWN)} cambios más` } : {}),
    ...(c.balances.length === 0 ? {} : { saldos: c.balances.slice(0, SHOWN).map(balance) }),
    ...(warned.length === 0 ? {} : { avisos: warned }),
    ...((planned.unsure?.length ?? 0) === 0 ? {} : { marcado: [...planned.unsure!] }),
    ...((planned.notes?.length ?? 0) === 0 ? {} : { notas: [...planned.notes!] }),
  };
}

const reasons = (why: readonly Why[]): Said => joined(why.map((w) => wordOf(WHY_WORDS, w)), '; ');
const touched = (desk: Desk, movements: readonly WrittenMovement[]) => ({
  refs: movements.slice(0, SHOWN).map((m) => desk.ref('movimiento', m.id)),
  show: movements.slice(0, SHOWN).map((m): Piece => ({ kind: 'entity', ref: { type: 'movement', id: m.id } })),
});

function refuse(verdict: Verdict): ToolFault {
  if (verdict.why.includes('nothing')) return new ToolFault('no_se_puede', own('No había nada que cambiar: ya está así.'));
  if (verdict.why.includes('read_only')) return new ToolFault('sin_permiso', own('Esta conexión solo puede leer. La persona cambia el permiso en Cuadra.'));
  return new ToolFault('no_se_puede', phrase`No se puede hacer por aquí: ${reasons(verdict.why)}.`);
}

/** Con la respuesta se guarda qué es cada referencia que lleva: al repetirla, se dan las de la sesión de entonces. */
const GIVEN = '@refs';

/** La respuesta de antes, con lo que ha pasado desde entonces. */
function again(desk: Desk, prior: { status: AgentProposalStatus; reply: string; undone: boolean }): Written {
  const { [GIVEN]: given, ...stored } = storedReply(prior.reply);
  const before = storedReply(desk.refs.renew(desk.ws, JSON.stringify(stored), (given ?? []) as unknown as Given[]));
  const entered = !prior.undone && (prior.status === 'entered' || prior.status === 'accepted');
  const since: Said = prior.undone
    ? own(' Después se deshizo: ahora no está anotado.')
    : prior.status === 'accepted'
      ? own(' La persona la aceptó: ya está anotado.')
      : prior.status === 'discarded'
        ? own(' La persona la descartó: no está anotado.')
        : prior.status === 'expired'
          ? own(' Caducó sin aceptarse: no está anotado.')
          : own('');
  return {
    value: {
      ya_estaba: phrase`Es la misma llamada de hace menos de diez minutos: no se anotó otra vez.${since} Si es otro de verdad, repítela con repetir: true.`,
      ...before,
    },
    outcome: entered ? 'entered' : 'proposed',
    show: [],
  };
}

export async function writeCall(o: {
  cuadra: Writer;
  desk: Desk;
  tool: WritingTool;
  input: Readonly<Record<string, unknown>>;
  door: Door;
  mode: 'do' | 'rehearse';
  /** El `visto` de un ensayo: si ya no sale lo mismo, no se guarda. */
  seen?: string;
}): Promise<Written> {
  const { cuadra, desk, tool, door, mode } = o;
  const level = await door.level(desk.ws);
  if (level === 'read') throw refuse({ go: 'no', why: ['read_only'], changes: 0, voids: 0 });
  if (desk.archived) throw new ToolFault('no_se_puede', own('Ese libro está archivado: se puede leer, pero no anotar en él.'));

  const { repetir, ...input } = o.input;
  const request = sha256Hex(stable([tool.name, desk.ws, input]));
  if (mode === 'do' && repetir !== true) {
    const prior = await cuadra.agentProposals.recent(door.connection, request);
    if (prior !== null) return again(desk, prior);
  }

  const planned = await tool.plan(desk, o.input as never);
  const run = (c: Parameters<typeof runPlan>[0]) => runPlan(c, desk.ws, planned.plan);
  const rehearse = async (): Promise<Composition<unknown>> => {
    const out = await cuadra.compose(door.actor, run, { workspaceId: desk.ws, mode: 'rehearse' });
    if (out.status !== 'rehearsed') throw new Error('no era un ensayo');
    return out;
  };
  const permit = async (): Promise<Permit> => {
    const spent = await cuadra.agentProposals.spent(door.connection);
    return {
      level: await door.level(desk.ws),
      changesLeft: Math.max(0, HOUR.changes - spent.changes),
      voidsLeft: Math.max(0, HOUR.voids - spent.voids),
      maxMinor: (await door.limit(desk.ws)) ?? (await cuadra.agentProposals.usualLimit(desk.ws)),
      ...(door.afterDocument === true ? { afterDocument: true } : {}),
      ...((planned.unsure?.length ?? 0) > 0 ? { unsure: true } : {}),
    };
  };
  const row = (status: 'pending' | 'entered', shown: Composition<unknown>, verdict: Verdict): Omit<NewAgentProposal, 'group'> => ({
    workspaceId: desk.ws, connectionId: door.connection, actor: door.actor, tool: tool.name, request, plan: planned.plan as Plan,
    preview: previewOf(shown, planned.unsure?.map(String), planned.notes?.map(String)), why: verdict.why, status, reply: '', changes: verdict.changes, voids: verdict.voids,
  });

  let shown = await rehearse();
  if (o.seen !== undefined && o.seen !== shown.content) {
    return { value: { estado: own('Cambió desde que se vio: no se guardó nada. Mira lo que saldría ahora y vuelve a pedirlo.'), ...(await describe(desk, shown, planned)), visto: fingerprint(shown.content) }, outcome: 'changed', show: [] };
  }
  let allowed = await permit();
  let verdict = decide(allowed, shown);

  if (mode === 'rehearse') {
    const would =
      verdict.go === 'enter' ? own('Si se hace ahora, entra solo y queda anotado.')
      : verdict.go === 'card' ? phrase`Si se hace ahora, queda en propuesta y no se anota: ${reasons(verdict.why)}.`
      : phrase`No se puede hacer por aquí: ${reasons(verdict.why)}.`;
    return { value: { estado: phrase`Ensayo: no se guardó nada. ${would}`, ...(await describe(desk, shown, planned)), visto: fingerprint(shown.content) }, outcome: 'rehearsed', show: [] };
  }

  const answer = async (id: Id, value: OutObject, outcome: Outcome, show: readonly Piece[] = []): Promise<Written> => {
    await cuadra.agentProposals.setReply(id, JSON.stringify({ ...value, [GIVEN]: desk.refs.mentioned(desk.ws, JSON.stringify(value)) }));
    return { value, outcome, show };
  };

  // Dos vueltas: si entre ensayar y guardar cambió algo, se vuelve a decidir sobre lo nuevo.
  for (let turn = 0; turn < 2 && verdict.go === 'enter'; turn++) {
    const record = cuadra.agentProposals.recording(row('entered', shown, verdict));
    const level = allowed.level;
    // Lo último antes de guardar, dentro de la misma transacción: que siga pudiendo lo que podía al decidir.
    const also: Also = async (tx, done) => {
      if ((await door.level(desk.ws, tx)) !== level) throw new Withdrawn();
      return record.also(tx, done);
    };
    try {
      const done = await cuadra.compose(door.actor, run, { workspaceId: desk.ws, mode: 'commit', expect: shown.print, also });
      if (done.status === 'committed') {
        const { refs, show } = touched(desk, done.movements);
        return answer(record.id, { estado: own(ENTERED), ...(await describe(desk, done, planned)), ...(refs.length === 0 ? {} : { movimientos: refs }) }, 'entered', show);
      }
    } catch (error) {
      if (!(error instanceof Withdrawn)) throw error;
    }
    shown = await rehearse();
    allowed = await permit();
    verdict = decide(allowed, shown);
  }
  if (verdict.go === 'no' || verdict.go === 'screen') throw refuse(verdict);
  // Si algo cambió dos veces seguidas, también espera.
  if (verdict.go === 'enter') verdict = { ...verdict, go: 'card', why: ['doubt'] };

  const id = await cuadra.agentProposals.save({ ...row('pending', shown, verdict), group: null });
  return answer(id, { estado: own(PROPOSED), porque: reasons(verdict.why), ...(await describe(desk, shown, planned)) }, 'proposed');
}
