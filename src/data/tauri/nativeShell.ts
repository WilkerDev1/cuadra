// Lo que la cáscara nativa da a la interfaz además del libro. En Android hay un puente propio (`CuadraAndroid`, en
// MainActivity.kt) para lo que Tauri no cubre: color de las barras del sistema, texto compartido, impresión y vibración.

export interface NativeShell {
  platform: 'desktop' | 'android';
  /** Botón Atrás de Android. `canGoBack`: al webview le queda historial. En escritorio nunca se llama. */
  onBack(handler: (canGoBack: boolean) => void): Promise<void>;
  exit(): Promise<void>;
  /** `choice` es lo elegido en la app; `dark` y `color`, lo que se ve ahora (barras de Android). */
  setTheme(theme: { choice: 'light' | 'dark' | null; dark: boolean; color: string }): Promise<void>;
  /** Texto que otra app mandó a Cuadra con «Compartir», incluido el que la abrió. Llega una sola vez. */
  onSharedText(handler: (text: string) => void): void;
  /** El webview de Android no implementa `window.print`; null donde sí funciona. */
  print: (() => void) | null;
  /** La vibración de Android, que obedece al ajuste del teléfono y no pide permiso; null fuera de Android. */
  haptic: ((kind: 'key' | 'hold' | 'stamp' | 'warn') => void) | null;
}

interface AndroidBridge {
  setBars(dark: boolean, color: string): void;
  /** Devuelve el texto pendiente y lo olvida; '' si no hay. */
  takeSharedText(): string;
  print(): void;
  haptic(kind: string): void;
}

export const SHARED_EVENT = 'cuadra:compartido';

export interface NativeShellDeps {
  bridge?: AndroidBridge | null;
  target?: Pick<EventTarget, 'addEventListener'>;
  app?: () => Promise<Pick<typeof import('@tauri-apps/api/app'), 'exit' | 'onBackButtonPress' | 'setTheme'>>;
}

export function createNativeShell(deps: NativeShellDeps = {}): NativeShell {
  const app = deps.app ?? (() => import('@tauri-apps/api/app'));
  const bridge = deps.bridge === undefined ? ((globalThis as { CuadraAndroid?: AndroidBridge }).CuadraAndroid ?? null) : deps.bridge;
  const target = deps.target ?? globalThis;
  return {
    platform: bridge === null ? 'desktop' : 'android',
    async onBack(handler) {
      if (bridge === null) return;
      await (await app()).onBackButtonPress(({ canGoBack }) => handler(canGoBack));
    },
    exit: async () => (await app()).exit(),
    async setTheme({ choice, dark, color }) {
      if (bridge === null) await (await app()).setTheme(choice);
      else bridge.setBars(dark, color);
    },
    onSharedText(handler) {
      if (bridge === null) return;
      const take = (): void => {
        const text = bridge.takeSharedText().trim();
        if (text !== '') handler(text);
      };
      target.addEventListener(SHARED_EVENT, take);
      take();
    },
    print: bridge === null ? null : () => bridge.print(),
    haptic: bridge === null ? null : (kind) => bridge.haptic(kind),
  };
}
