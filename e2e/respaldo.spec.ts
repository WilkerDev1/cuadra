// Respaldo cifrado con la contraseña de la sesión → cambio posterior → restaurar deja todo como estaba.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { balanceOf, enablePassword, expectBalance, PASSWORD, quickExpense } from './helpers';

/** Descarga un respaldo cifrado con la contraseña de la sesión y lo guarda en la carpeta de la prueba. */
async function downloadBackup(page: Page): Promise<string> {
  await go(page, '/respaldo');
  const card = page.getByRole('region', { name: 'Descargar respaldo' });
  await expect(card.getByRole('switch', { name: 'Cifrar con tu contraseña' })).toBeChecked();
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  const file = join(test.info().outputDir, download.suggestedFilename());
  await download.saveAs(file);
  return file;
}

/** Elige un archivo en «Restaurar» y espera a que la tarjeta enseñe qué trae. */
async function pickBackup(page: Page, file: string) {
  await go(page, '/respaldo');
  const restore = page.getByRole('region', { name: 'Restaurar' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), restore.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await expect(restore.getByRole('button', { name: 'Restaurar todo' })).toBeVisible({ timeout: 60_000 });
  return restore;
}

test('respaldo cifrado y restauración', async ({ page, colmado, mobile }) => {
  test.setTimeout(400_000);
  await enablePassword(page);
  const before = await balanceOf(page, colmado, 'Caja');

  const file = await downloadBackup(page);
  expect(basename(file)).toMatch(/^cuadra-\d{4}-\d{2}-\d{2}\.cuadra$/);
  const text = await readFile(file, 'latin1');
  expect(text).toContain('"format":"cuadra-encrypted"');
  expect(text).not.toContain('Colmado');
  expect(basename(file)).not.toMatch(/colmado/i);

  // Un cambio después del respaldo…
  await quickExpense(page, colmado, mobile, '777', 'Después del respaldo');
  await expectBalance(page, colmado, 'Caja', before - 77_700);

  // …desaparece al restaurar (se abre con la contraseña de la sesión, sin pedirla).
  const restore = await pickBackup(page, file);
  await restore.getByRole('button', { name: 'Restaurar todo' }).click();
  const confirm = page.getByRole('dialog', { name: '¿Reemplazar todos los datos actuales?' });
  const started = Date.now();
  await confirm.getByRole('button', { name: 'Restaurar', exact: true }).click();
  // Restaurar reescribe ~7 200 movimientos: con las pruebas en paralelo tarda bastante más que a solas.
  await expect(page.getByText('Datos restaurados').first()).toBeVisible({ timeout: 150_000 });
  test.info().annotations.push({ type: 'restaurar-ms', description: String(Date.now() - started) });
  await expectBalance(page, colmado, 'Caja', before);

  // Lo que había quedó guardado, y se puede volver a ello.
  await go(page, '/respaldo');
  const copies = page.getByRole('region', { name: 'Copias de este equipo' });
  await expect(copies.getByRole('listitem')).toHaveCount(1);
  await expect(copies.getByText('Antes de restaurar')).toBeVisible();
  await copies.getByRole('button', { name: /^Volver a la copia/ }).click();
  await page.getByRole('dialog', { name: /^¿Volver a la copia/ }).getByRole('button', { name: 'Volver', exact: true }).click();
  await expect(page.getByText(/^Volviste a la copia/).first()).toBeVisible({ timeout: 150_000 });
  await expect(copies.getByRole('listitem')).toHaveCount(2);
  await expectBalance(page, colmado, 'Caja', before - 77_700);
});

test('si Cuadra se bloquea con un respaldo abierto, lo dice y se puede volver a elegir', async ({ page, colmado }) => {
  expect(colmado).not.toBe('');
  await page.clock.install();
  await page.reload();
  await enablePassword(page);
  const file = await downloadBackup(page);
  const restore = await pickBackup(page, file);
  // Más que el plazo del bloqueo automático (5 minutos) sin tocar nada.
  await page.clock.runFor('06:00');
  const lock = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Cuadra está bloqueada' }) });
  await lock.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await lock.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(lock).toBeHidden();
  // El respaldo descifrado no sobrevive al bloqueo, pero la tarjeta no vuelve al principio en silencio.
  await expect(restore.getByText(/cerró el respaldo que tenías abierto/)).toBeVisible();
  await expect(restore.getByRole('button', { name: 'Restaurar todo' })).toHaveCount(0);
  await pickBackup(page, file);
  await expect(restore.getByText(/cerró el respaldo que tenías abierto/)).toHaveCount(0);
});

test('eliminar un espacio no borra hasta que la persona dice que tiene la copia', async ({ page, colmado }) => {
  await enablePassword(page);
  await go(page, `/e/${colmado}/ajustes/espacio`);
  const name = await page.getByLabel('Nombre', { exact: true }).inputValue();
  await page.getByRole('button', { name: /^Eliminar para siempre/ }).click();
  const dialog = page.getByRole('dialog', { name: `¿Eliminar ${name} para siempre?` });
  await dialog.getByLabel('Escribe el nombre exacto para confirmar').fill(name);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Eliminar para siempre' }).click()]);
  // Una descarga normal no dice si llegó: sale cifrada, con su nombre a la vista, y el espacio sigue ahí.
  expect(download.suggestedFilename()).toMatch(/\.cuadra$/);
  await expect(dialog.getByText(download.suggestedFilename())).toBeVisible();
  await expect(page).toHaveURL(/ajustes\/espacio/);
  await dialog.getByRole('button', { name: 'Ya tengo el archivo, eliminar' }).click();
  await expect(page.getByText(`Eliminado: ${name}`).first()).toBeVisible({ timeout: 60_000 });
});
