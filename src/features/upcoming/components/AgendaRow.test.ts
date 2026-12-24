// La fila de la agenda, pintada con un libro de verdad: lo atrasado avisa en la lista, en Inicio y en el día suelto.
import { QueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it } from 'vitest';
import { CuadraProvider } from '../../../app/data/CuadraProvider';
import { createTestCuadra } from '../../../test/harness';
import { AgendaRow } from './AgendaRow';

it('un pago atrasado avisa en su fila; uno que aún no toca, no', async () => {
  const h = await createTestCuadra(); // 2026-06-15
  const ws = (await h.cuadra.workspaces.create({ name: 'Casa' })).value.id;
  const cash = (await h.cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  for (const [description, startDate] of [['Alquiler', '2026-06-01'], ['Internet', '2026-06-20']] as const) {
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description, rule: { freq: 'month', startDate } });
  }
  const { items } = await h.cuadra.forecast.get(ws, { days: 30 });

  const row = (description: string, dated: boolean) =>
    renderToString(
      createElement(MemoryRouter, { initialEntries: [`/e/${ws}`] },
        createElement(CuadraProvider, { cuadra: h.cuadra, queryClient: new QueryClient(), children:
          createElement(Routes, null, createElement(Route, { path: '/e/:wsId', element: createElement(AgendaRow, { item: items.find((i) => i.description === description)!, dated }) })) })),
    );
  // Con la fecha (Inicio y «Atrasado») y sin ella (el día suelto de Por venir).
  for (const dated of [true, false]) {
    expect(row('Alquiler', dated)).toContain('data-tone="warn"');
    expect(row('Internet', dated)).not.toContain('data-tone="warn"');
  }
  await h.driver.close();
});
