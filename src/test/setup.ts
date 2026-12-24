// Entorno común de Vitest: zona horaria fija para que las pruebas de fechas no dependan de la máquina.
import { afterAll, afterEach, expect, vi } from 'vitest';
import type * as Events from '../core/events';
import { listener, takeUnannounced, takeUntouched } from './tablesWritten';

process.env['TZ'] = 'America/Santo_Domingo';

// Todo guardado hecho con el arnés avisa de todo lo que cambia (tablesWritten.ts): si no, una pantalla se queda atrás.
// Se oye cualquier bus, también el de las pruebas que arman su propio servicio.
vi.mock('../core/events', async (original) => {
  const real = await original<typeof Events>();
  const createEventBus: typeof Events.createEventBus = (opts) => {
    const bus = real.createEventBus(opts);
    const heard = listener();
    return {
      subscribe: (listener) => bus.subscribe(listener),
      emit: (e) => {
        heard(e);
        bus.emit(e);
      },
      get size() {
        return bus.size;
      },
    };
  };
  return { ...real, createEventBus };
});

afterEach(() => {
  expect(takeUntouched()).toEqual([]);
});
afterAll(() => {
  expect(takeUnannounced()).toEqual([]);
});
