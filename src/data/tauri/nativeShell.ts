// Lo que la cáscara nativa da a la interfaz además del libro. En Android hay un puente propio (`CuadraAndroid`, en
// MainActivity.kt) para lo que Tauri no cubre: color de las barras del sistema, lo compartido desde otra app, impresión y vibración.

export interface NativeShell {
  platform: 'desktop' | 'android';
  /** Botón Atrás de Android. `canGoBack`: al webview le queda historial. En escritorio nunca se llama. */
  onBack(handler: (canGoBack: boolean) => void): Promise<void>;
  exit(): Promise<void>;
  /** `choice` es lo elegido en la app; `dark` y `color`, lo que se ve ahora (barras de Android). */
  setTheme(theme: { choice: 'light' | 'dark' | null; dark: boolean; color: string }): Promise<void>;
  /** Texto que otra app mandó a Cuadra con «Compartir», incluido el que la abrió. Llega una sola vez. */
  onSharedText(handler: (text: string) => void): void;
  /** Archivo que otra app mandó con «Compartir». `null`: no se pudo leer. `'big'`: pasa del tope y no se copió. */
  onSharedFile(handler: (file: File | 'big' | null) => void): void;
  /** El webview de Android no implementa `window.print`; null donde sí funciona. */
  print: (() => void) | null;
  /** La vibración de Android, que obedece al ajuste del teléfono y no pide permiso; null fuera de Android. */
  haptic: ((kind: 'key' | 'hold' | 'stamp' | 'warn') => void) | null;
}

interface AndroidBridge {
  setBars(dark: boolean, color: string): void;
  /** Devuelve el texto pendiente y lo olvida; '' si no hay. */
  takeSharedText(): string;
  /** Los datos del archivo pendiente en JSON (`SharedFileInfo`), y se queda listo para leerse; '' si no hay. */
  takeSharedFile(): string;
  /** Un trozo del archivo desde `offset`, en base64; '' al llegar al final. */
  readSharedFile(offset: number): string;
  dropSharedFile(): void;
  print(): void;
  haptic(kind: string): void;
}

interface SharedFileInfo {
  name: string;
  type: string;
  /** Negativo: no se pudo copiar; `TOO_BIG`, por enorme. */
  size: number;
}

/** El mismo número que en MainActivity.kt. */
const TOO_BIG = -2;

/** El archivo entero, trozo a trozo: por el puente solo pasan textos, y uno de varios MB de una vez lo ahoga. */
async function readShared(bridge: AndroidBridge, info: SharedFileInfo): Promise<File | 'big' | null> {
  try {
    if (info.size === TOO_BIG) return 'big';
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let read = 0; read < info.size; ) {
      const chunk = Uint8Array.from(atob(bridge.readSharedFile(read)), (c) => c.charCodeAt(0));
      if (chunk.length === 0) return null;
      parts.push(chunk);
      read += chunk.length;
      await new Promise((done) => setTimeout(done));
    }
    return info.size < 0 ? null : new File(parts, info.name, { type: info.type });
  } finally {
    bridge.dropSharedFile();
  }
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
        // Sin recortar: quien lo recibe tiene que ver su largo de verdad para saber si llegó entero.
        const text = bridge.takeSharedText();
        if (text.trim() !== '') handler(text);
      };
      target.addEventListener(SHARED_EVENT, take);
      take();
    },
    onSharedFile(handler) {
      if (bridge === null) return;
      // De uno en uno: la copia es siempre el mismo archivo, y pedir otro a media lectura la cambiaría por la suya.
      let reading = Promise.resolve();
      const next = async (): Promise<void> => {
        const info = bridge.takeSharedFile();
        if (info !== '') handler(await readShared(bridge, JSON.parse(info) as SharedFileInfo).catch(() => null));
      };
      const take = (): void => void (reading = reading.then(next, next));
      target.addEventListener(SHARED_EVENT, take);
      take();
    },
    print: bridge === null ? null : () => bridge.print(),
    haptic: bridge === null ? null : (kind) => bridge.haptic(kind),
  };
}
