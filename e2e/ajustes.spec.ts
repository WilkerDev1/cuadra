// Ajustes por dentro: lo que se cambia se guarda al momento, se ve y se puede deshacer.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { concept, fillDate, keypad, pickAccount, titleMenu } from './helpers';

const main = (page: Page) => page.getByRole('main');
const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last().click();

test('un campo: añadir, renombrar, ordenar, apartar y eliminar opciones', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/campos`);
  await main(page).getByRole('link', { name: /Método de pago/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Método de pago' })).toBeVisible();
  const options = main(page).getByRole('list', { name: 'Opciones' });
  const row = (name: string) => options.getByRole('button', { name: new RegExp(`^${name}`) });
  const names = async () => (await options.locator('.ajrow__title').allTextContents()).slice(0, 2);

  // La misma casilla busca y añade: lo que ya existe no se repite.
  const box = main(page).getByRole('textbox', { name: 'Buscar o añadir' });
  await box.fill('EFECTIVO');
  await expect(options.locator('.ajfold')).toHaveCount(1);
  await box.press('Enter');
  await expect(main(page).getByText('Ya está en la lista.')).toBeVisible();
  await expect(options.locator('.ajfold')).toHaveCount(1);
  await box.fill('Vale de regalo');
  await main(page).getByRole('button', { name: 'Añadir' }).click();
  await expect(row('Vale de regalo')).toBeVisible();
  await expect(options.locator('.ajfold')).toHaveCount(8);

  // Renombrar se guarda con Intro, y un nombre repetido se dice sin guardarlo.
  await row('Vale de regalo').click();
  const name = options.getByRole('textbox', { name: 'Nombre' });
  await name.fill('cheque');
  await name.press('Enter');
  await expect(options.getByText('Ya hay una opción con ese nombre')).toBeVisible();
  await name.fill('Vale');
  await name.press('Enter');
  await expect(row('Vale')).toBeVisible();

  // Deshacer el nombre no se lleva lo que se cambió después.
  const outOnly = options.getByRole('radiogroup', { name: 'Aparece en' }).getByRole('radio', { name: 'Salidas' });
  await outOnly.click();
  await expect(row('Vale')).toContainText('Solo salidas');
  await undo(page);
  await expect(row('Vale de regalo')).toContainText('Solo salidas');
  await name.fill('Vale');
  await name.press('Enter');
  await expect(row('Vale de regalo')).toHaveCount(0);

  // Nunca se usó: se elimina sin preguntar y vuelve con Deshacer.
  await options.getByRole('button', { name: 'Eliminar' }).click();
  await expect(options.locator('.ajfold')).toHaveCount(7);
  await undo(page);
  await expect(row('Vale')).toBeVisible();

  // Ordenar con el teclado, desde el asa.
  expect(await names()).toEqual(['Efectivo', 'Transferencia']);
  await options.getByRole('button', { name: 'Mover Efectivo' }).press('ArrowDown');
  await expect.poll(names).toEqual(['Transferencia', 'Efectivo']);

  // La usada no se elimina: se deja de ofrecer.
  await row('Cheque').click();
  await expect(options.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
  await options.getByRole('button', { name: 'Dejar de ofrecer' }).click();
  await expect(main(page).getByRole('list', { name: 'Ya no se ofrecen' }).getByText('Cheque')).toBeVisible();

  // Todo sigue ahí al volver a abrir.
  await page.reload();
  await expect.poll(names).toEqual(['Transferencia', 'Efectivo']);
  await expect(row('Vale')).toBeVisible();
});

test('las vistas guardadas se renombran, se eliminan y vuelven', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/ajustes/vistas`);
  const list = main(page).getByRole('region', { name: 'Movimientos' });
  const fold = (name: string) => list.getByRole('button', { name: new RegExp(`^${name}`) });
  await fold('Anulados').click();
  const name = list.getByRole('textbox', { name: 'Nombre' });
  await name.fill('Los anulados');
  await name.press('Enter');
  await expect(fold('Los anulados')).toBeVisible();
  await list.getByRole('button', { name: 'Eliminar' }).click();
  await expect(fold('Los anulados')).toHaveCount(0);
  // Vuelve como estaba: en su sitio y abierta.
  await undo(page);
  await expect(fold('Los anulados')).toHaveAttribute('aria-expanded', 'true');
  await list.getByRole('button', { name: 'Abrir' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}/movimientos\\?`));
  // Abierta, el título de Movimientos lleva el nombre de la vista.
  await expect(titleMenu(page, mobile).getByRole('button', { name: 'Los anulados', exact: true })).toBeVisible();
});

test('prestar para anotar: solo se anota, sigue prestado al recargar y vuelve con el PIN', async ({ page, colmado, mobile }) => {
  await go(page, '/seguridad');
  await main(page).getByRole('button', { name: 'Prestar para anotar' }).click();
  await main(page).getByRole('textbox', { name: 'PIN' }).fill('4821');
  await main(page).getByRole('button', { name: 'Prestar', exact: true }).click();

  const home = page.getByRole('heading', { level: 1, name: /Colmado La Esquina/ });
  await expect(home).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  // Ninguna otra dirección abre, y al recargar sigue igual.
  for (const path of [`/e/${colmado}/movimientos`, `/e/${colmado}/cuentas`, `/e/${colmado}/transferencia`, '/respaldo', '/seguridad', '/']) {
    await go(page, path);
    await expect(page, path).toHaveURL(new RegExp(`#/e/${colmado}$`));
  }
  await page.reload();
  await expect(home).toBeVisible();

  await page.getByRole('button', { name: 'Entrada', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await expect(form.getByRole('radio', { name: 'Transferencia' })).toHaveCount(0);
  // Nada de la costumbre de quien lo presta: ni conceptos de antes, ni lo que se rellena solo, ni a quién.
  const nothingFromBefore = async () => {
    await concept(form).focus();
    await expect(form.getByRole('option')).toHaveCount(0);
    await expect(form.getByRole('group', { name: 'Conceptos de antes' })).toHaveCount(0);
    await expect(form.getByText('Como otras veces', { exact: false })).toHaveCount(0);
    await expect(form.getByText('Cliente o proveedor')).toHaveCount(0);
  };
  if (mobile) {
    await form.getByRole('button', { name: /^Más datos/ }).click();
    await expect(form.getByText('Cliente o proveedor')).toHaveCount(0);
    await form.getByRole('button', { name: 'Teclas' }).click();
  }
  await nothingFromBefore();
  if (mobile) await keypad(page, '350');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('350');
  await concept(form).fill('Venta prestada');
  await form.getByRole('button', { name: 'Anotar entrada', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(main(page).getByText('Venta prestada')).toBeVisible();
  await expect(main(page).getByText('350.00')).toBeVisible();

  // Una salida enorme se anota sin que ningún aviso cuente cuánto queda, ni los saldos se vean al elegir cuenta.
  const huge = async () => {
    await page.getByRole('button', { name: 'Salida', exact: true }).click();
    await expect(form.getByRole('button', { name: /Escribir o pegar|^Leer$/ })).toHaveCount(0);
    if (mobile) await keypad(page, '9999999');
    else await form.getByRole('textbox', { name: 'Monto' }).fill('9999999');
    await concept(form).fill('Compra grande');
  };
  const submit = () => form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await huge();
  await submit();
  await expect(form).toBeHidden();
  await huge();
  // El aviso de repetido dice que la comprobación corrió; el de saldo en negativo no puede estar a su lado.
  await expect(form.getByText('¿Está repetido?', { exact: false })).toBeVisible();
  await expect(form.getByText('quedará en', { exact: false })).toHaveCount(0);
  if (mobile) {
    await form.getByRole('button', { name: /^Cuenta: .*Cambiar$/ }).click();
    const shelf = form.getByRole('group', { name: 'Cuenta' });
    await expect(shelf.getByRole('button', { name: /^Banco/ })).toContainText('••••');
    await expect(shelf.getByRole('button', { name: 'Otra cuenta' })).toHaveCount(0);
  } else {
    await form.getByRole('combobox', { name: 'Cuenta' }).click();
    await expect(page.getByRole('option').filter({ hasText: 'Banco' })).toContainText('••••');
    await expect(page.getByRole('option', { name: /Crear/ })).toHaveCount(0);
  }
  await go(page, `/e/${colmado}`);
  await expect(form).toBeHidden();

  // El impuesto por transferencia se marca para lo que se anota, sin cambiar lo que tiene puesto quien presta.
  // A quien presta, en ancho, Nuevo se le abre como pantalla y no como hoja.
  const sheet = form.or(page.getByRole('region', { name: 'Nuevo movimiento' }));
  const tax = sheet.getByRole('switch', { name: /por transferencia/ });
  const byTransfer = async () => {
    await go(page, `/e/${colmado}/nuevo?tipo=salida`);
    if (mobile) await keypad(page, '1000');
    else await sheet.getByRole('textbox', { name: 'Monto' }).fill('1000');
    await pickAccount(sheet, mobile, 'Banco');
    if (mobile) await sheet.getByRole('button', { name: /^Más datos/ }).click();
    await sheet.getByRole('combobox', { name: 'Método de pago' }).click();
    await page.getByRole('option', { name: 'Transferencia' }).click();
    if (mobile) await sheet.getByRole('button', { name: 'Teclas' }).click();
  };
  await byTransfer();
  await expect(tax).not.toBeChecked();
  await tax.click();
  await expect(tax).toBeChecked();
  await go(page, `/e/${colmado}`);
  await expect(form).toBeHidden();

  await page.getByRole('button', { name: 'Devolver' }).click();
  const back = page.getByRole('dialog', { name: 'Devolver' });
  await back.getByLabel('PIN').fill('0000');
  await back.getByRole('button', { name: 'Devolver' }).click();
  await expect(back.getByText('Ese no es el PIN.')).toBeVisible();
  await back.getByLabel('PIN').fill('4821');
  await back.getByRole('button', { name: 'Devolver' }).click();
  await expect(page.getByText('Se anotaron 2 movimientos mientras estuvo prestado.')).toBeVisible();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await byTransfer();
  await expect(tax).not.toBeChecked();
});

test('prestado, un día ya cerrado no se elige y no se crean categorías', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/cierres`);
  await main(page).getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(main(page).getByText(/^Cerrado: /)).toBeVisible();
  await go(page, '/seguridad');
  await main(page).getByRole('button', { name: 'Prestar para anotar' }).click();
  await main(page).getByRole('textbox', { name: 'PIN' }).fill('4821');
  await main(page).getByRole('button', { name: 'Prestar', exact: true }).click();
  await page.getByRole('button', { name: 'Salida', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });

  await form.getByRole('group', { name: 'Categoría' }).getByRole('button', { name: 'Todas' }).click();
  const category = form.getByRole('combobox', { name: 'Categoría' });
  await category.fill('Categoría inventada');
  await expect(page.getByRole('option', { name: /Crear/ })).toHaveCount(0);

  if (mobile) {
    await form.getByRole('button', { name: 'Teclas' }).click();
    await form.getByRole('button', { name: /^Fecha: / }).click();
    await form.getByRole('group', { name: 'Fecha' }).getByRole('button', { name: 'Otro día' }).click();
  }
  const day = mobile ? page.getByRole('dialog', { name: 'Fecha' }).getByRole('textbox') : form.getByRole('textbox', { name: 'Fecha', exact: true });
  await fillDate(day, '1/1/2020');
  await expect(form.getByText('Ese día ya está cerrado', { exact: false })).toBeVisible();
});

test('reglas y protección: dice lo obligatorio y el cierre, y guarda desde qué monto avisa una señal', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/reglas`);
  await expect(page.getByRole('heading', { level: 1, name: 'Reglas y protección' })).toBeVisible();
  await expect(main(page).getByText('Monto, Concepto')).toBeVisible();
  await expect(main(page).getByText('Nada cerrado todavía')).toBeVisible();

  const box = main(page).getByRole('textbox', { name: 'Desde qué monto avisa una señal' });
  await box.fill('mucho');
  await box.press('Enter');
  await expect(main(page).getByText('Escribe un monto, como 500')).toBeVisible();
  await box.fill('1500');
  await box.press('Enter');
  await expect(page.getByText('Las señales avisan desde RD$1,500.00')).toBeVisible();
  await page.reload();
  await expect(box).toHaveValue(/1,?500/);

  // Deja rastro, y los cierres se abren desde su fila.
  await go(page, `/e/${colmado}/historial`);
  await expect(main(page).getByText(/Se cambió desde qué monto avisan las señales/)).toBeVisible();
  await go(page, `/e/${colmado}/ajustes/reglas`);
  await main(page).getByRole('link', { name: /Nada cerrado todavía/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/e/${colmado}/cierres`));
});

test('módulos: un perfil de partida enseña qué cambia, lo aplica de una vez y se deshace', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  const chip = (name: string) => main(page).getByRole('button', { name, exact: true });
  const apply = main(page).getByRole('button', { name: 'Aplicar' });
  await expect(chip('Vendo solo')).toBeVisible();

  // Elegir uno no toca nada: dice qué se enciende y qué se apaga.
  await chip('Cliente de un contador').click();
  await expect(main(page).getByText('Impuestos, Libros')).toBeVisible();
  await expect(main(page).getByRole('switch', { name: 'Facturas' })).toBeChecked();

  await apply.click();
  await expect(page.getByText('Puesto lo de «Cliente de un contador»')).toBeVisible();
  await expect(main(page).getByRole('switch', { name: 'Facturas' })).not.toBeChecked();
  await expect(chip('Cliente de un contador')).toHaveAttribute('aria-pressed', 'true');
  await expect(apply).toHaveCount(0);

  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(main(page).getByRole('switch', { name: 'Facturas' })).toBeChecked();
});

test('un interruptor se queda como se deja mientras se guarda', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  const invoices = main(page).getByRole('switch', { name: 'Facturas' });
  await expect(invoices).toBeChecked();
  // Cuadro a cuadro desde que se toca: el control va atado al dato, y volvía a como estaba hasta que llegaba el nuevo.
  const seen = await invoices.evaluate(async (el: HTMLInputElement) => {
    const states: boolean[] = [];
    el.click();
    const until = performance.now() + 800;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      states.push(el.checked);
    }
    return states;
  });
  expect(new Set(seen)).toEqual(new Set([false]));
  await page.reload();
  await expect(invoices).not.toBeChecked();
});

test('inicio, barra y anotar se ordenan sobre su miniatura con el teclado, y «Como venía» lo deshace', async ({ page, colmado }) => {
  const restore = () => page.getByRole('button', { name: 'Como venía' }); // En el teléfono va arriba, fuera de la página.

  await go(page, `/e/${colmado}/ajustes/barra`);
  const bar = main(page).getByRole('list', { name: /barra/i }).first();
  await expect(bar.getByText('Anotar')).toBeVisible();
  await expect(restore()).toHaveCount(0);
  const before = await bar.getByRole('listitem').allTextContents();
  await bar.getByRole('button', { name: 'Mover Movimientos' }).press('ArrowRight');
  await expect(bar.getByRole('listitem')).not.toHaveText(before);
  await restore().click();
  await expect(bar.getByRole('listitem')).toHaveText(before);

  for (const [path, title] of [['inicio', 'Inicio'], ['anotar', 'Al anotar']] as const) {
    await go(page, `/e/${colmado}/ajustes/${path}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const grips = main(page).getByRole('button', { name: /^Mover / });
    await expect(grips.first()).toBeVisible();
    const order = () => grips.evaluateAll((all) => all.map((g) => g.getAttribute('aria-label')));
    const was = await order();
    await grips.first().press('ArrowDown');
    await expect.poll(order).not.toEqual(was);
    await restore().click();
    await expect.poll(order).toEqual(was);
  }
});

test('formatos: lo elegido se ve al momento en los últimos movimientos', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes`);
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
  await go(page, '/ajustes/formatos');
  const sample = main(page).getByRole('list', { name: 'Así se ven' });
  await expect(sample.getByRole('listitem')).toHaveCount(3);
  await expect(sample).toContainText(/RD\$[\d,]+\.\d\d/);
  await main(page).getByRole('button', { name: '1.234,50' }).or(main(page).getByRole('radio', { name: '1.234,50' })).click();
  await expect(sample).toContainText(/RD\$[\d.]+,\d\d/);
  await main(page).getByRole('button', { name: '2026-11-24' }).or(main(page).getByRole('radio', { name: '2026-11-24' })).click();
  await expect(sample).toContainText(/\d{4}-\d\d-\d\d/);
});

test('perfil fiscal: un RNC cuyo último dígito no cuadra avisa una vez y a la segunda se guarda', async ({ page, colmado }) => {
  // El estudio es el que ya tiene perfil fiscal.
  await go(page, `/e/${colmado}`);
  await go(page, '/');
  await page.getByRole('main').getByText('Estudio Creativo Brisa, SRL', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await go(page, `${new URL(page.url()).hash.slice(1)}/ajustes/impuestos`);
  const rnc = main(page).getByRole('textbox', { name: /RNC|cédula/i }).first();
  await rnc.fill('101000001');
  await rnc.press('Enter');
  await expect(main(page).getByText('Si está bien escrito, confírmalo otra vez.')).toBeVisible();
  await rnc.press('Enter');
  await expect(main(page).getByText('Si está bien escrito, confírmalo otra vez.')).toHaveCount(0);
  await expect(page.getByText('Datos fiscales guardados').last()).toBeVisible();
  await page.reload();
  await expect(rnc).toHaveValue('1-01-00000-1');
});

test('en un teléfono estrecho, ninguna fila de Ajustes se queda en «…»', async ({ page, colmado }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  // Lo que no cabe entero: cortado a lo ancho o por renglones.
  const cut = () =>
    main(page).evaluate((root) =>
      Array.from(root.querySelectorAll<HTMLElement>('.ajnav__value, .ui-row__title, .ui-row__meta'))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
        .map((el) => el.textContent),
    );
  for (const [path, seen] of [
    ['ajustes', /Campos y categorías/],
    ['ajustes/reglas', /Se reabre con un motivo/],
    ['ajustes/plantilla', /Crear un espacio con una plantilla/],
  ] as const) {
    await go(page, `/e/${colmado}/${path}`);
    await expect(main(page).getByRole('link', { name: seen }).first()).toBeVisible();
    await expect.poll(cut, { message: path }).toEqual([]);
  }
});
