// Un año de un comercio con mucho movimiento: 2 000 líneas del banco frente a 5 000 movimientos, con la base de por medio.
import { expect, it } from 'vitest';
import { addDays } from '../dates';
import { createRng } from '../demo/prng';
import { createTestCuadra } from '../../test/harness';
import { seedAccount, seedWorkspace } from './movements.testkit';
import type { TxDraft } from './transactions';
import { cpuNow } from '../../test/cpu';

it('abrir, leer y marcar con 2 000 líneas y 5 000 movimientos', async () => {
  const h = await createTestCuadra({ today: '2026-06-30' });
  try {
    const rng = createRng(5);
    const ws = await seedWorkspace(h);
    const bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
    const names = ['Venta mostrador', 'Supermercado El Sol', 'Electricidad', 'Juana Ejemplo', 'Ferretería Norte', 'Combustible'];
    const drafts = Array.from({ length: 5_000 }, (_, i): TxDraft => ({
      accountId: bank, kind: rng.chance(0.5) ? 'income' : 'expense', amountMinor: rng.int(100, 900_000), date: addDays('2025-07-01', Math.floor(i / 14)), description: `${rng.pick(names)} ${i}`,
    }));
    for (let at = 0; at < drafts.length; at += 1_000) {
      await h.cuadra.transactions.createMany({ workspaceId: ws, batch: { source: 'import', accountId: bank, label: 'x' }, drafts: drafts.slice(at, at + 1_000), audit: { action: 'import', message: 'audit.batch.create' } });
    }
    const lines = drafts.filter((_, i) => i % 5 < 2).map((d, i) => {
      const amount = (d.amountMinor / 100).toFixed(2);
      return [addDays(d.date, rng.int(0, 2)), i % 7 === 0 ? 'COMISION' : d.description.toUpperCase(), d.kind === 'expense' ? amount : '', d.kind === 'income' ? amount : ''].join(',');
    });
    const text = ['Fecha,Descripción,Débito,Crédito', ...lines].join('\n');
    const time = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
      const t0 = cpuNow();
      const value = await fn();
      return [value, cpuNow() - t0];
    };
    const [opened, start] = await time(() => h.cuadra.reconciliation.start({ accountId: bank, source: { kind: 'text', text }, closingMinor: 1 }));
    const { id } = opened.value.statement;
    const [view, read] = await time(() => h.cuadra.reconciliation.get(id));
    const matched = view.lines.filter((l) => l.state === 'matched');
    const [, unmatch] = await time(() => h.cuadra.reconciliation.unmatch(id, [matched[0]!.id]));
    expect(view.lines).toHaveLength(2_000);
    expect(matched.length).toBeGreaterThan(1_500);
    // Holgados: aquí se vigila que no crezca de golpe, no los milisegundos.
    expect(start).toBeLessThan(4_000);
    expect(read).toBeLessThan(2_000);
    expect(unmatch).toBeLessThan(500);
  } finally {
    await h.driver.close();
  }
}, 60_000);
