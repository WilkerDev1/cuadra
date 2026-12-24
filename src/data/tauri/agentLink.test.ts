import { describe, expect, it, vi } from 'vitest';
import { createAgentLink } from './agentLink';
import type { TauriInvoke } from './tauriDriver';

function fakeShell(waiting: boolean) {
  const calls: [string, unknown][] = [];
  let send: (message: { id: number; line: string }) => void = () => undefined;
  const invoke = vi.fn(async (cmd: string, args?: unknown) => {
    calls.push([cmd, args]);
    return cmd === 'bridge_reply' ? waiting : undefined;
  }) as unknown as TauriInvoke;
  const channel = (onMessage: typeof send) => {
    send = onMessage;
    return 'canal';
  };
  return { calls, invoke, channel, send: (message: { id: number; line: string }) => send(message) };
}

describe('agentLink', () => {
  it('avisa de que lo tiene antes de contestar', async () => {
    const shell = fakeShell(true);
    const link = await createAgentLink(shell);
    await link.listen(async (line) => `eco ${line}`);
    expect(shell.calls).toEqual([['bridge_listen', { page: 'canal' }]]);
    shell.send({ id: 4, line: 'hola' });
    await vi.waitFor(() => expect(shell.calls).toHaveLength(3));
    expect(shell.calls.slice(1)).toEqual([
      ['bridge_reply', { id: 4, answer: null }],
      ['bridge_reply', { id: 4, answer: 'eco hola' }],
    ]);
  });

  it('si ya nadie espera la respuesta, no se hace nada: ni se lee ni se apunta', async () => {
    const shell = fakeShell(false);
    const link = await createAgentLink(shell);
    const answer = vi.fn();
    await link.listen(answer);
    shell.send({ id: 1, line: 'tarde' });
    await vi.waitFor(() => expect(shell.calls).toHaveLength(2));
    expect(answer).not.toHaveBeenCalled();
  });
});
