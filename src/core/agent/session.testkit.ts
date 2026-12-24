// Los cuatro libros de ejemplo con una sesión cada uno, para las pruebas del asistente.
import { expect } from 'vitest';
import { agentSession } from '../../app/data/agent';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { DemoProfileId } from '../services/demo';
import type { Id } from '../types';
import type { AnyCuadra } from './coverage';
import { QUESTIONS_TODAY } from './questions.testkit';
import type { AgentSession } from './session';

export const DEMOS = ['colmado', 'despacho', 'personal', 'iglesia'] as const satisfies readonly DemoProfileId[];

export type Json = Record<string, unknown>;
export interface Demos extends TestCuadra {
  spaces: Record<DemoProfileId, Id>;
  session: (libro: DemoProfileId) => AgentSession;
  /** La respuesta leída. Falla si la herramienta dio un error. */
  ask: (libro: DemoProfileId, tool: string, input: unknown) => Promise<Json>;
}

/** La marca de las sesiones de prueba: siempre la misma, para que las respuestas se puedan escribir enteras. */
export const MARK = 'zz22';
export const ref = (prefix: string, n: number): string => `${prefix}_${MARK}_${n}`;
/** Una sesión que no se calla un fallo del programa. */
export const strictSession = (t: Pick<TestCuadra, 'clock'> & { cuadra: AnyCuadra }, spaces: () => readonly Id[], mark = MARK): AgentSession =>
  agentSession({
    mark,
    cuadra: t.cuadra,
    clock: t.clock,
    spaces,
    onFault: (error) => {
      throw error;
    },
  });

export async function openDemos(wrap: (t: TestCuadra) => AnyCuadra = (t) => t.cuadra): Promise<Demos> {
  const t = await createTestCuadra({ today: QUESTIONS_TODAY });
  const spaces = {} as Record<DemoProfileId, Id>;
  for (const profile of DEMOS) spaces[profile] = (await t.cuadra.demo.seed(profile)).value.workspace.id;
  const cuadra = wrap(t);
  const sessions = new Map(DEMOS.map((p) => [p, strictSession({ cuadra, clock: t.clock }, () => [spaces[p]])] as const));
  const session = (libro: DemoProfileId): AgentSession => sessions.get(libro as (typeof DEMOS)[number])!;
  return {
    ...t,
    spaces,
    session,
    async ask(libro, tool, input) {
      const reply = await session(libro).call(tool, input);
      expect(reply.ok, reply.text).toBe(true);
      return JSON.parse(reply.text) as Json;
    },
  };
}
