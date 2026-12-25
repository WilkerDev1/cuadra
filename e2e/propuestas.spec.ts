// Lo que otra IA propone o hace en el libro: aceptarlo, cambiarlo antes, aceptar varias y decir hasta dónde puede llegar.
// Las propuestas entran por la puerta de verdad (`desktop.ask`), como las de un programa conectado.
import type { Page } from '@playwright/test';
import { asDesktop, type Desktop } from './escritorio';
import { expect, go, test } from './fixtures';

const main = (page: Page) => page.getByRole('main');
const dialog = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string | RegExp) => page.getByRole('article', { name });
const WATER = { tipo: 'salida', monto: '1250.00', concepto: 'Botellones de agua', cuenta: 'Caja', categoria: 'Agua' };

async function connected(page: Page): Promise<{ desktop: Desktop; ws: string; write: (tool: string, input: object) => Promise<number>; said: () => string }> {
  const desktop = await asDesktop(page);
  const ws = /\/e\/([\w-]+)/.exec(page.url())![1]!;
  await go(page, '/conexiones');
  await main(page).getByRole('button', { name: 'Conectar Claude', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(dialog(page).getByRole('status').filter({ hasText: 'Cierra y abre Claude' })).toBeVisible();
  const key = desktop.key();
  await desktop.ask(key, { do: 'status' }, 'claude-ai 0.14');
  await dialog(page).getByRole('button', { name: 'Listo' }).click();
  let said = '';
  const write = async (tool: string, input: object) => {
    const out = await desktop.ask(key, { do: 'call', tool, input, mode: 'do' });
    said = out.text;
    return out.code;
  };
  return { desktop, ws, write, said: () => said };
}

test('aceptar una, deshacerla y descartar otra', async ({ page }) => {
  const { ws, write } = await connected(page);
  expect(await write('anotar_movimientos', { movimientos: [WATER] })).toBe(6);
  await go(page, `/e/${ws}/pendientes`);
  // Quién lo pide, aunque sea una sola.
  await expect(main(page).getByRole('heading', { name: 'Claude' })).toBeVisible();
  const water = card(page, 'Botellones de agua');
  await water.getByRole('button', { name: 'Anotar RD$1,250.00' }).click();
  // Pasa a tinta en su sitio, y el foco no se pierde.
  const undo = water.getByRole('button', { name: 'Deshacer' });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(water).toContainText('Deshecho');

  expect(await write('anotar_movimientos', { movimientos: [{ ...WATER, concepto: 'Hielo', monto: '450.00' }] })).toBe(6);
  await card(page, 'Hielo').getByRole('button', { name: 'Descartar' }).click();
  await expect(card(page, 'Hielo')).toHaveCount(0);
  await page.getByRole('button', { name: 'Deshacer' }).last().click();
  await expect(card(page, 'Hielo')).toBeVisible();
});

test('cambiarla antes: el formulario llega relleno y al guardar deja de esperar', async ({ page }) => {
  const { ws, write, said } = await connected(page);
  // El colmado no usa de fábrica los apartados ni el san.
  await go(page, `/e/${ws}/ajustes/modulos`);
  for (const name of [/^Apartados/, /^San/]) {
    const on = page.getByRole('switch', { name });
    if (!(await on.isChecked())) await on.click();
    await expect(on).toBeChecked();
  }
  const in14days = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const cases = [
    { tool: 'anotar_movimientos', input: { movimientos: [WATER] }, name: 'Botellones de agua', shows: '1,250', save: 'Anotar salida' },
    { tool: 'anotar_movimientos', input: { movimientos: [{ tipo: 'transferencia', monto: '3000.00', concepto: 'Depósito al banco', cuenta: 'Caja', cuenta_destino: 'Banco' }] }, name: 'Depósito al banco', shows: '3,000', save: 'Transferir' },
    { tool: 'deudas_y_cobros', input: { operaciones: [{ que: 'abono', persona: 'Doña Carmen', monto: '100.00', cuenta: 'Caja' }] }, name: /Doña Carmen/, shows: '100', save: 'Cobrar' },
    { tool: 'planificar', input: { operaciones: [{ que: 'crear_meta', nombre: 'Nevera nueva', cuenta: 'Banco', objetivo: '18000.00' }] }, name: 'Nevera nueva', shows: '18,000', save: 'Crear apartado' },
    // Un san llega con la cuenta de donde sale la cuota, no con la suya, que aún no existe.
    { tool: 'sanes', input: { operaciones: [{ que: 'crear', nombre: 'San de la cuadra', cuota: '1500.00', numeros: 10, mis_numeros: [4], cada: 'semana', desde: in14days, cuenta: 'Banco' }] }, name: 'San de la cuadra', shows: '1,500', save: 'Crear san', filled: 'Banco' },
  ];
  for (const c of cases) {
    const code = await write(c.tool, c.input);
    expect(code, said()).toBe(6);
    await go(page, `/e/${ws}/pendientes`);
    await card(page, c.name).getByRole('link', { name: /^Cambiar / }).click();
    await expect(page).toHaveURL(/propuesta=/);
    // Dentro del formulario: la tarjeta de detrás llama igual a su botón y dice la misma cifra.
    // En el teléfono es una hoja; en el escritorio, el panel de al lado.
    const form = dialog(page).or(page.getByRole('complementary', { name: 'Detalle' }));
    const save = form.getByRole('button', { name: c.save, exact: true }).last();
    await expect(save).toBeEnabled();
    await expect(form.getByText(new RegExp(`${c.shows}(\\.00)?(?!\\d)`)).or(form.locator(`input[value*="${c.shows}"]`)).first()).toBeVisible();
    if (c.filled !== undefined) await expect(form.getByRole('combobox', { name: 'De dónde sale la cuota' })).toHaveValue(c.filled);
    await save.click();
    await expect(page).not.toHaveURL(/propuesta=/);
    await go(page, `/e/${ws}/pendientes`);
    await expect(main(page).getByRole('heading', { level: 1, name: 'Pendientes' })).toBeAttached();
    await expect(main(page).getByRole('link', { name: /^Cambiar / })).toHaveCount(0);
  }
});

test('un fijo, un conteo y una respuesta al contador: la tarjeta dice qué es y queda hecho', async ({ page }) => {
  const { ws, write, said } = await connected(page);
  const propose = async (tool: string, input: object) => {
    const code = await write(tool, input);
    expect(code, said()).toBe(6);
    await go(page, `/e/${ws}/pendientes`);
  };
  const operation = (o: object) => ({ operaciones: [o] });

  await propose('fijos_y_suscripciones', operation({ que: 'crear', concepto: 'Recolector de cartón', tipo: 'salida', monto: '600.00', cuenta: 'Caja', cada: 'mes', desde: '2027-01-05' }));
  const fixed = card(page, 'Recolector de cartón');
  await expect(fixed).toContainText('Fijo nuevo');
  // «Cambiar» llega relleno; al volver sin guardar, sigue esperando.
  await fixed.getByRole('link', { name: /^Cambiar / }).click();
  await expect(page.locator('input[value="Recolector de cartón"]')).toBeVisible();
  await go(page, `/e/${ws}/pendientes`);
  await fixed.getByRole('button', { name: 'Crear fijo' }).click();
  await expect(fixed.getByRole('button', { name: 'Deshacer' })).toBeVisible();

  await propose('contar_caja', { cuenta: 'Caja', contado: '100.00', si_no_cuadra: 'dejar' });
  const count = card(page, 'Caja');
  await expect(count).toContainText('Lo contado');
  await expect(count).toContainText('El libro decía');
  await count.getByRole('button', { name: 'Guardar conteo' }).click();
  await expect(count.getByRole('button', { name: 'Deshacer' })).toBeVisible();

  // La pregunta del contador, y la respuesta: las dos esperan el visto bueno.
  const movement = /mov_[a-z2-9]{4}_\d+/;
  await write('buscar_movimientos', { limite: 1 });
  const about = movement.exec(said())![0];
  const question = '¿Ese pago tiene comprobante?';
  await propose('responder_al_contador', operation({ que: 'preguntar', movimientos: [about], texto: question }));
  // Lo recién aceptado sigue en tinta: no vuelve a apilarse como si esperara.
  await expect(main(page).getByRole('button', { name: /^Revisar los/ })).toHaveCount(0);
  const asked = page.getByRole('article').filter({ hasText: question });
  await asked.getByRole('button', { name: 'Preguntar' }).click();
  await expect(asked.getByRole('button', { name: 'Deshacer' })).toBeVisible();
  await propose('responder_al_contador', operation({ que: 'contestar', pregunta: question, texto: 'Sí, está en la gaveta de la caja.' }));
  const answer = page.getByRole('article').filter({ hasText: 'Sí, está en la gaveta de la caja.' });
  await expect(answer).toContainText(question);
  await answer.getByRole('button', { name: 'Contestar' }).click();
  await expect(answer.getByRole('button', { name: 'Deshacer' })).toBeVisible();
});

test('varias a la vez se aceptan juntas y se deshacen juntas', async ({ page }) => {
  const { ws, write } = await connected(page);
  for (const [concepto, monto] of [['Botellones de agua', '1250.00'], ['Hielo', '450.00'], ['Vasos', '300.00']]) {
    expect(await write('anotar_movimientos', { movimientos: [{ ...WATER, concepto, monto }] })).toBe(6);
  }
  await go(page, `/e/${ws}/pendientes`);
  await main(page).getByRole('button', { name: 'Revisar los 3 cambios' }).click();
  await expect(page).toHaveURL(/asistente\/propuestas/);
  await page.getByRole('button', { name: 'Aceptar los 3 cambios' }).click();
  const undo = page.getByRole('article').getByRole('button', { name: 'Deshacer' });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(page.getByRole('article')).toContainText('Deshecho');
});

test('hasta dónde puede llegar: anota solo, edita un rato y se para', async ({ page }) => {
  const { ws, write } = await connected(page);
  await main(page).getByRole('link', { name: /^Claude\s*Conectada/ }).click();
  const can = main(page).getByRole('region', { name: 'Qué puede hacer' });
  await expect(can.getByRole('radio', { name: 'Propone y tú aceptas' })).toBeChecked();
  await can.getByText('Anota lo nuevo').click();
  await expect(can.getByRole('radio', { name: 'Anota lo nuevo' })).toBeChecked();
  await expect.poll(() => write('anotar_movimientos', { movimientos: [{ ...WATER, monto: '250.00' }] })).toBe(0);

  // Lo que anotó sola espera a que se mire, y al mirarlo deja de esperar.
  await go(page, `/e/${ws}/pendientes`);
  await main(page).getByRole('link', { name: 'Claude hizo 1 cambio' }).click();
  await expect(card(page, 'Botellones de agua').getByRole('button', { name: 'Deshacer' })).toBeVisible();
  await go(page, `/e/${ws}/pendientes`);
  await expect(main(page).getByRole('heading', { level: 1, name: 'Pendientes' })).toBeAttached();
  await expect(main(page).getByRole('link', { name: /Claude hizo/ })).toHaveCount(0);

  // En el Historial, por dónde llegó.
  await go(page, `/e/${ws}/historial`);
  await main(page).getByRole('button', { name: /Filtros/ }).click();
  await dialog(page).getByRole('button', { name: 'Desde su programa' }).click();
  await dialog(page).getByRole('button', { name: 'Ver cambios' }).click();
  await expect(main(page).getByRole('list', { name: 'Cambios por día' }).getByText('Botellones de agua').first()).toBeVisible();

  await go(page, '/conexiones');
  await main(page).getByRole('link', { name: /^Claude\s*Conectada/ }).click();
  await can.getByText('Cambia lo que hay').click();
  await dialog(page).getByRole('button', { name: 'Dejar 30 minutos' }).click();
  const strip = page.getByRole('complementary', { name: 'Lo que hizo' });
  await expect(strip).toContainText('Claude está editando');
  await go(page, `/e/${ws}/movimientos`);
  await strip.getByRole('button', { name: 'Parar a Claude' }).click();
  await expect(strip).toHaveCount(0);
});
