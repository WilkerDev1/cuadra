// El puente con otras IA, del lado de la página (src-tauri/src/bridge.rs). Aquí solo se lleva y se trae: quién puede
// preguntar y qué se contesta lo decide src/core/agent/gateway.ts.
import type { AgentLink } from '../../core/ports';
import type { TauriInvoke } from './tauriDriver';

interface Incoming {
  id: number;
  line: string;
}
export interface AgentLinkDeps {
  invoke?: TauriInvoke;
  /** El canal por el que Rust manda los pedidos. */
  channel?: (onMessage: (message: Incoming) => void) => unknown;
}

export async function createAgentLink(deps: AgentLinkDeps = {}): Promise<AgentLink> {
  const api = deps.invoke === undefined || deps.channel === undefined ? await import('@tauri-apps/api/core') : undefined;
  const invoke: TauriInvoke = deps.invoke ?? api!.invoke;
  const channel = deps.channel ?? ((onMessage) => new api!.Channel<Incoming>(onMessage));
  return {
    async listen(answer) {
      const serve = async ({ id, line }: Incoming): Promise<void> => {
        // Primero, que lo tiene: si no llega esta señal, Rust sabe que el sistema durmió la ventana. Y si ya nadie espera, no se hace.
        if (await invoke<boolean>('bridge_reply', { id, answer: null })) await invoke('bridge_reply', { id, answer: await answer(line) });
      };
      await invoke('bridge_listen', { page: channel((message) => void serve(message).catch(() => undefined)) });
    },
    look: (key) => invoke('bridge_programs', { key }),
    connect: (id, key) => invoke('bridge_connect', { id, key }),
    disconnect: (id) => invoke('bridge_disconnect', { id }),
    connectTerminal: (key) => invoke('bridge_connect_terminal', { key }),
    disconnectTerminal: () => invoke('bridge_disconnect_terminal'),
  };
}
