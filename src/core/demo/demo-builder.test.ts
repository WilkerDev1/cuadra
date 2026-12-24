// «Ver un ejemplo» con un constructor: cada libro se arma aparte y entra de una vez. Tiene que dar el mismo libro que
// anotarlo aquí guardado a guardado, el primero se puede usar antes de que lleguen los demás, y cerrar a medias no
// deja nada a medio llenar.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { digestBook, dumpBook } from '../../test/demoBook';
import { scratchBuilder, wasmBuilder } from '../../test/demoBuilder';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { DemoBuilder, DemoProfileId, DemoProgress } from '../index';
import type { ChangeEvent } from '../events';

const ANCHOR = '2026-11-27';
const PROFILES: readonly DemoProfileId[] = ['colmado', 'despacho', 'personal', 'iglesia'];
/** Para lo que va de cuándo entra cada libro y no de qué lleva: libros de tres meses, que se anotan en poco. */
const SHORT = { months: 3 } as const;

const names = async (h: TestCuadra) => (await h.cuadra.workspaces.list({ includeArchived: true })).map((w) => w.name);
const pending = async (h: TestCuadra) => (await h.cuadra.demo.pending()).map((p) => p.id);
async function verified(h: TestCuadra): Promise<void> {
  for (const ws of [...(await h.cuadra.workspaces.list({ includeArchived: true })).map((w) => w.id), null]) {
    expect(await h.cuadra.integrity.verify(ws), String(ws)).toMatchObject({ ok: true, problemCount: 0 });
  }
  expect(await h.driver.all('SELECT * FROM sys_unsealed')).toEqual([]);
  expect(await h.driver.all("SELECT * FROM settings WHERE key = 'sys.maintenance'")).toEqual([]);
}

/** Arma como el de verdad, pero `until` retiene (o rompe) el libro que se diga. */
function gated(until: (profile: DemoProfileId) => Promise<void> | undefined): DemoBuilder {
  return async (request, onProgress) => {
    await until(request.profile);
    return scratchBuilder(request, onProgress);
  };
}

/** El libro anotado aquí, guardado a guardado: con lo que se compara. */
async function direct(opts: { months?: number } = {}): Promise<ReturnType<typeof digestBook>> {
  const h = await createTestCuadra({ today: ANCHOR });
  await h.cuadra.demo.seedAll(opts);
  const digest = digestBook(await dumpBook(h.driver));
  await h.driver.close();
  return digest;
}

const opened: TestCuadra[] = [];
afterEach(async () => {
  for (const h of opened.splice(0)) await h.driver.close();
});
async function book(demoBuilder?: DemoBuilder): Promise<TestCuadra> {
  const h = await createTestCuadra({ today: ANCHOR, ...(demoBuilder === undefined ? {} : { demoBuilder }) });
  opened.push(h);
  return h;
}

describe('armado aparte e instalado', () => {
  let h: TestCuadra;
  const entered: Array<{ name: string; visible: string[]; missing: DemoProfileId[] }> = [];
  const progress: DemoProgress[] = [];
  const events: ChangeEvent[] = [];
  let results: Awaited<ReturnType<TestCuadra['cuadra']['demo']['seedAll']>>;

  beforeAll(async () => {
    h = await createTestCuadra({ today: ANCHOR, demoBuilder: scratchBuilder });
    h.cuadra.subscribe((e) => events.push(e));
    const looks: Array<Promise<void>> = [];
    results = await h.cuadra.demo.seedAll({
      onProgress: (p) => progress.push(p),
      onBook: (r) => {
        const slot = { name: r.value.workspace.name, visible: [] as string[], missing: [] as DemoProfileId[] };
        entered.push(slot);
        looks.push(Promise.all([names(h), pending(h)]).then(([v, m]) => void Object.assign(slot, { visible: v, missing: m })));
      },
    });
    await Promise.all(looks);
  }, 120_000);
  afterAll(async () => {
    await h.driver.close();
  });

  it('es el mismo libro que anotado aquí, tabla por tabla', async () => {
    expect(digestBook(await dumpBook(h.driver))).toEqual(await direct());
  }, 120_000);

  it('verifica: cadena, sellos, nada por sellar y sin modo mantenimiento', async () => {
    await verified(h);
    expect(await pending(h)).toEqual([]);
  }, 60_000);

  it('cada libro se avisa en cuanto está guardado; los que faltan quedan anotados', () => {
    expect(results.map((r) => r.value.workspace.name)).toEqual(['Colmado La Esquina', 'Estudio Creativo Brisa, SRL', 'Mis finanzas', 'Iglesia Camino de Luz']);
    expect(entered.map((e) => e.name)).toEqual(results.map((r) => r.value.workspace.name));
    // Al entrar el primero, los otros tres aún no están, y consta que vienen.
    expect(entered[0]).toMatchObject({ visible: ['Colmado La Esquina'], missing: ['despacho', 'personal', 'iglesia'] });
    expect(events.filter((e) => e.reason === 'demo.seed').map((e) => e.workspaceId)).toEqual(results.map((r) => r.value.workspace.id));
  });

  it('el progreso mide lo que falta para poder entrar: llega a 1 con el primer libro y no baja', () => {
    for (let i = 1; i < progress.length; i += 1) expect(progress[i]!.fraction).toBeGreaterThanOrEqual(progress[i - 1]!.fraction);
    expect(new Set(progress.map((p) => p.profile))).toEqual(new Set(['colmado']));
    expect(progress.at(-1)).toMatchObject({ profile: 'colmado', phase: 'done', fraction: 1 });
  });
});

describe('cerrar o fallar a medias', () => {
  let short: ReturnType<typeof digestBook>;
  beforeAll(async () => {
    short = await direct(SHORT);
  }, 60_000);
  it('cerrar antes de que entre el primero no deja nada', async () => {
    const h = await book(gated(() => new Promise<void>(() => undefined)));
    void h.cuadra.demo.seedAll(SHORT);
    await new Promise((r) => setTimeout(r, 50));
    expect(await names(h)).toEqual([]);
    expect(await pending(h)).toEqual([]);
  });

  it('cerrar después del primero: al abrir llegan los demás y queda igual, sin repetir ninguno', async () => {
    let release = (): void => undefined;
    const h = await book(gated((p) => (p === 'colmado' ? undefined : new Promise<void>((r) => (release = r)))));
    let first = (): void => undefined;
    const entered = new Promise<void>((r) => (first = r));
    void h.cuadra.demo.seedAll({ ...SHORT, onBook: () => first() });
    await entered;
    expect(await names(h)).toEqual(['Colmado La Esquina']);

    // La app vuelve a abrir sobre la misma base.
    const again = h.reopen(scratchBuilder);
    await Promise.all([again.demo.resume(), again.demo.resume()]);
    expect(await names(h)).toHaveLength(4);
    expect(await pending(h)).toEqual([]);
    expect(digestBook(await dumpBook(h.driver))).toEqual(short);
    release(); // la de antes, que seguía esperando, ya no mete nada
    await new Promise((r) => setTimeout(r, 2_000));
    expect(await names(h)).toHaveLength(4);
  }, 90_000);

  it('sin constructor al abrir, lo que faltaba se olvida', async () => {
    const h = await book(gated((p) => (p === 'colmado' ? undefined : new Promise<void>(() => undefined))));
    let first = (): void => undefined;
    const entered = new Promise<void>((r) => (first = r));
    void h.cuadra.demo.seedAll({ ...SHORT, onBook: () => first() });
    await entered;
    await h.reopen().demo.resume();
    expect(await pending(h)).toEqual([]);
    expect(await names(h)).toEqual(['Colmado La Esquina']);
  }, 60_000);

  it('si falla uno de los que vienen detrás, los que ya están se quedan y los demás no llegan', async () => {
    const h = await book(gated((p) => (p === 'personal' ? Promise.reject(new Error('sin memoria')) : undefined)));
    await expect(h.cuadra.demo.seedAll(SHORT)).rejects.toThrow('sin memoria');
    expect(await names(h)).toEqual(['Colmado La Esquina', 'Estudio Creativo Brisa, SRL']);
    expect(await pending(h)).toEqual([]);
    await verified(h);
  }, 90_000);

  it('si el constructor no sirve, se escriben aquí como antes, los cuatro', async () => {
    const h = await book(() => Promise.reject(new Error('sin workers')));
    const seen: string[] = [];
    await h.cuadra.demo.seedAll({ ...SHORT, onBook: (r) => seen.push(r.value.workspace.name) });
    expect(seen).toHaveLength(4);
    expect(digestBook(await dumpBook(h.driver))).toEqual(short);
    expect(await pending(h)).toEqual([]);
  }, 90_000);

  it('un libro suelto no toca lo que viene en camino', async () => {
    let release = (): void => undefined;
    const h = await book(gated((p) => (p === 'despacho' ? new Promise<void>((r) => (release = r)) : undefined)));
    let first = (): void => undefined;
    const entered = new Promise<void>((r) => (first = r));
    const all = h.cuadra.demo.seedAll({ ...SHORT, onBook: () => first() });
    await entered;
    await h.cuadra.demo.seed('colmado', SHORT);
    expect(await pending(h)).toEqual(['despacho', 'personal', 'iglesia']);
    release();
    await all;
    expect(await names(h)).toHaveLength(5);
  }, 90_000);

  it('restaurar un respaldo entero olvida lo que venía', async () => {
    let release = (): void => undefined;
    const h = await book(gated((p) => (p === 'colmado' ? undefined : new Promise<void>((r) => (release = r)))));
    let first = (): void => undefined;
    const entered = new Promise<void>((r) => (first = r));
    const all = h.cuadra.demo.seedAll({ ...SHORT, onBook: () => first() });
    await entered;
    const { blob } = await h.cuadra.backup.export({ scope: 'all' });
    await h.cuadra.backup.restoreAll(blob, { confirm: true });
    expect(await pending(h)).toEqual([]);
    release();
    await all;
    expect(await names(h)).toEqual(['Colmado La Esquina']);
  }, 90_000);

  it('el ejemplo se puede borrar y volver a cargar', async () => {
    const h = await book(scratchBuilder);
    const made = await h.cuadra.demo.seedAll(SHORT);
    for (const r of made) await h.cuadra.workspaces.purge(r.value.workspace.id, r.value.workspace.name);
    expect(await names(h)).toEqual([]);
    await h.cuadra.demo.seedAll(SHORT);
    expect(await names(h)).toHaveLength(4);
    await verified(h);
  }, 120_000);
});

it('sin constructor, en el libro de la persona no se apagan los disparadores: cada guardado es uno normal', async () => {
  const h = await book();
  await h.driver.exec(`CREATE TEMP TABLE apagados (n); CREATE TEMP TRIGGER mirar AFTER INSERT ON main.settings
    WHEN NEW.key = 'sys.maintenance' BEGIN INSERT INTO apagados VALUES (1); END`);
  await h.cuadra.demo.seed('colmado', SHORT);
  expect(await h.driver.get('SELECT COUNT(*) AS n FROM temp.apagados')).toEqual({ n: 0 });
}, 60_000);

it('un libro que llega como imagen a un motor que no la sabe adjuntar falla: no se da por guardado vacío', async () => {
  const h = await book(wasmBuilder());
  await expect(h.cuadra.demo.seed('personal', SHORT)).rejects.toThrow(/no la sabe adjuntar/);
  expect(await names(h)).toEqual([]);
}, 60_000);

it('los cuatro perfiles de la prueba son los de la demo', async () => {
  const h = await book();
  expect(h.cuadra.demo.profiles().map((p) => p.id)).toEqual(PROFILES);
});
