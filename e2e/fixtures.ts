// Base de las pruebas E2E. Cada prueba abre un perfil de Chromium NUEVO y persistente en una carpeta temporal, como el
// de una persona: un contexto de incógnito (el de Playwright por defecto) guarda OPFS en memoria. El perfil se borra al
// terminar. Las que piden `colmado` parten de una copia del ejemplo ya cargado (example.ts).
import { test as base, expect, type BrowserContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sharedExample, sweepProfiles, type Demo } from './example';

/** El Chromium de la caché de Playwright (la versión que espera @playwright/test no está descargada). */
export function findChromium(): string | undefined {
  if (process.env['CHROMIUM_PATH']) return process.env['CHROMIUM_PATH'];
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cache)) return undefined;
  const builds = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const b of builds) {
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const p = join(cache, b, sub, 'chrome');
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

interface Fixtures {
  /** Errores de consola y excepciones de la página principal: la prueba falla si queda alguno. */
  consoleErrors: string[];
  /** Id del espacio «Colmado La Esquina» tras cargar los datos de ejemplo (y la página ya en su Inicio). */
  colmado: string;
  /** ¿La prueba corre en el proyecto móvil? */
  mobile: boolean;
}

type LaunchOptions = NonNullable<Parameters<PlaywrightWorkerArgs['playwright']['chromium']['launchPersistentContext']>[1]>;

function launch(playwright: PlaywrightWorkerArgs['playwright'], dir: string, options: LaunchOptions): Promise<BrowserContext> {
  const executablePath = findChromium();
  return playwright.chromium.launchPersistentContext(dir, { ...(executablePath !== undefined ? { executablePath } : {}), headless: true, locale: 'es-DO', timezoneId: 'America/Santo_Domingo', ...options });
}

/** La prueba pide `colmado`: su perfil nace de la copia del ejemplo. */
const usesDemo = (fn: unknown): boolean => /^[^{]*\{[^}]*\bcolmado\b/.test(String(fn));

export const test = base.extend<Fixtures, { demo: () => Promise<Demo> }>({
  // Contra una compilación, el ejemplo se guarda y lo usan todas las tandas; contra el servidor de desarrollo, se carga
  // una vez por proceso. Solo si alguna prueba lo pide.
  demo: [
    async ({ playwright }, use, info) => {
      sweepProfiles('cuadra-e2e-');
      const baseURL = info.project.use.baseURL;
      const prepare = async (dir: string): Promise<string> => {
        const context = await launch(playwright, dir, baseURL ? { baseURL } : {});
        try {
          const page = context.pages()[0] ?? (await context.newPage());
          const ws = await loadDemo(page);
          // Cada prueba copia este perfil: con los cuatro libros dentro, ninguna los trae mientras prueba.
          await allBooks(page);
          return ws;
        } finally {
          await context.close();
        }
      };
      let own: string | undefined;
      const ownExample = async (): Promise<Demo> => {
        own = mkdtempSync(join(tmpdir(), 'cuadra-e2e-ejemplo-'));
        return { dir: own, ws: await prepare(own) };
      };
      let ready: Promise<Demo> | undefined;
      await use(() => (ready ??= sharedExample(baseURL, findChromium() ?? 'el de Playwright', prepare).then((d) => d ?? ownExample())));
      if (own !== undefined) rmSync(own, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],
  context: async ({ playwright, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme, baseURL, demo }, use, info) => {
    const dir = mkdtempSync(join(tmpdir(), 'cuadra-e2e-'));
    if (usesDemo(info.fn)) cpSync((await demo()).dir, dir, { recursive: true });
    const context = await launch(playwright, dir, {
      viewport,
      isMobile,
      hasTouch,
      ...(deviceScaleFactor !== undefined ? { deviceScaleFactor } : {}),
      ...(userAgent ? { userAgent } : {}),
      colorScheme,
      acceptDownloads: true,
      // Sin un idioma UTF-8 (una sesión ssh), Chromium no lee una ruta con tildes y al elegir ese archivo no entrega
      // nada. La carpeta de cada prueba lleva su título.
      env: { ...(process.env as Record<string, string>), LC_ALL: 'C.UTF-8' },
      ...(baseURL ? { baseURL } : {}),
    });
    // Chromium tiene showSaveFilePicker, pero sin pantalla el diálogo nativo se cancela solo. Sin él, la app cae a
    // la descarga normal, que es lo que Playwright sabe recoger (el selector nativo no se puede automatizar).
    await context.addInitScript(() => {
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
    });
    try {
      await use(context);
    } finally {
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  page: async ({ context }, use) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await use(page);
  },
  mobile: async ({ isMobile }, use) => use(isMobile),
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      await use(errors);
      expect(errors, 'errores de consola').toEqual([]);
    },
    { auto: true },
  ],
  colmado: async ({ page, demo }, use) => {
    const { ws } = await demo();
    await page.goto(`/#/e/${ws}`);
    await expect(page.getByRole('heading', { level: 1, name: /Colmado La Esquina/ })).toBeVisible();
    await use(ws);
  },
});

export { expect };

/** Bienvenida → «Ver un ejemplo» → Inicio del colmado, que es el primero en estar. Devuelve su id. Los otros tres
 * libros siguen llegando detrás: quien los necesite, que llame a allBooks. */
export async function loadDemo(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ver un ejemplo' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 90_000 });
  await expect(page.getByRole('heading', { level: 1, name: /Colmado La Esquina/ })).toBeVisible();
  return wsFromUrl(page);
}

/** Va al selector y espera a que estén los cuatro libros del ejemplo; el último en llegar es el de la iglesia. */
export async function allBooks(page: Page): Promise<void> {
  await go(page, '/');
  await expect(page.getByRole('main').getByRole('link', { name: /^Iglesia Camino de Luz/ })).toBeVisible({ timeout: 90_000 });
}

export function wsFromUrl(page: Page): string {
  const m = /#\/e\/([^/?]+)/.exec(page.url());
  if (!m?.[1]) throw new Error(`sin espacio en ${page.url()}`);
  return m[1];
}

/** Navega dentro de la app por la ruta hash. */
export async function go(page: Page, path: string): Promise<void> {
  await page.goto(`/#${path.startsWith('/') ? path : `/${path}`}`);
}

/** Texto visible de una cifra (`RD$1,234.50`, `−RD$350.00`) → unidad menor. */
export function minorOf(text: string): number {
  const clean = text.replace(/\s/g, '');
  const m = /([−-])?[A-Z]*\$?([\d,]+)\.(\d{2})/.exec(clean);
  if (!m) throw new Error(`sin cifra en «${text}»`);
  const sign = m[1] ? -1 : 1;
  return sign * (Number(m[2]!.replace(/,/g, '')) * 100 + Number(m[3]));
}

/** Contexto extra con el mismo perfil (segunda pestaña). */
export async function secondTab(context: BrowserContext): Promise<Page> {
  return context.newPage();
}
