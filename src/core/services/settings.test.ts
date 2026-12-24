import { afterEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { CaptureDrafts } from './settings';

let h: TestCuadra | null = null;
afterEach(async () => {
  await h?.driver.close();
  h = null;
});

describe('un lote a medio anotar', () => {
  const drafts: CaptureDrafts = {
    sheet: {
      accountId: 'a', date: '2026-12-23', kind: 'expense', label: 'Cierre de caja', paper: '2,200.00', mode: 'net', values: { per: 'Ana' },
      rows: [{ cells: { description: 'Hielo', amount: '350.00', cat: 'Suministros' }, usual: ['cat'], ask: true, photo: 'p2', line: 3 }],
      papers: [{ id: 'p1', name: 'cuaderno.jpg' }, { id: 'p3', name: 'Texto pegado', text: 'hielo 350' }],
    },
    keypad: { accountId: 'a', kind: 'expense', control: '1000', lines: [{ minor: 40_000, description: 'Fundas', values: { f: { type: 'list', optionId: 'o' } } }] },
    grid: { accountId: 'a', kind: 'income', control: '', label: 'Lote', date: '2026-12-01', rows: [{ date: '', description: 'Venta', amount: '500' }] },
  };

  it('se guarda por espacio, vuelve igual y no deja rastro en el historial: todavía no es un movimiento', async () => {
    h = await createTestCuadra();
    const { cuadra } = h;
    const { value: ws } = await cuadra.workspaces.create({ name: 'Casa' });
    const { value: other } = await cuadra.workspaces.create({ name: 'Colmado' });
    const before = (await cuadra.audit.list(ws.id, {})).items.length;
    expect(await cuadra.settings.getWs(ws.id, 'capture.draft')).toEqual({});
    await cuadra.settings.setWs(ws.id, 'capture.draft', drafts);
    expect(await cuadra.settings.getWs(ws.id, 'capture.draft')).toEqual(drafts);
    expect(await cuadra.settings.getWs(other.id, 'capture.draft')).toEqual({});
    expect((await cuadra.audit.list(ws.id, {})).items).toHaveLength(before);
  });

  it('un monto con decimales o una fila que no es texto no se guarda', async () => {
    h = await createTestCuadra();
    const { cuadra } = h;
    const { value: ws } = await cuadra.workspaces.create({ name: 'Casa' });
    const bad = (value: unknown) => expect(cuadra.settings.setWs(ws.id, 'capture.draft', value as CaptureDrafts)).rejects.toMatchObject({ code: 'invalid_setting' });
    await bad({ keypad: { ...drafts.keypad, lines: [{ minor: 1.5, description: '', values: {} }] } });
    await bad({ grid: { ...drafts.grid, rows: [{ amount: 500 }] } });
    await bad({ keypad: { ...drafts.keypad, kind: 'transfer' } });
    await bad({ sheet: { ...drafts.sheet, rows: [{ cells: { amount: 350 } }] } });
    await bad({ sheet: { ...drafts.sheet, mode: 'algunas' } });
    await bad({ sheet: { ...drafts.sheet, papers: [{ id: 1, name: 'x' }] } });
    await bad([]);
  });
});
