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
    };
    const shell = createNativeShell({ bridge, target, app: load });
    await shell.setTheme({ choice: null, dark: true, color: '#0f1d15' });
    expect(bridge.setBars).toHaveBeenCalledWith(true, '#0f1d15');
    expect(app.setTheme).not.toHaveBeenCalled();

    const seen: string[] = [];
    shell.onSharedText((text) => seen.push(text));
    target.dispatchEvent(new Event(SHARED_EVENT));
    expect(seen).toEqual(['pagué 500 de luz']);
    pending = 'otro';
    target.dispatchEvent(new Event(SHARED_EVENT));
    expect(seen).toEqual(['pagué 500 de luz', 'otro']);

    shell.haptic?.('stamp');
    expect(bridge.haptic).toHaveBeenCalledExactlyOnceWith('stamp');

    const back = vi.fn();
    await shell.onBack(back);
    app.onBackButtonPress.mock.calls[0]![0]({ canGoBack: true });
    expect(back).toHaveBeenCalledWith(true);
  });
});
