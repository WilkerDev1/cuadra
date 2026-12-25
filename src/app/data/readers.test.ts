import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepForLater } from './readers';

let online = true;
let controller: object | null = {};
let connection: { saveData?: boolean } | undefined;
const page = new EventTarget();

beforeEach(() => {
  online = true;
  controller = {};
  connection = undefined;
  vi.stubGlobal('navigator', { get onLine() { return online; }, get connection() { return connection; }, serviceWorker: { get controller() { return controller; } } });
  vi.stubGlobal('requestIdleCallback', (go: () => void) => go());
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
});
afterEach(() => vi.unstubAllGlobals());

describe('guardar un lector para luego', () => {
  it('se trae una vez por sesión; si falla, se vuelve a intentar', async () => {
    const bring = vi.fn().mockRejectedValueOnce(new Error('se cortó')).mockResolvedValue(undefined);
    keepForLater('uno', bring);
    keepForLater('uno', bring);
    expect(bring).toHaveBeenCalledTimes(1);
    await new Promise((done) => setTimeout(done));
    keepForLater('uno', bring);
    keepForLater('uno', bring);
    expect(bring).toHaveBeenCalledTimes(2);
  });

  it('sin conexión no se pide: espera a que vuelva', () => {
    online = false;
    const bring = vi.fn().mockResolvedValue(undefined);
    keepForLater('dos', bring);
    keepForLater('dos', bring);
    expect(bring).not.toHaveBeenCalled();
    online = true;
    page.dispatchEvent(new Event('online'));
    page.dispatchEvent(new Event('online'));
    expect(bring).toHaveBeenCalledTimes(1);
  });

  it('ni con el ahorro de datos, ni donde nadie lo guardaría', () => {
    const bring = vi.fn().mockResolvedValue(undefined);
    connection = { saveData: true };
    keepForLater('tres', bring);
    connection = undefined;
    controller = null;
    keepForLater('tres', bring);
    expect(bring).not.toHaveBeenCalled();
  });
});
