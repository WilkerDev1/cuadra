// Lo que cruza el enlace con el ayudante: una línea JSON de ida y una de vuelta. Llega de otro proceso, así que se
// comprueba entero antes de dárselo a la puerta. La misma forma está en src-tauri/puente/src/proto.rs.
import { FACES } from '../services/connections';
import { CALL_MODES, EXIT, type Gate, type GateAnswer, type GateRequest } from './gateway';

export const WIRE_VERSION = 1;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readAsk(raw: unknown): GateRequest['ask'] | null {
  if (!isObj(raw)) return null;
  const { screen, space, tool, input } = raw;
  switch (raw['do']) {
    case 'status':
    case 'tools':
      return { do: raw['do'] };
    case 'call': {
      const { seen } = raw;
      const mode = CALL_MODES.find((m) => m === raw['mode']);
      if (typeof tool !== 'string' || (raw['mode'] !== undefined && mode === undefined) || (seen !== undefined && typeof seen !== 'string')) return null;
      return { do: 'call', tool, input, ...(mode === undefined ? {} : { mode }), ...(seen === undefined ? {} : { seen }) };
    }
    case 'open':
      if (typeof screen !== 'string' || (space !== undefined && typeof space !== 'string')) return null;
      return { do: 'open', screen, ...(space === undefined ? {} : { space }) };
    default:
      return null;
  }
}

/** `version`: habla otra; `shape`: no es un pedido. */
export function readRequest(line: string): GateRequest | 'version' | 'shape' {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return 'shape';
  }
  if (!isObj(raw)) return 'shape';
  if (raw['v'] !== WIRE_VERSION) return 'version';
  const face = FACES.find((f) => f === raw['face']);
  const ask = readAsk(raw['ask']);
  const client = raw['client'] ?? null;
  if (typeof raw['key'] !== 'string' || face === undefined || ask === null || (client !== null && typeof client !== 'string')) return 'shape';
  return { key: raw['key'], face, client, ask };
}

const refuse = (error: string, mensaje: string): GateAnswer => ({ code: EXIT.failed, text: JSON.stringify({ error, mensaje }) });
const SAID = {
  version: refuse('otra_version', 'Este programa usa otra versión del ayudante de Cuadra. Ciérralo, ábrelo y vuelve a pedirlo.'),
  shape: refuse('pedido_ilegible', 'Cuadra no entendió el pedido.'),
} as const;

/** La línea de vuelta. Nunca lanza. */
export async function answerLine(gate: Gate, line: string): Promise<string> {
  const request = readRequest(line);
  return JSON.stringify(typeof request === 'string' ? SAID[request] : await gate.answer(request));
}
