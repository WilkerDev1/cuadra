// El libro del ejemplo, fijado tabla por tabla (menos ids y horas, src/test/demoBook.ts). La instantánea se sacó
// de la carga que anotaba como una persona, guardado a guardado: cualquier forma más rápida de cargarlo tiene que
// dar exactamente lo mismo. Solo se actualiza (vitest -u) si cambian los DATOS del ejemplo, no cómo se cargan.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { digestBook, dumpBook } from '../../test/demoBook';
import { createTestCuadra, type TestCuadra } from '../../test/harness';

const ANCHOR = '2026-11-27';

describe('el libro del ejemplo no cambia', () => {
  let h: TestCuadra;
  beforeAll(async () => {
    h = await createTestCuadra({ today: ANCHOR });
    await h.cuadra.demo.seedAll();
  }, 120_000);
  afterAll(async () => {
    await h.driver.close();
  });

  it('tabla por tabla, en los cuatro espacios', async () => {
    expect(digestBook(await dumpBook(h.driver))).toMatchSnapshot();
  });

  it('cada libro verifica: cadena, sellos y nada por sellar', async () => {
    const spaces = await h.cuadra.workspaces.list({ includeArchived: true });
    expect(spaces).toHaveLength(4);
    for (const ws of [...spaces.map((w) => w.id), null]) {
      expect(await h.cuadra.integrity.verify(ws), String(ws)).toMatchObject({ ok: true, problemCount: 0 });
    }
    expect(await h.driver.all('SELECT * FROM sys_unsealed')).toEqual([]);
  }, 60_000);
});
