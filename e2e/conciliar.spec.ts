// Conciliar: con el archivo del banco, de la línea que falta a terminar y reabrir; y a mano, marcando lo que ya pasó.
// Pasa por: cuentas/x/conciliar, conciliaciones/x, conciliaciones/x/emparejar/x
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { expect, go, minorOf, test } from './fixtures';
import { choose, chooseItem, concept, sheet } from './helpers';

const typed = (minor: number) => (minor / 100).toFixed(2);
/** Hoy, dd/mm/aaaa, con la zona fija de las pruebas. */
const today = () => new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const gap = async (page: Page) => minorOf(await page.locator('.rec-hero .ui-hero__main').innerText());
const missing = (page: Page, count: number) => expect(page.getByRole('heading', { level: 2, name: new RegExp(`^Falta en el libro ${count}$`) })).toBeVisible();

async function openAccount(page: Page, ws: string, name: string): Promise<void> {
  await go(page, `/e/${ws}/cuentas`);
  await page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) }).first().click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('con el archivo: se anota lo que falta, se deja fuera lo devuelto, se termina y se reabre', async ({ page, colmado: ws, mobile }) => {
  await openAccount(page, ws, 'Banco');
  const main = page.getByRole('main');
  const start = minorOf((await main.getByRole('link', { name: /^Conciliación.*Cuadró/ }).first().innerText()).replaceAll('\n', ' '));

  const day = today();
  const lines: Array<[string, number]> = [['COMISION POR TRANSFERENCIA ACH', -7_713], ['IMPUESTO 0.15% LEY 288-04', -3_141], ['CARGO DUPLICADO TARJETA', -99_137], ['REVERSO CARGO DUPLICADO', 99_137]];
  let balance = start;
  const rows = lines.map(([text, minor]) => [day, text, minor < 0 ? typed(-minor) : '', minor > 0 ? typed(minor) : '', typed((balance += minor))].join(','));
  const file = test.info().outputPath('estado.csv');
  await writeFile(file, ['Fecha,Descripción,Débito,Crédito,Saldo', ...rows].join('\n'));

  // El ejemplo trae una a medias: se descarta y se empieza otra con el archivo.
  await main.getByRole('button', { name: 'Seguir conciliando' }).click();
  await page.getByRole('button', { name: 'Más de esta conciliación' }).click();
  await chooseItem(page, 'Descartar');
  await page.getByRole('dialog', { name: '¿Descartar esta conciliación?' }).getByRole('button', { name: 'Descartar' }).click();
  await main.getByRole('button', { name: 'Conciliar', exact: true }).click();
  const ask = sheet(page, mobile, '¿Cuánto dice el banco?');
  await ask.getByRole('button', { name: 'Traer el archivo del banco' }).click();
  const bring = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bring.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await bring.getByRole('button', { name: 'Conciliar', exact: true }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Conciliar Banco' })).toBeVisible();
  await missing(page, 4);
  // Atrás desde la mesa vuelve a la cuenta, no a los pasos ya hechos de Traer.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Banco' })).toBeVisible();
  await page.goForward();
  await missing(page, 4);
  await expect(main.getByRole('button', { name: 'Terminar' })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Las dos que ya tienen categoría, de una vez; y se deshacen juntas.
  await main.getByRole('button', { name: 'Anotar las 2' }).click();
  await missing(page, 2);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await missing(page, 4);

  if (mobile) {
    await main.getByRole('button', { name: 'Anotar: COMISION POR TRANSFERENCIA ACH' }).click();
    await missing(page, 3);
    await main.getByRole('button', { name: 'Anotar: IMPUESTO 0.15% LEY 288-04' }).click();
  } else {
    // Sin levantar las manos del teclado: baja, acepta y el foco ya está en la siguiente.
    await main.getByRole('button', { name: 'Anotar: COMISION POR TRANSFERENCIA ACH' }).focus();
    await page.keyboard.press('Enter');
    await missing(page, 3);
    await expect(main.getByRole('button', { name: 'Anotar: IMPUESTO 0.15% LEY 288-04' })).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await missing(page, 2);

  for (const name of ['CARGO DUPLICADO TARJETA', 'REVERSO CARGO DUPLICADO']) {
    await main.getByRole('button', { name: `Más para ${name}` }).click();
    await chooseItem(page, 'Dejar fuera');
    await page.getByRole('dialog', { name: '¿Por qué queda fuera?' }).getByRole('button', { name: 'El banco la devolvió' }).click();
    await expect(main.getByRole('button', { name: `Más para ${name}` })).toHaveCount(0);
  }
  expect(await gap(page)).toBe(0);
  await main.getByRole('button', { name: 'Terminar' }).first().click();

  await expect(page.getByRole('heading', { level: 1, name: 'Conciliación de Banco' })).toBeVisible();
  await expect(main.getByText(/^Conciliada hasta el/)).toBeVisible();
  await expect(main.getByRole('heading', { level: 2, name: 'Dejado fuera 2' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await main.getByRole('button', { name: 'Reabrir' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliar Banco' })).toBeVisible();
  await main.getByRole('button', { name: 'Terminar' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliación de Banco' })).toBeVisible();

  // Desde el movimiento se vuelve a ella, y ahí se dice por qué ya no cambia.
  await main.getByRole('link', { name: /COMISION POR TRANSFERENCIA ACH/ }).first().click();
  const movement = sheet(page, mobile, 'Movimiento');
  await expect(movement.getByText(/Está conciliado con el banco/)).toBeVisible();
  await expect(movement.getByRole('button', { name: 'Reabrir' })).toBeVisible();
  await movement.getByRole('link', { name: 'Ver la conciliación' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliación de Banco' })).toBeVisible();

  await openAccount(page, ws, 'Banco');
  await expect(main.getByRole('link', { name: /^Conciliación/ }).first()).toContainText('Cuadró');
});

test('a mano: se escribe lo que dice el banco, se marca lo que pasó y se termina', async ({ page, colmado: ws, mobile }) => {
  await openAccount(page, ws, 'Tarjeta de crédito');
  const main = page.getByRole('main');
  const owed = Math.abs(minorOf(await page.locator('.ui-hero').first().innerText()));
  await main.getByRole('button', { name: 'Conciliar', exact: true }).click();
  const ask = sheet(page, mobile, '¿Cuánto dice el banco?');

  // Sin saldo no empieza: lleva al campo.
  await ask.getByRole('button', { name: 'Empezar' }).click();
  await expect(ask.getByRole('textbox', { name: 'Lo que se debe' })).toBeFocused();
  await ask.getByRole('textbox', { name: 'Lo que se debe' }).fill(typed(owed));
  // Con la cifra puesta se ve hacia qué lado es. Un menos lo cambia a favor, y se vuelve con el botón.
  const side = ask.getByRole('radiogroup', { name: 'Sentido del saldo' });
  await expect(side.getByRole('radio', { name: 'Debo' })).toBeChecked();
  await ask.getByRole('textbox', { name: 'Lo que se debe' }).fill(`-${typed(owed)}`);
  await expect(side.getByRole('radio', { name: 'Tengo' })).toBeChecked();
  await expect(ask.getByRole('textbox', { name: 'Saldo' })).toHaveValue(typed(owed));
  await side.getByRole('radio', { name: 'Debo' }).click();
  await ask.getByRole('button', { name: 'Empezar' }).click();

  await expect(page.getByRole('heading', { level: 2, name: '¿Cuáles pasaron por el banco?' })).toBeVisible();
  const boxes = main.getByRole('list', { name: '¿Cuáles pasaron por el banco?' }).getByRole('checkbox');
  await expect(boxes.first()).toBeVisible();
  const count = await boxes.count();
  for (let i = 0; i < count; i++) {
    const before = await gap(page);
    expect(before).toBeGreaterThan(0);
    // Marcada, la fila sigue en su sitio.
    await boxes.nth(i).click();
    await expect(boxes.nth(i)).toBeChecked();
    await expect.poll(() => gap(page)).toBeLessThan(before);
    await expect(boxes).toHaveCount(count);
  }
  expect(await gap(page)).toBe(0);
  await main.getByRole('button', { name: 'Terminar' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliación de Tarjeta de crédito' })).toBeVisible();
  await expect(main.getByRole('heading', { level: 2, name: `Marcado en el libro ${count}` })).toBeVisible();

  // «Conciliar» otra vez empieza la siguiente, no esta.
  await openAccount(page, ws, 'Tarjeta de crédito');
  await main.getByRole('button', { name: 'Conciliar', exact: true }).click();
  await expect(ask.getByRole('button', { name: 'Empezar' })).toBeVisible();
});

test('lo emparejado a mano entra en la misma cola: Z deshace eso, no lo anterior', async ({ page, colmado: ws, mobile }) => {
  test.skip(mobile, 'el atajo es de teclado');
  await openAccount(page, ws, 'Banco');
  const accountPath = page.url().split('#')[1]!;
  const main = page.getByRole('main');
  const day = today();
  const lines: Array<[string, number]> = [['COMISION POR TRANSFERENCIA ACH', 7_713], ['IMPUESTO 0.15% LEY 288-04', 3_141], ['PAGO SUELTO', 123_456]];
  const file = test.info().outputPath('estado.csv');
  let balance = 9_000_000;
  await writeFile(file, ['Fecha,Descripción,Débito,Crédito,Saldo', ...lines.map(([text, minor]) => [day, text, typed(minor), '', typed((balance -= minor))].join(','))].join('\n'));
  await main.getByRole('button', { name: 'Seguir conciliando' }).click();
  await page.getByRole('button', { name: 'Más de esta conciliación' }).click();
  await chooseItem(page, 'Descartar');
  await page.getByRole('dialog', { name: '¿Descartar esta conciliación?' }).getByRole('button', { name: 'Descartar' }).click();
  await main.getByRole('button', { name: 'Conciliar', exact: true }).click();
  await sheet(page, mobile, '¿Cuánto dice el banco?').getByRole('button', { name: 'Traer el archivo del banco' }).click();
  const bring = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bring.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await bring.getByRole('button', { name: 'Conciliar', exact: true }).click();
  await missing(page, 3);

  // El movimiento se anota con la conciliación ya abierta: así no entra emparejado solo.
  const desk = page.url().split('#')[1]!;
  const account = accountPath.split('/').at(-1)!;
  await go(page, `/e/${ws}/nuevo?tipo=salida&cuenta=${account}`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  await form.getByRole('textbox', { name: 'Monto' }).fill('1234.56');
  await concept(form).fill('Pago suelto');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  await go(page, desk);
  await missing(page, 3);

  await main.getByRole('button', { name: 'Anotar: COMISION POR TRANSFERENCIA ACH' }).click();
  await missing(page, 2);
  await main.getByRole('button', { name: 'Más para PAGO SUELTO' }).click();
  await chooseItem(page, 'Emparejar a mano');
  const pairing = sheet(page, mobile, 'Emparejar');
  // Se busca por lo que dice o por el monto, y lo elegido sigue ahí al buscar otra cosa.
  await pairing.getByRole('searchbox').fill('1,234.56');
  await expect(pairing.getByRole('checkbox')).toHaveCount(1);
  await pairing.getByRole('checkbox', { name: /Pago suelto/ }).click();
  await pairing.getByRole('searchbox').fill('nada que se llame así');
  await expect(pairing.getByRole('checkbox')).toHaveCount(1);
  await pairing.getByRole('button', { name: 'Emparejar', exact: true }).click();
  await missing(page, 1);
  await page.keyboard.press('z');
  await missing(page, 2);
  await expect(main.getByRole('button', { name: 'Más para PAGO SUELTO' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Más para COMISION POR TRANSFERENCIA ACH' })).toHaveCount(0);
});

test('un movimiento que el banco pasó en catorce líneas se empareja con todas', async ({ page, colmado: ws, mobile }) => {
  test.skip(mobile, 'las mismas piezas en los dos anchos');
  await openAccount(page, ws, 'Tarjeta de crédito');
  const account = page.url().split('/').at(-1)!;
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Conciliar', exact: true }).click();
  await sheet(page, mobile, '¿Cuánto dice el banco?').getByRole('button', { name: 'Traer el archivo del banco' }).click();
  const file = test.info().outputPath('cuotas.csv');
  const names = Array.from({ length: 14 }, (_, i) => `CUOTA ${String.fromCharCode(65 + i)} DEL SEGURO`);
  await writeFile(file, ['Fecha,Descripción,Monto', ...names.map((name) => `${today()},${name},-101.00`)].join('\n'));
  const bring = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bring.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await bring.getByRole('button', { name: 'Conciliar', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '¿Cuánto dice el banco?' });
  await ask.getByRole('textbox', { name: 'Lo que se debe' }).fill('5000');
  await ask.getByRole('button', { name: 'Empezar' }).click();
  await missing(page, 14);

  const desk = page.url().split('#')[1]!;
  await go(page, `/e/${ws}/nuevo?tipo=salida&cuenta=${account}`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  await form.getByRole('textbox', { name: 'Monto' }).fill('1414');
  await concept(form).fill('Seguro del local');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  await go(page, desk);
  await missing(page, 14);

  await main.getByRole('button', { name: `Más para ${names[0]}` }).click();
  await chooseItem(page, 'Emparejar a mano');
  const pairing = sheet(page, mobile, 'Emparejar');
  await pairing.getByRole('checkbox', { name: /Seguro del local/ }).click();
  const lines = pairing.getByRole('checkbox', { name: /CUOTA/ });
  await expect(lines).toHaveCount(12);
  await pairing.getByRole('button', { name: 'Ver 1 más' }).click();
  await expect(lines).toHaveCount(13);
  for (const box of await lines.all()) await box.click();
  await pairing.getByRole('button', { name: 'Emparejar', exact: true }).click();
  await expect(main.getByRole('button', { name: /^Más para CUOTA/ })).toHaveCount(0);
});

test('un archivo sin saldo: se concilia igual, preguntando cuánto dice el banco', async ({ page, colmado: ws, mobile }) => {
  await openAccount(page, ws, 'Tarjeta de crédito');
  await page.getByRole('main').getByRole('button', { name: 'Conciliar', exact: true }).click();
  await sheet(page, mobile, '¿Cuánto dice el banco?').getByRole('button', { name: 'Traer el archivo del banco' }).click();
  const file = test.info().outputPath('tarjeta.csv');
  await writeFile(file, `Fecha,Descripción,Monto\n${today()},CARGO DE PRUEBA,-100.00`);
  const bring = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bring.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  // Se vino a conciliar: es el botón principal, y traer el movimiento queda al lado.
  await expect(bring.getByRole('button', { name: 'Traer 1 movimiento' })).toBeVisible();
  await bring.getByRole('button', { name: 'Conciliar', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '¿Cuánto dice el banco?' });
  await ask.getByRole('textbox', { name: 'Lo que se debe' }).fill('5000');
  await ask.getByRole('button', { name: 'Empezar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliar Tarjeta de crédito' })).toBeVisible();
  await missing(page, 1);
});

test('lo que se dijo de las columnas al traer vale también al conciliar', async ({ page, colmado: ws, mobile }) => {
  await openAccount(page, ws, 'Tarjeta de crédito');
  await page.getByRole('main').getByRole('button', { name: 'Conciliar', exact: true }).click();
  await sheet(page, mobile, '¿Cuánto dice el banco?').getByRole('button', { name: 'Traer el archivo del banco' }).click();
  const file = test.info().outputPath('sin-signos.csv');
  await writeFile(file, `Fecha,Descripción,Monto\n${today()},TIENDA DE EJEMPLO,100.00`);
  const bring = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), bring.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await bring.getByRole('button', { name: 'Columnas' }).click();
  const columns = page.getByRole('dialog', { name: 'Columnas' });
  await choose(columns.getByRole('combobox', { name: 'Los montos' }), 'Todos salen');
  await columns.getByRole('button', { name: 'Leer con estas columnas' }).click();
  await expect(columns).toBeHidden();
  await bring.getByRole('button', { name: 'Conciliar', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '¿Cuánto dice el banco?' });
  await ask.getByRole('textbox', { name: 'Lo que se debe' }).fill('5000');
  await ask.getByRole('button', { name: 'Empezar' }).click();
  await missing(page, 1);
  await expect(page.locator('[data-row]', { hasText: 'TIENDA DE EJEMPLO' })).toContainText(/−\s*RD\$\s*100\.00/);
});
