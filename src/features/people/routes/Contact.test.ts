// La ficha de una persona, pintada con un libro de verdad.
import { QueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it } from 'vitest';
import { CuadraProvider } from '../../../app/data/CuadraProvider';
import { createTestCuadra } from '../../../test/harness';
import { Component as Contact } from './Contact';

it('cada fijo de la persona abre el fijo', async () => {
  const h = await createTestCuadra();
  const ws = (await h.cuadra.workspaces.create({ name: 'Casa' })).value.id;
  const cash = (await h.cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const person = (await h.cuadra.contacts.create({ workspaceId: ws, name: 'Ana' })).value.id;
  const field = (await h.cuadra.fields.list(ws)).find((f) => f.role === 'contact')!;
  const fixed = (await h.cuadra.schedules.create({
    workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description: 'Alquiler',
    rule: { freq: 'month', startDate: '2026-07-05' }, values: { [field.id]: { type: 'list', optionId: person } },
  })).value.id;

  const client = new QueryClient();
  const paint = () =>
    renderToString(
      createElement(MemoryRouter, { initialEntries: [`/e/${ws}/personas/${person}`] },
        createElement(CuadraProvider, { cuadra: h.cuadra, queryClient: client, children:
          createElement(Routes, null, createElement(Route, { path: '/e/:wsId/personas/:contactId', element: createElement(Contact) })) })),
    );
  // Al pintar se piden las consultas; se contestan y se vuelve a pintar hasta que la ficha está entera.
  let html = paint();
  for (let i = 0; i < 3; i++) {
    await Promise.all(client.getQueryCache().getAll().map((q) => q.fetch()));
    html = paint();
  }
  expect(html).toContain('Alquiler');
  expect(html).toContain(`/e/${ws}/fijos/${fixed}`);
  await h.driver.close();
});
