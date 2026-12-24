// Un hecho, una respuesta: lo que cuadra o termina se mueve una vez, se anuncia una vez y vibra una vez.
import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, go, loadDemo, test } from './fixtures';
import { keypad, quickExpense } from './helpers';

interface Heard {
  said: string[];
  buzz: number;
  toasts: string[];
  /** Animaciones que cambian de sitio, tamaño o forma y duran algo. */
  moved: string[];
  /** Animaciones que empezaron; las del formulario llevan « en hoja». */
  started: string[];
}

/** Apunta lo que se anuncia, lo que vibra, los avisos y lo que se mueve. Va antes de abrir la página. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const heard = { said: [] as string[], buzz: 0, toasts: [] as string[], moved: [] as string[], started: [] as string[] };
    (window as unknown as { __heard: typeof heard }).__heard = heard;
    Object.defineProperty(document, 'ariaNotify', { configurable: true, value: (s: string) => heard.said.push(s) });
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (p: number | number[]) => {
        if (Array.isArray(p)) heard.buzz += 1; // el sello; las teclas mandan un número
        return true;
      },
    });
    document.addEventListener('animationstart', (e) => heard.started.push(e.animationName + (e.target instanceof Element && e.target.closest('dialog, form') !== null ? ' en hoja' : '')), true);
    const seen = new WeakSet<Animation>();
    const look = () => {
      for (const a of document.getAnimations()) {
        const effect = a.effect;
        if (seen.has(a) || !(effect instanceof KeyframeEffect)) continue;
        seen.add(a);
        if (Number(effect.getTiming().duration) <= 1) continue;
        for (const frame of effect.getKeyframes()) {
          const props = ['transform', 'translate', 'scale', 'rotate', 'clipPath'].filter((p) => p in frame);
          if (props.length === 0) continue;
          const name = 'animationName' in a ? String(a.animationName) : 'transition';
          heard.moved.push(`${name}: ${props.join(', ')} en ${effect.target?.className ?? ''}${effect.pseudoElement ?? ''}`);
          break;
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver((list) => {
        for (const m of list) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches('.ui-toast')) heard.toasts.push(n.innerText);
      }).observe(document.body, { subtree: true, childList: true });
    });
  });
}

const heard = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);
const forget = (page: Page) =>
  page.evaluate(() => {
    Object.assign((window as unknown as { __heard: Heard }).__heard, { said: [], buzz: 0, toasts: [], moved: [], started: [] });
  });

test.beforeEach(async ({ page }) => listen(page));

async function importCsv(page: Page, ws: string, rows: number, skip: number) {
  const file = test.info().outputPath(`momentos-${rows}-${skip}.csv`);
  const tag = `Momento ${rows}-${skip}`;
  await writeFile(file, ['Fecha,Concepto,Monto', ...Array.from({ length: rows }, (_, i) => `2026-01-0${i + 1},"${tag}: línea ${i + 1}",${(i + 1) * 100}.50`)].join('\r\n'), 'utf8');
  await go(page, `/e/${ws}/importar`);
  const main = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), main.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await expect(main.getByRole('button', { name: `Traer ${rows} movimientos` })).toBeVisible();
  const list = main.getByRole('list', { name: 'Lo que va a entrar' });
  for (let i = 0; i < skip; i += 1) {
    await list.getByRole('button', { name: new RegExp(`línea ${i + 1}`) }).first().click();
    const sheet = page.getByRole('dialog', { name: new RegExp(`línea ${i + 1}`) });
    await sheet.getByRole('switch', { name: 'Traer este movimiento' }).uncheck();
    await sheet.getByRole('button', { name: 'Cerrar' }).click();
  }
  await forget(page);
  await main.getByRole('button', { name: `Traer ${rows - skip} movimientos` }).click();
  return main;
}

test('importar entero lleva sello, una vibración y ningún aviso; con una fila fuera, no', async ({ page, colmado }) => {
  const main = await importCsv(page, colmado, 3, 0);
  await expect(main.getByRole('heading', { name: 'Entraron 3 movimientos' })).toBeFocused();
  await expect(main.getByText('El archivo y el libro suman lo mismo').first()).toBeVisible();
  await expect(main.locator('.ui-stamp--play')).toHaveCount(1);
  await expect.poll(async () => (await heard(page)).buzz).toBe(1);
  let h = await heard(page);
  expect(h.toasts).toEqual([]);
  expect(h.said.filter((s) => s.includes('movimientos'))).toEqual([]); // lo lee el foco

  await main.getByRole('button', { name: 'Traer otro' }).click();
  await importCsv(page, colmado, 3, 1);
  await expect(main.getByRole('heading', { name: 'Entraron 2 movimientos' })).toBeFocused();
  await expect(main.getByText('1 fila quedó fuera')).toBeVisible();
  await expect(main.locator('.ui-stamp')).toHaveCount(0);
  h = await heard(page);
  expect(h.buzz).toBe(0);
});

test('respaldar: el sello, un anuncio y ningún aviso; al volver no se repite', async ({ page, colmado }) => {
  expect(colmado).not.toBe('');
  await go(page, '/respaldo');
  const card = page.getByRole('region', { name: 'Descargar respaldo' });
  await forget(page);
  await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  await expect(card.getByText('Respaldo comprobado')).toBeVisible();
  await expect(card.locator('.ui-stamp--play')).toHaveCount(1);
  await expect.poll(async () => (await heard(page)).buzz).toBe(1);
  await page.waitForTimeout(600); // más que la espera del aviso
  const h = await heard(page);
  expect(h.said).toHaveLength(1);
  expect(h.said[0]).toContain('Respaldo comprobado');
  expect(h.toasts).toEqual([]);
  await go(page, '/ajustes');
  await go(page, '/respaldo');
  await expect(card.getByTestId('backup-age')).toHaveText('Hoy');
  await page.waitForTimeout(600);
  expect(await heard(page)).toMatchObject({ buzz: 1, toasts: [] });
});

test('salir antes de que termine el respaldo: lo dice un aviso', async ({ page, colmado }) => {
  await go(page, '/respaldo');
  await forget(page);
  const download = page.waitForEvent('download');
  await page.getByRole('region', { name: 'Descargar respaldo' }).getByRole('button', { name: 'Descargar respaldo' }).click();
  await page.evaluate((ws) => {
    location.hash = `/e/${ws}/movimientos`;
  }, colmado);
  await download;
  await expect(page.locator('.ui-toast')).toContainText('Respaldo comprobado');
  const h = await heard(page);
  expect(h.said).toHaveLength(1);
  expect(h.buzz).toBe(0);
});

test('terminar las preguntas: lo oye el lector una vez, sin aviso', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Mi dinero' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '¿Cómo te llega el dinero?' })).toBeFocused();
  await forget(page);
  await page.getByRole('button', { name: 'Saltar' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: '¿Cuánto tienes?' })).toBeVisible();
  await page.waitForTimeout(600);
  const h = await heard(page);
  expect(h.toasts).toEqual([]);
  expect(h.said.filter((s) => s.includes('Todo listo'))).toHaveLength(1);
  expect(h.buzz).toBe(0); // no había nada que comparar
});

test('un lote que llega a su total: el sello se dibuja una vez por vez que cuadra', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  const main = page.getByRole('dialog', { name: 'Anotar varios' });
  await main.locator('[data-paper-total]').fill('900');
  if (mobile) await main.getByRole('button', { name: 'Usar las teclas de montos' }).click();
  await forget(page);
  // Sin número en el concepto: la tabla lo tomaría por el monto (ese caso tiene su prueba en varios.spec.ts).
  const line = async (n: number, amount: string) => {
    const text = `Momento ${n === 1 ? 'uno' : 'dos'}`;
    if (mobile) {
      await page.locator('[data-write]').fill(text);
      await keypad(page, amount);
      await page.getByRole('button', { name: 'Añadir', exact: true }).click();
    } else {
      await main.getByRole('textbox', { name: `Concepto, fila ${n}` }).fill(text);
      await main.getByRole('textbox', { name: `Sale, fila ${n}` }).fill(amount);
    }
  };
  await line(1, '400');
  await expect(main.getByRole('region', { name: 'Contra el papel' })).toContainText('Faltan');
  await expect(main.locator('.ui-stamp')).toHaveCount(0);
  await line(2, '500');
  await expect(main.locator('.ui-stamp--play')).toHaveCount(1);
  await expect.poll(async () => (await heard(page)).buzz).toBe(1);
  // Lo dice la región viva de la cifra: ni aviso ni segundo anuncio.
  await expect(main.getByRole('status').filter({ hasText: 'Cuadra' })).toBeVisible();
  const h = await heard(page);
  expect(h.toasts).toEqual([]);
  expect(h.said).toEqual([]);
});

test('lo recién anotado entra en su lista una vez, y el resaltador no se vuelve a trazar', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  await expect(page.getByRole('main').getByText(/^[\d,]+ movimientos/).first()).toBeVisible();
  await forget(page);
  await quickExpense(page, colmado, mobile, '321', 'Entra una vez');
  await expect(page.locator('.ui-toast')).toContainText('Anotado');
  await expect.poll(async () => (await heard(page)).started.filter((n) => n === 'ui-enter').length).toBe(1);
  await expect(page.locator('.ui-enter')).toHaveCount(0); // ya es una fila más
  const h = await heard(page);
  expect(h.toasts).toHaveLength(1);
  expect(h.said.filter((s) => s.includes('Anotado'))).toHaveLength(1);

  await go(page, `/e/${colmado}`);
  await expect(page.getByRole('main').getByText('Entra una vez').first()).toBeVisible();
  await page.waitForTimeout(800);
  await forget(page);
  await quickExpense(page, colmado, mobile, '123', 'Sin retrazar');
  await expect(page.getByRole('main').getByText('Sin retrazar').first()).toBeVisible();
  await page.waitForTimeout(800);
  const { started } = await heard(page);
  // En el móvil el teclado resalta la cifra que se escribe: esa raya es de la hoja. La de Inicio no se mueve.
  if (mobile) expect(started).toContain('ui-hl en hoja');
  expect(started).not.toContain('ui-hl');
});

test('con movimiento reducido nada cambia de sitio, tamaño ni forma', async ({ page, colmado, mobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await forget(page);
  await quickExpense(page, colmado, mobile, '55', 'Quieto');
  await go(page, `/e/${colmado}/movimientos`);
  await expect(page.getByRole('main').getByText('Quieto').first()).toBeVisible();
  await go(page, `/e/${colmado}/resumen`);
  await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
  await go(page, '/respaldo');
  const card = page.getByRole('region', { name: 'Descargar respaldo' });
  await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Descargar respaldo' }).click()]);
  await expect(card.locator('.ui-stamp')).toBeVisible();
  // El sello aparece puesto, y vibra igual.
  await expect.poll(async () => (await heard(page)).buzz).toBe(1);
  expect((await heard(page)).moved).toEqual([]);
});

test('a medianoche «Hoy» pasa a «Ayer» sin tocar nada', async ({ page, mobile }) => {
  // 23:58 en la zona de las pruebas (UTC−4, sin horario de verano).
  await page.clock.install({ time: new Date('2026-12-23T03:58:00Z') });
  const ws = await loadDemo(page);
  await quickExpense(page, ws, mobile, '77', 'Antes de medianoche');
  await go(page, `/e/${ws}/movimientos`);
  const main = page.getByRole('main');
  await expect(main.getByText('Antes de medianoche').first()).toBeVisible();
  // En la tabla de escritorio el día es la cabecera de su fila; en la lista del teléfono, un título que empieza por su número.
  if (!mobile) await main.getByRole('button', { name: 'Ver en tabla' }).click();
  const day = (name: 'Hoy' | 'Ayer') => main.getByRole(mobile ? 'heading' : 'rowheader', { name: new RegExp(mobile ? `^\\d+\\s*${name}` : `^${name}`) });
  await expect(day('Hoy')).toBeVisible();
  await page.clock.runFor('10:00');
  await expect(day('Hoy')).toHaveCount(0);
  await expect(day('Ayer')).toBeVisible();
});
