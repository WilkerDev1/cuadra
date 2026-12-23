import { afterEach, describe, expect, it, vi } from 'vitest';
import { haptic, setHapticEngine } from './haptics';

afterEach(() => {
  setHapticEngine(null);
  vi.unstubAllGlobals();
});

function phone(hasBeenActive = true) {
  const vibrate = vi.fn(() => true);
  vi.stubGlobal('navigator', { vibrate, userActivation: { hasBeenActive } });
  return vibrate;
}

describe('haptic', () => {
  it('en la web, cada gesto con su patrón', () => {
    const vibrate = phone();
    haptic('key');
    haptic('stamp');
    expect(vibrate.mock.calls).toEqual([[8], [[6, 40, 10]]]);
  });

  it('antes del primer toque calla: el navegador lo rechazaría', () => {
    const vibrate = phone(false);
    haptic('stamp');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('sin vibración en el equipo no pasa nada', () => {
    vi.stubGlobal('navigator', {});
    expect(() => haptic('warn')).not.toThrow();
  });

  it('con motor propio, la web calla', () => {
    const vibrate = phone();
    const native = vi.fn();
    setHapticEngine(native);
    haptic('warn');
    expect(native).toHaveBeenCalledExactlyOnceWith('warn');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('si el motor falla, la pantalla sigue', () => {
    phone();
    setHapticEngine(() => {
      throw new Error('puente cerrado');
    });
    expect(() => haptic('key')).not.toThrow();
  });
});
