import { describe, expect, it, vi } from 'vitest';
import { EXIT, type Gate } from './gateway';
import { answerLine, readRequest } from './wire';

const ok = { v: 1, key: 'cuadra_x', face: 'mcp', client: 'claude-code 2.1', ask: { do: 'status' } };
const line = (patch: object) => JSON.stringify({ ...ok, ...patch });

describe('lo que cruza el enlace', () => {
  it('lee los cuatro pedidos y nada más de lo que traigan', () => {
    const { v: _v, ...request } = ok;
    expect(readRequest(line({ extra: 1 }))).toEqual(request);
    expect(readRequest(line({ ask: { do: 'tools', tool: 'x' } }))).toEqual({ ...request, ask: { do: 'tools' } });
    expect(readRequest(line({ face: 'cli', client: undefined, ask: { do: 'call', tool: 'uno', input: { a: 1 } } }))).toEqual({ ...request, face: 'cli', client: null, ask: { do: 'call', tool: 'uno', input: { a: 1 } } });
    expect(readRequest(line({ ask: { do: 'open', screen: 'cuentas' } }))).toEqual({ ...request, ask: { do: 'open', screen: 'cuentas' } });
    expect(readRequest(line({ ask: { do: 'open', screen: 'cuentas', space: 'Casa' } }))).toEqual({ ...request, ask: { do: 'open', screen: 'cuentas', space: 'Casa' } });
  });

  it.each([
    ['', 'shape'],
    ['[]', 'shape'],
    ['null', 'shape'],
    [line({ v: 2 }), 'version'],
    [line({ v: undefined }), 'version'],
    [line({ key: 7 }), 'shape'],
    [line({ face: 'web' }), 'shape'],
    [line({ client: {} }), 'shape'],
    [line({ ask: null }), 'shape'],
    [line({ ask: { do: 'write' } }), 'shape'],
    [line({ ask: { do: 'call' } }), 'shape'],
    [line({ ask: { do: 'open' } }), 'shape'],
    [line({ ask: { do: 'open', screen: 'x', space: 3 } }), 'shape'],
  ])('%s → %s, y no llega a la puerta', async (raw, why) => {
    const gate: Gate = { answer: vi.fn() };
    expect(readRequest(raw)).toBe(why);
    expect(JSON.parse(await answerLine(gate, raw))).toMatchObject({ code: EXIT.failed });
    expect(gate.answer).not.toHaveBeenCalled();
  });

  it('la respuesta de la puerta sale tal cual, en una línea', async () => {
    const answer = { code: EXIT.done, text: '{"nota":"dos\\nlíneas"}' } as const;
    const back = await answerLine({ answer: async () => answer }, line({}));
    expect(back).not.toContain('\n');
    expect(JSON.parse(back)).toEqual(answer);
  });
});
