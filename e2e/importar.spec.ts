// Traer datos: un Excel de los que llegan de verdad, una lista copiada de una conversación, el mismo archivo otra vez y
// deshacerlo todo de un toque.
import type { Locator, Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import writeXlsxFile from 'write-excel-file/node';
import { expect, go, test } from './fixtures';
import { choose as pick, concept, searchList } from './helpers';

/** Día `n` del mes pasado, dd/mm/aaaa. Hoy es el del navegador de las pruebas (zona fija en fixtures.ts). */
function lastMonth(n: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date());
  const [year = 0, month = 0] = today.split('-').map(Number);
  const [y, m, d] = new Date(Date.UTC(year, month - 2, n)).toISOString().slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

async function openImport(page: Page, ws: string): Promise<Locator> {
  await go(page, `/e/${ws}/importar`);
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  await expect(task.getByRole('button', { name: 'Elegir archivo' })).toBeVisible();
  return task;
}

async function choose(page: Page, task: Locator, file: string) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), task.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
}

/** Portada, título, cabecera en la fila 5, entrada y salida separadas, una fecha escrita una sola vez y el total debajo. */
async function messyExcel(path: string) {
  const cell = (value: string | number | null) => (value === null ? null : { value });
  const rows: Array<Array<string | number | null>> = [
    ['Ferretería Los Primos'], ['Cuaderno de caja'], [], [],
    ['Fecha', 'Detalle', 'Entró', 'Salió'],
    [lastMonth(2), 'Venta de cemento gris', 12500, null],
    [null, 'Flete del cemento gris', null, 1800],
    [lastMonth(3), 'Venta de varillas', 8400.5, null],
    [lastMonth(4), 'Almuerzo de los muchachos', null, 950],
    ['Total', null, 20900.5, 2750],
  ];
  await writeXlsxFile([
    { sheet: 'Portada', data: [[cell('Ferretería Los Primos')], [cell('2026')]] },
    { sheet: 'Caja', data: rows.map((r) => r.map(cell)) },
  ] as never).toFile(path);
}

test('un Excel desordenado entra entero, no se repite y se deshace', async ({ page, colmado }) => {
  const file = test.info().outputPath('caja.xlsx');
  await messyExcel(file);
  let task = await openImport(page, colmado);
  await choose(page, task, file);

  // La hoja buena sola, y las columnas también.
  await expect(task.getByRole('button', { name: 'Traer 4 movimientos' })).toBeVisible();
  await expect(task.getByRole('combobox', { name: 'Hoja' })).toContainText('Caja');
  const doubts = task.getByRole('list', { name: 'Por revisar' });
  await expect(doubts.getByText('1 sin su fecha escrita')).toBeVisible();
  await expect(doubts.getByText('1 se queda fuera')).toBeVisible();
  await doubts.getByRole('button', { name: 'Está bien' }).click();
  await expect(doubts.getByText('1 sin su fecha escrita')).toBeHidden();

  await task.getByRole('button', { name: 'Traer 4 movimientos' }).click();
  await expect(task.getByRole('heading', { name: 'Entraron 4 movimientos' })).toBeFocused({ timeout: 30_000 });
  await expect(task.locator('.ui-stamp')).toHaveCount(1);
  await expect(task).toContainText('20,900.50');
  await task.getByRole('button', { name: 'Ver lo que entró' }).click();
  await expect(page.getByText('Venta de varillas').first()).toBeVisible();

  // El mismo archivo: lo dice y no trae nada.
  task = await openImport(page, colmado);
  await choose(page, task, file);
  await expect(task.getByText(/Este archivo ya se trajo el .* No hay nada nuevo/)).toBeVisible();
  await expect(task.getByRole('button', { name: /^Traer \d/ })).toHaveCount(0);
  await task.getByRole('button', { name: 'Ver lo que entró' }).click();
  await expect(page).toHaveURL(/lotes/);
});

test('una lista copiada de una conversación: lo dudoso se contesta en un toque y se deshace entera', async ({ page, colmado }) => {
  const task = await openImport(page, colmado);
  await task.getByLabel('O pega una lista').fill(['[3:15 p. m., 2/6/2026] Yuniel: gasolina 1,500', 'Pedro 700', 'pagué el agua 350', 'cobré a Doña Mercedes 2,000'].join('\n'));
  await task.getByRole('button', { name: 'Leer la lista' }).click();
  await expect(task.getByRole('button', { name: 'Traer 4 movimientos' })).toBeVisible();
  const doubts = task.getByRole('list', { name: 'Por revisar' });
  await expect(doubts.getByText('1 no dice si entró o salió')).toBeVisible();
  await doubts.getByRole('button', { name: 'Entró', exact: true }).click();
  await expect(doubts.getByText('1 no dice si entró o salió')).toBeHidden();

  // Abrir una fila y cambiarla.
  await task.getByRole('list', { name: 'Lo que va a entrar' }).getByRole('button', { name: /Pedro/ }).first().click();
  const sheet = page.getByRole('dialog', { name: /Pedro/ });
  await sheet.getByRole('radio', { name: 'Salió' }).click();
  await sheet.getByRole('button', { name: 'Cerrar' }).click();

  await task.getByRole('button', { name: 'Traer 4 movimientos' }).click();
  await expect(task.getByRole('heading', { name: 'Entraron 4 movimientos' })).toBeVisible({ timeout: 30_000 });
  await task.getByRole('button', { name: 'Deshacer', exact: true }).click();
  await expect(page.getByText('Se quitaron 4 movimientos')).toBeVisible();
  await expect(task.getByRole('button', { name: 'Elegir archivo' })).toBeVisible();
});

test('las columnas que no se entienden se preguntan, y un respaldo va a su sitio', async ({ page, colmado }) => {
  const file = test.info().outputPath('raro.csv');
  await writeFile(file, `aaa,bbb,ccc\n${lastMonth(2)},Pan de agua,-120\n${lastMonth(3)},Pan sobado,-90\n`, 'utf8');
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  await expect(task.getByRole('button', { name: /^(Traer 2 movimientos|Leer con estas columnas)$/ })).toBeVisible();

  const book = test.info().outputPath('respaldo.json');
  await writeFile(book, JSON.stringify({ format: 'cuadra-backup', version: 1 }), 'utf8');
  await go(page, `/e/${colmado}/importar`);
  await page.reload();
  await choose(page, page.getByRole('dialog', { name: 'Traer datos' }), book);
  await expect(page.getByText('Es un respaldo de Cuadra')).toBeVisible();
  await page.getByRole('button', { name: 'Restaurar', exact: true }).click();
  await expect(page).toHaveURL(/respaldo/);
  await expect(page.getByText('respaldo.json').first()).toBeVisible();
});

test('un archivo compartido desde otra app llega sin red y sin dejar copia', async ({ page, context, colmado, mobile }) => {
  test.skip(!mobile);
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 20_000 }).toBe(true);
  await context.setOffline(true);
  try {
    const share = (parts: Record<string, string>, file: string | null) =>
      page.evaluate(
        async ([fields, csv]) => {
          const body = new FormData();
          for (const [name, value] of Object.entries(fields)) body.append(name, value);
          if (csv !== null) body.append('archivos', new File([csv], 'ventas.csv', { type: 'text/csv' }));
          return (await fetch('./compartir', { method: 'POST', body, redirect: 'manual' })).type;
        },
        [parts, file] as const,
      );
    expect(await share({}, `fecha;concepto;monto\n${lastMonth(2)};Venta de hielo;1.250,50\n${lastMonth(3)};Compra de fundas;-300,00\n`)).toBe('opaqueredirect');
    await page.goto('/?compartido=1');
    const task = page.getByRole('dialog', { name: 'Traer datos' });
    await expect(task.getByRole('button', { name: 'Traer 2 movimientos' })).toBeVisible();
    await expect(task).toContainText('1,250.50');
    expect(page.url()).toContain(`/e/${colmado}/importar`);
    expect(await page.evaluate(() => caches.has('cuadra-compartido'))).toBe(false);

    // Una frase abre el formulario; una lista, Traer.
    await share({ texto: 'pagué 350 de hielo' }, null);
    await page.goto('/?compartido=1');
    const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
    await expect(form.getByText('Leído de tu texto')).toBeVisible();
    await expect(form.getByRole('status').filter({ hasText: '350.00' }).first()).toBeVisible();
    await expect(concept(form)).toHaveValue(/hielo/i);
    await share({ texto: 'hielo 300\npan 200\nagua 50' }, null);
    await page.goto('/?compartido=1');
    await expect(page.getByRole('dialog', { name: 'Traer datos' }).getByRole('button', { name: 'Traer 3 movimientos' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('se guarda en la cuenta que se ve, aunque las columnas queden a medias', async ({ page, colmado, mobile }) => {
  const file = test.info().outputPath('dos.csv');
  await writeFile(file, `Fecha,Concepto,Monto\n${lastMonth(2)},Hielo de prueba,-120\n`, 'utf8');
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  await expect(task.getByRole('button', { name: 'Traer 1 movimiento' })).toBeVisible();
  await task.getByRole('button', { name: 'Columnas' }).click();
  const columns = page.getByRole('dialog', { name: 'Columnas' });
  const date = columns.getByRole('combobox', { name: 'Fecha', exact: true });
  await pick(date, 'No traer');
  await expect(date).toContainText('No traer');
  await columns.getByRole('button', { name: 'Cerrar' }).click();
  const account = task.getByRole('combobox', { name: 'Cuenta' });
  await account.fill('Banco');
  await task.getByRole('option', { name: /^Banco/ }).click();
  await expect(account).toHaveValue('Banco');
  await task.getByRole('button', { name: 'Traer 1 movimiento' }).click();
  await expect(task.getByRole('heading', { name: /^Entr/ })).toBeVisible({ timeout: 30_000 });
  // Es del mes pasado: la lista abre en este.
  await go(page, `/e/${colmado}/movimientos?periodo=all`);
  await searchList(page, mobile, 'Hielo de prueba');
  // Renglón en el teléfono, fila de la tabla a lo ancho.
  await expect(page.locator('.ui-row, tbody tr', { hasText: 'Hielo de prueba' }).first()).toContainText('Banco');
});

test('volver al primer paso no pierde la revisión, y un solo «Atrás» basta tras cambiar de hoja', async ({ page, colmado }) => {
  const file = test.info().outputPath('hojas.xlsx');
  const data = (concept: string) => [['Fecha', 'Concepto', 'Monto'], [lastMonth(2), concept, -50]].map((r) => r.map((value) => ({ value })));
  await writeXlsxFile([{ sheet: 'Junio', data: data('Pan de junio') }, { sheet: 'Julio', data: data('Pan de julio') }] as never).toFile(file);
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  await pick(task.getByRole('combobox', { name: 'Hoja' }), 'Julio');
  // La fila: la hoja Columnas, cerrada, también lo trae de muestra.
  const row = task.getByRole('button', { name: /^Salida Pan de julio/ });
  await expect(row).toBeVisible();
  await task.getByRole('button', { name: 'Anterior' }).click();
  await expect(task.getByRole('button', { name: 'Elegir archivo' })).toBeVisible();
  await task.getByRole('button', { name: 'Seguir revisando' }).click();
  await expect(row).toBeVisible();
});

test('el saldo inicial que ya tienes se queda fuera y su fila dice por qué', async ({ page, colmado }) => {
  const file = test.info().outputPath('saldo.csv');
  await writeFile(file, `Fecha,Concepto,Monto\n${lastMonth(1)},Saldo anterior,1000\n${lastMonth(2)},Venta de hielo,500\n`, 'utf8');
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  const out = task.getByRole('list', { name: 'Por revisar' }).getByRole('button', { name: /se queda fuera/ });
  await expect(out).toContainText('1 saldo inicial que ya tienes');
  await out.click();
  // El motivo va delante de todo: en el teléfono, detrás de «No se trae», no cabía.
  const row = task.getByRole('button', { name: /^Entrada Saldo anterior/ });
  await expect(row).toContainText('Ya tienes el saldo inicial');
  await expect(row).not.toContainText('No se trae');
});

test('el saldo inicial de una tarjeta que viene en positivo se corrige a lo que se debe', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/cuentas/nueva`);
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Visa nueva');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Nueva cuenta' })).toBeHidden();
  const file = test.info().outputPath('tarjeta.csv');
  await writeFile(file, `Fecha,Concepto,Monto,Cuenta\n${lastMonth(1)},Saldo anterior,1000,Visa nueva\n`, 'utf8');
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  await task.getByRole('button', { name: 'Saldo inicial Saldo anterior' }).click();
  const sheet = page.getByRole('dialog', { name: 'Saldo anterior' });
  await expect(sheet.getByRole('radio', { name: 'Tengo' })).toBeChecked();
  await sheet.getByRole('radio', { name: 'Debo' }).click();
  await expect(sheet.getByRole('radio', { name: 'Debo' })).toBeChecked();
});

test('lo escrito o compartido no se pierde sin preguntar ni al recargar', async ({ page, colmado }) => {
  const task = await openImport(page, colmado);
  await task.getByLabel('O pega una lista').fill('hielo 300');
  await task.getByRole('button', { name: 'Cerrar' }).click();
  const ask = page.getByRole('alertdialog', { name: '¿Descartar los cambios?' });
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(task.getByLabel('O pega una lista')).toHaveValue('hielo 300');

  await page.goto(`/?texto=${encodeURIComponent('hielo 300\npan 200\nagua 50')}`);
  const shared = page.getByRole('dialog', { name: 'Traer datos' });
  await expect(shared.getByRole('button', { name: 'Traer 3 movimientos' })).toBeVisible();
  await page.reload();
  await expect(shared.getByRole('button', { name: 'Traer 3 movimientos' })).toBeVisible();
});

test('cada transferencia dice de dónde a dónde y se le da la vuelta sin tocar las demás', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/cuentas/nueva`);
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Ahorro del local');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Nueva cuenta' })).toBeHidden();
  const file = test.info().outputPath('pases.csv');
  await writeFile(file, `Fecha,Concepto,Tipo,Monto,Cuenta destino\n${lastMonth(1)},Pase uno,Transferencia,40,Ahorro del local\n${lastMonth(2)},Pase dos,Transferencia,60,Ahorro del local\n`, 'utf8');
  const task = await openImport(page, colmado);
  await choose(page, task, file);
  await task.getByRole('button', { name: /^Transferencia Pase uno/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Pase uno' });
  await expect(sheet.getByText(/→ Ahorro del local$/)).toBeVisible();
  await sheet.getByRole('radio', { name: 'Entró' }).click();
  await expect(sheet.getByText(/^Ahorro del local →/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(task.getByRole('button', { name: /^Transferencia Pase dos.*→ Ahorro del local/ })).toBeVisible();
  await expect(task.getByText('1 no dice si entró o salió')).toBeVisible();
});
