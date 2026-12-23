import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { systemClock, type Id, type IsoDate } from '../../core';
import { createTestCuadra, FixedClock } from '../../test/harness';
import { msToNextDay, TICK_MS, watchDay, type DayWatch } from './watchDay';

/** Página de mentira: visibilidad y foco a mano; los temporizadores son los de Vitest. */
function fakePage(visible = true) {
  const on = { window: new Map<string, Set<() => void>>(), document: new Map<string, Set<() => void>>() };
  const wire = (map: Map<string, Set<() => void>>) => ({
    addEventListener: (name: string, fn: () => void) => void map.set(name, (map.get(name) ?? new Set()).add(fn)),
    removeEventListener: (name: string, fn: () => void) => void map.get(name)?.delete(fn),
  });
  const document = { visibilityState: visible ? 'visible' : 'hidden', ...wire(on.document) };
  const fire = (map: Map<string, Set<() => void>>, name: string) => map.get(name)?.forEach((fn) => fn());
  return {
    page: { document, ...wire(on.window) } as never,
    focus: () => fire(on.window, 'focus'),
    show(value: boolean) {
      document.visibilityState = value ? 'visible' : 'hidden';
      fire(on.document, 'visibilitychange');
    },
    listeners: () => [...on.window.values(), ...on.document.values()].reduce((n, s) => n + s.size, 0),
  };
}

let watch: DayWatch | undefined;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  watch?.stop();
  watch = undefined;
  vi.useRealTimers();
  process.env['TZ'] = 'America/Santo_Domingo';
});
const flush = () => vi.advanceTimersByTimeAsync(0);

function start(opts: { at: string; visible?: boolean; open?: boolean; spaces?: () => Id[]; runDue?: (id: Id) => Promise<unknown> }) {
  vi.setSystemTime(new Date(opts.at));
  const fake = fakePage(opts.visible ?? true);
  const days: IsoDate[] = [];
  const due: string[] = [];
  const errors: unknown[] = [];
  const activeWorkspaces = vi.fn(async () => (opts.spaces ?? (() => ['w1', 'w2']))());
  watch = watchDay({
    clock: systemClock,
    page: fake.page,
    onDayChange: (d) => void days.push(d),
    activeWorkspaces,
    runDue: async (id) => {
      due.push(`${id} ${systemClock.today()}`);
      await opts.runDue?.(id);
    },
    onError: (e) => void errors.push(e),
  });
  if (opts.open !== false) watch.setOpen(true);
  return { ...fake, days, due, errors, activeWorkspaces, watch };
}

describe('cambio de día', () => {
  it('al abrir registra lo vencido de cada espacio, una vez', async () => {
    const w = start({ at: '2026-12-22T14:00:00-04:00' });
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22', 'w2 2026-12-22']);
    w.focus();
    w.show(false);
    w.show(true);
    await vi.advanceTimersByTimeAsync(3 * 60 * TICK_MS);
    expect(w.due).toHaveLength(2);
    expect(w.activeWorkspaces).toHaveBeenCalledTimes(1);
    expect(w.days).toEqual([]);
  });

  it.each([
    ['a la vista', true],
    ['oculta', false],
  ])('de 23:59 a 00:01, %s, pasa al día nuevo una sola vez', async (_, visible) => {
    const w = start({ at: '2026-12-22T23:59:00-04:00', visible });
    await flush();
    w.due.length = 0;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(w.days).toEqual([]);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(w.days).toEqual(['2026-12-23']);
    expect(w.due).toEqual(['w1 2026-12-23', 'w2 2026-12-23']);
    w.focus();
    w.show(true);
    await flush();
    expect(w.due).toHaveLength(2);
  });

  it('un aparato que durmió toda la noche se pone al día al volver, por cualquiera de los tres caminos', async () => {
    for (const back of ['focus', 'visible', 'tick'] as const) {
      const w = start({ at: '2026-12-22T22:00:00-04:00' });
      await flush();
      w.due.length = 0;
      // Dormido no corre ningún temporizador: el reloj salta y la app no recibió nada.
      vi.setSystemTime(new Date('2026-12-24T07:30:00-04:00'));
      if (back === 'focus') w.focus();
      else if (back === 'visible') w.show(true);
      else await vi.advanceTimersByTimeAsync(TICK_MS);
      await flush();
      expect(w.days, back).toEqual(['2026-12-24']);
      expect(w.due, back).toEqual(['w1 2026-12-24', 'w2 2026-12-24']);
      w.watch.stop();
    }
  });

  it('al cruzar de zona manda la fecha local, también hacia atrás', async () => {
    const w = start({ at: '2026-12-23T00:30:00-04:00' });
    await flush();
    process.env['TZ'] = 'America/Los_Angeles'; // aquí todavía es 22
    w.focus();
    await flush();
    expect(w.days).toEqual(['2026-12-22']);
    process.env['TZ'] = 'Europe/Madrid';
    w.focus();
    await flush();
    expect(w.days).toEqual(['2026-12-22', '2026-12-23']);
  });

  it('el día que cambia la hora tiene 23 o 25 horas, y puede empezar a la una', () => {
    const hours = (y: number, m: number, d: number) => msToNextDay(new Date(y, m - 1, d)) / 3_600_000;
    expect(hours(2026, 3, 8)).toBe(24); // Santo Domingo no cambia
    process.env['TZ'] = 'America/New_York';
    expect(hours(2026, 3, 8)).toBe(23);
    expect(hours(2026, 11, 1)).toBe(25);
    process.env['TZ'] = 'America/Santiago'; // la medianoche del 6 de septiembre no existe: el día empieza a la 1:00
    const next = new Date(new Date(2026, 8, 5, 12).getTime() + msToNextDay(new Date(2026, 8, 5, 12)));
    expect([next.getDate(), next.getHours()]).toEqual([6, 1]);
  });

  it('bloqueada no escribe: la fecha cambia y lo vencido espera a que se abra', async () => {
    const w = start({ at: '2026-12-22T23:00:00-04:00', open: false });
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(w.days).toEqual(['2026-12-23']);
    expect(w.due).toEqual([]);
    w.watch.setOpen(true);
    await flush();
    expect(w.due).toEqual(['w1 2026-12-23', 'w2 2026-12-23']);
  });

  it('si se bloquea a mitad, no sigue con los demás espacios hasta que se abra', async () => {
    let release = () => {};
    const w = start({ at: '2026-12-22T14:00:00-04:00', runDue: () => new Promise<void>((r) => (release = r)) });
    await flush();
    w.watch.setOpen(false);
    release();
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22']);
    w.watch.setOpen(true);
    await flush();
    release();
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22', 'w2 2026-12-22']);
  });

  it('un libro que no se deja escribir no para los demás espacios, y se reintenta al volver, no cada minuto', async () => {
    let full = true;
    const w = start({
      at: '2026-12-22T14:00:00-04:00',
      runDue: async (id) => {
        if (id === 'w1' && full) throw new Error('database or disk is full');
      },
    });
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22', 'w2 2026-12-22']);
    expect(w.errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * TICK_MS);
    expect(w.errors).toHaveLength(1);
    full = false;
    w.focus();
    await flush();
    expect(w.due.slice(2)).toEqual(['w1 2026-12-22']);
  });

  it('la medianoche que cae a mitad de una pasada no se pierde', async () => {
    let release = () => {};
    const w = start({ at: '2026-12-22T23:59:30-04:00', spaces: () => ['w1'], runDue: () => new Promise<void>((r) => (release = r)) });
    await flush();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(w.due).toEqual(['w1 2026-12-22']);
    release();
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22', 'w1 2026-12-23']);
  });

  it('un espacio nuevo no espera a mañana; tras restaurar, todos vuelven a pasar', async () => {
    const spaces = ['w1'];
    const w = start({ at: '2026-12-22T14:00:00-04:00', spaces: () => spaces });
    await flush();
    spaces.push('w2');
    w.watch.spacesChanged();
    await flush();
    expect(w.due).toEqual(['w1 2026-12-22', 'w2 2026-12-22']);
    w.watch.bookReplaced();
    await flush();
    expect(w.due).toHaveLength(4);
  });

  it('al parar no deja ni temporizadores ni oyentes, y calla el error del libro que se cerró', async () => {
    let fail: (e: Error) => void = () => {};
    const w = start({ at: '2026-12-22T14:00:00-04:00', runDue: () => new Promise((_, r) => (fail = r)) });
    await flush();
    w.watch.stop();
    fail(new Error('database_released'));
    await flush();
    expect(w.errors).toEqual([]);
    expect(w.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('con el libro de verdad', () => {
  it('el alquiler automático del día 1 se anota una vez, aunque se vuelva a la app diez veces o se abra dos', async () => {
    vi.useRealTimers();
    const h = await createTestCuadra({ today: '2026-06-30' });
    const template = await h.cuadra.templates.apply('blanco', { name: 'Casa' });
    const ws = template.value.id;
    const account = (await h.cuadra.accounts.list(ws))[0]!;
    await h.cuadra.schedules.create({
      workspaceId: ws, kind: 'expense', accountId: account.id, amountMinor: 1_500_000, description: 'Alquiler', values: {},
      rule: { freq: 'month', every: 1, days: [1], weekend: 'keep', startDate: '2026-07-01', endDate: null, maxTimes: null }, mode: 'auto',
    });
    const clock = h.clock as FixedClock;
    const fake = fakePage();
    const open = () => {
      const w = watchDay({
        clock, page: fake.page, onDayChange: () => {},
        activeWorkspaces: async () => (await h.cuadra.workspaces.list()).map((x) => x.id),
        runDue: (id) => h.cuadra.schedules.runDue(id),
        onError: (e) => { throw e; },
      });
      w.setOpen(true);
      return w;
    };
    const rents = async () => (await h.cuadra.queries.listTransactions(ws, { filter: { period: { preset: 'all' }, text: 'Alquiler' } })).items.length;
    const first = open();
    await vi.waitFor(async () => expect((await h.cuadra.schedules.list(ws))[0]!.next?.date).toBe('2026-07-01'));
    expect(await rents()).toBe(0);
    clock.setToday('2026-07-01');
    const second = open(); // dos vigilantes a la vez: lo que haría una segunda ventana justo al ceder el libro
    for (let i = 0; i < 10; i++) fake.focus();
    await vi.waitFor(async () => expect(await rents()).toBe(1));
    first.stop();
    second.stop();
    const third = open();
    await new Promise((r) => setTimeout(r, 50));
    expect(await rents()).toBe(1);
    third.stop();
    await h.driver.close();
  });
});
