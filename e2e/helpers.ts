// Ayudas de interfaz compartidas por las pruebas E2E.
import type { Locator, Page } from '@playwright/test';
import { expect, go, minorOf } from './fixtures';

export function accountChip(page: Page, name: string) {
  const label = `Movimientos de ${name}`;
  const main = page.getByRole('main');
  return main.getByRole('link', { name: label, exact: true }).or(main.getByRole('button', { name: label, exact: true }));
}

/** El botón del espacio, arriba a la izquierda en el teléfono: detrás están los espacios y lo que no cabe en la barra. */
export const door = (page: Page) => page.getByRole('button', { name: /: cambiar de espacio y lo demás$/ });

/** Abre la puerta del teléfono y devuelve su hoja. */
export async function openDoor(page: Page): Promise<Locator> {
  await door(page).click();
  const behind = page.getByRole('dialog', { name: 'Tus espacios' });
  await expect(behind).toBeVisible();
  return behind;
}

/** Saldo de una cuenta leído en la tira de cuentas de Inicio. */
export async function balanceOf(page: Page, ws: string, name: string): Promise<number> {
  await go(page, `/e/${ws}`);
  const chip = accountChip(page, name);
  await expect(chip).toContainText('RD$');
  return minorOf(await chip.innerText());
}

/** Elige en un `Select`, sea una lista bajo el campo o una hoja en el teléfono. `option`: cómo empieza su nombre. */
export async function choose(select: Locator, option: string): Promise<void> {
  await select.click();
  await tap(select.page().getByRole('option', { name: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first());
}

/** Escribe en un combobox y elige la opción que queda. */
export async function searchAndChoose(combo: Locator, text: string): Promise<void> {
  await combo.click();
  await combo.fill(text);
  await tap(combo.page().getByRole('option', { name: text }).first());
}

/** Escribe en un `DateField` como una persona: «23/12/2026», «ayer», «15/3». Sin abrir el calendario. */
export async function fillDate(field: Locator, text: string): Promise<void> {
  await field.fill(text);
  await field.blur();
}

/** Elige una opción del menú abierto. */
export const chooseItem = (page: Page, name: string): Promise<void> => tap(page.getByRole('menuitem', { name }));

/**
 * Toca algo de una lista o un menú abiertos. Espera a que terminen de abrirse: con la máquina cargada, los reintentos
 * del clic sobre algo que aún crece desplazan la página, y el clic cae fuera.
 */
async function tap(item: Locator): Promise<void> {
  await item.evaluate((el) => Promise.allSettled((el.closest('[popover]')?.getAnimations() ?? []).map((a) => a.finished)));
  // El menú se mueve con la página: lo que haya que desplazar, antes del clic, y con el menú ya quieto en su sitio.
  await item.scrollIntoViewIfNeeded();
  await item.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await item.click();
}

const KEY_NAMES: Record<string, string> = {
  '0': 'cero', '1': 'uno', '2': 'dos', '3': 'tres', '4': 'cuatro', '5': 'cinco', '6': 'seis', '7': 'siete', '8': 'ocho', '9': 'nueve',
  '+': 'más', '-': 'menos', '*': 'por', '.': 'punto decimal',
};

/** Escribe una expresión con las teclas del teclado propio (`1500+250`). */
export async function keypad(page: Page, expr: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Monto' });
  for (const ch of expr) await keys.getByRole('button', { name: KEY_NAMES[ch] ?? ch, exact: true }).click();
}

/** El formulario de anotar: hoja en móvil, panel de detalle en escritorio. */
export function sheet(page: Page, mobile: boolean, name: string | RegExp) {
  return mobile ? page.getByRole('dialog', { name }) : page.getByRole('region', { name });
}

export const PASSWORD = 'una frase de prueba larga';

/** Activa la contraseña desde /seguridad y devuelve la clave de recuperación que se muestra una sola vez. */
export async function enablePassword(page: Page, password = PASSWORD): Promise<string> {
  await go(page, '/seguridad');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Proteger con contraseña' }).click();
  await main.getByRole('textbox', { name: 'Tu nombre o el del negocio' }).fill('Colmado E2E');
  // Por su papel: la sección de Seguridad que lo contiene se llama igual.
  await main.getByRole('textbox', { name: 'Contraseña', exact: true }).fill(password);
  await main.getByLabel('Repite la contraseña', { exact: true }).fill(password);
  await main.getByRole('button', { name: 'Activar contraseña' }).click();
  await expect(main.getByRole('heading', { name: 'Guarda tu clave de recuperación' })).toBeVisible();
  const key = (await main.locator('.auth-key__group').allInnerTexts()).join('-');
  expect(key).toMatch(/^(\w{4}-){5}\w{4}$/);
  await main.getByRole('checkbox').check();
  await main.locator('.auth-key__confirm').getByRole('button').click();
  await expect(main.getByRole('button', { name: 'Quitar contraseña' })).toBeVisible();
  // El aviso sale bajo el puntero, que lo detiene, y taparía lo que toque la prueba después.
  await page.mouse.move(0, 0);
  return key;
}

/** El concepto: en el teléfono, un campo con lo de antes en el estante; en el panel y en el lote, un campo con su lista. */
export function concept(form: Locator): Locator {
  return form.getByRole('textbox', { name: 'Concepto', exact: true }).or(form.getByRole('combobox', { name: 'Concepto', exact: true }));
}

/** La cuenta, en el estante del teléfono o en la lista del panel. */
export async function pickAccount(form: Locator, mobile: boolean, name: string): Promise<void> {
  if (mobile) {
    await form.getByRole('button', { name: /^Cuenta: / }).click();
    await form.getByRole('group', { name: 'Cuenta' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  } else {
    await form.getByRole('combobox', { name: 'Cuenta' }).click();
    await form.page().getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
  }
}

/** Anota una salida en Caja (teclado propio en móvil, campo de monto en escritorio). */
export async function quickExpense(page: Page, ws: string, mobile: boolean, amount: string, text: string): Promise<void> {
  await go(page, `/e/${ws}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, amount);
  else await form.getByRole('textbox', { name: 'Monto' }).fill(amount);
  await concept(form).fill(text);
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
}

/** Busca en la lista de Movimientos: el campo está siempre a la vista, también en el teléfono. */
export async function searchList(page: Page, _mobile: boolean, text: string): Promise<void> {
  const main = page.getByRole('main');
  await main.getByRole('searchbox').fill(text);
  await main.getByRole('searchbox').press('Enter');
  // Al cambiar lo que se ve, la lista empieza de cero y suelta lo marcado: hasta que no filtre, no se elige nada.
  await expect(page).toHaveURL(/[?&]f=/);
}

/** Espera a que el saldo de una cuenta en Inicio llegue a `expected` (las consultas se refrescan tras guardar). */
export async function expectBalance(page: Page, ws: string, name: string, expected: number): Promise<void> {
  await go(page, `/e/${ws}`);
  const chip = accountChip(page, name);
  await expect.poll(async () => minorOf(await chip.innerText()), { timeout: 20_000 }).toBe(expected);
}

/** Donde se lee el nombre de la pantalla cuando es un menú: en el teléfono lo pinta el marco; en ancho, su cabecera. */
export function titleMenu(page: Page, mobile: boolean): Locator {
  return mobile ? page.getByRole('banner') : page.getByRole('main').getByRole('heading', { level: 1 });
}
