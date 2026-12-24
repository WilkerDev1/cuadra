import { describe, expect, it, vi } from 'vitest';
import { createNativeShell, SHARED_EVENT } from './nativeShell';

function fakeApp() {
  const app = { exit: vi.fn(async () => undefined), setTheme: vi.fn(async () => undefined), onBackButtonPress: vi.fn() };
  return { app, load: async () => app as never };
}

describe('nativeShell', () => {
  it('en escritorio: el tema va a Tauri y no hay Atrás, texto compartido, impresión ni vibración propias', async () => {
    const { app, load } = fakeApp();
    const shell = createNativeShell({ bridge: null, app: load });
    await shell.setTheme({ choice: 'dark', dark: true, color: '#000000' });
    await shell.onBack(() => undefined);
    shell.onSharedText(() => expect.unreachable());
    expect(shell.platform).toBe('desktop');
    expect(app.setTheme).toHaveBeenCalledWith('dark');
    expect(app.onBackButtonPress).not.toHaveBeenCalled();
    expect(shell.print).toBeNull();
    expect(shell.haptic).toBeNull();
  });

  it('en Android: barras, vibración, Atrás y texto compartido, que se entrega una sola vez', async () => {
    const { app, load } = fakeApp();
    const target = new EventTarget();
    let pending = '  pagué 500 de luz ';
    const bridge = {
      setBars: vi.fn(),
      print: vi.fn(),
      haptic: vi.fn(),
      takeSharedText: () => {
        const text = pending;
        pending = '';
        return text;
      },
      takeSharedFile: () => '',
      readSharedFile: () => '',
      dropSharedFile: vi.fn(),
    };
    const shell = createNativeShell({ bridge, target, app: load });
    await shell.setTheme({ choice: null, dark: true, color: '#0f1d15' });
    expect(bridge.setBars).toHaveBeenCalledWith(true, '#0f1d15');
    expect(app.setTheme).not.toHaveBeenCalled();

    const seen: string[] = [];
    shell.onSharedText((text) => seen.push(text));
    target.dispatchEvent(new Event(SHARED_EVENT));
    // Sin recortar: quien lo recibe mide el texto entero y lo recorta él.
    expect(seen).toEqual(['  pagué 500 de luz ']);
    pending = 'otro';
    target.dispatchEvent(new Event(SHARED_EVENT));
    expect(seen).toEqual(['  pagué 500 de luz ', 'otro']);

    shell.haptic?.('stamp');
    expect(bridge.haptic).toHaveBeenCalledExactlyOnceWith('stamp');

    const back = vi.fn();
    await shell.onBack(back);
    app.onBackButtonPress.mock.calls[0]![0]({ canGoBack: true });
    expect(back).toHaveBeenCalledWith(true);
  });

  it('un archivo compartido pasa a trozos por el puente y se borra al terminar; si no se pudo leer, se sabe', async () => {
    const bytes = Uint8Array.from({ length: 700 }, (_, i) => i % 256);
    const target = new EventTarget();
    let info = JSON.stringify({ name: 'ventas.xlsx', type: 'application/x', size: 700 });
    const bridge = {
      setBars: vi.fn(),
      print: vi.fn(),
      haptic: vi.fn(),
      takeSharedText: () => '',
      takeSharedFile: () => {
        const now = info;
        info = '';
        return now;
      },
      readSharedFile: (at: number) => btoa(String.fromCharCode(...bytes.slice(at, at + 256))),
      dropSharedFile: vi.fn(),
    };
    const shell = createNativeShell({ bridge, target, app: fakeApp().load });
    const seen: Array<File | 'big' | null> = [];
    shell.onSharedFile((file) => seen.push(file));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ name: 'ventas.xlsx', type: 'application/x', size: 700 });
    expect(new Uint8Array(await (seen[0] as File).arrayBuffer())).toEqual(bytes);
    expect(bridge.dropSharedFile).toHaveBeenCalledOnce();
    info = JSON.stringify({ name: 'x', type: '', size: -1 });
    target.dispatchEvent(new Event(SHARED_EVENT));
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toBeNull();
    // Se corta a medias (el otro programa lo borró): tampoco entra un archivo mocho.
    info = JSON.stringify({ name: 'x', type: '', size: 900 });
    target.dispatchEvent(new Event(SHARED_EVENT));
    await vi.waitFor(() => expect(seen).toHaveLength(3));
    expect(seen[2]).toBeNull();
    // Enorme: Android no lo copió, y se sabe por qué.
    info = JSON.stringify({ name: 'x', type: '', size: -2 });
    target.dispatchEvent(new Event(SHARED_EVENT));
    await vi.waitFor(() => expect(seen).toHaveLength(4));
    expect(seen[3]).toBe('big');
    expect(bridge.dropSharedFile).toHaveBeenCalledTimes(4);
  });

  it('otro archivo compartido a media lectura espera su turno: ninguno sale mezclado', async () => {
    const target = new EventTarget();
    // Como en Android: una sola copia en disco, que se pisa al pedir la siguiente.
    const waiting = ['AAAAAA'];
    let copy = '';
    const bridge = {
      setBars: vi.fn(), takeSharedText: () => '', print: vi.fn(), haptic: vi.fn(),
      takeSharedFile: () => {
        const text = waiting.shift();
        if (text === undefined) return '';
        copy = text;
        return JSON.stringify({ name: `${text[0]}.csv`, type: 'text/csv', size: text.length });
      },
      readSharedFile: (offset: number) => btoa(copy.slice(offset, offset + 2)),
      dropSharedFile: () => void (copy = ''),
    };
    const seen: string[] = [];
    createNativeShell({ bridge, target, app: fakeApp().load }).onSharedFile((file) => void (file as File).text().then((text) => seen.push(text)));
    await Promise.resolve();
    waiting.push('BBBBBB');
    target.dispatchEvent(new Event(SHARED_EVENT));
    await vi.waitFor(() => expect(seen).toEqual(['AAAAAA', 'BBBBBB']));
  });
});
