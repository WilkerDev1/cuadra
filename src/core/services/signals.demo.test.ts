// Los datos de ejemplo son catorce meses de un libro sin nada raro. Si aquí saliera una lista larga de señales, en un
// libro de verdad nadie la miraría.
import { describe, it } from 'vitest';
import { createTestCuadra } from '../../test/harness';

describe('datos de ejemplo limpios', () => {
  for (const profile of ['colmado', 'despacho', 'personal', 'iglesia'] as const) {
    it.concurrent(`${profile}: el libro verifica y casi no hay señales`, async ({ expect: check }) => {
      const t = await createTestCuadra();
      try {
        const { id } = (await t.cuadra.demo.seed(profile)).value.workspace;
        check(await t.cuadra.integrity.verify(id)).toMatchObject({ ok: true, problemCount: 0 });
        const signals = await t.cuadra.signals.list(id);
        check(signals.length, JSON.stringify(signals.map((s) => [s.rule, s.facts['description']]))).toBeLessThanOrEqual(5);
        check(signals.filter((s) => s.rule !== 'unusual_amount' && s.rule !== 'duplicate')).toEqual([]);
      } finally {
        await t.driver.close();
      }
    }, 60_000);
  }
});
