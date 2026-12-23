// «Menos movimiento» sin pedirlo al sistema. Todo el movimiento reducido de Cuadra ya está escrito en consultas
// `prefers-reduced-motion` (base.css, tokens.css y cada feature): en vez de repetirlo, se reescribe la consulta para que
// se cumpla. Vale para las hojas de ahora y para las que lleguen con cada pantalla.
const REDUCE = /\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g;
const FREE = /\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/g;

/** La misma consulta como si el sistema pidiera menos movimiento. */
export const stillQuery = (media: string): string => media.replace(REDUCE, '(min-width: 0px)').replace(FREE, '(max-width: 0px)');

const original = new WeakMap<object, string>();

function walk(rules: CSSRuleList, on: boolean): void {
  for (const rule of Array.from(rules)) {
    if ('media' in rule) {
      const media = (rule as CSSMediaRule).media;
      const first = original.get(rule) ?? media.mediaText;
      if (first.includes('prefers-reduced-motion')) {
        original.set(rule, first);
        const next = on ? stillQuery(first) : first;
        if (media.mediaText !== next) media.mediaText = next;
      }
    }
    if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules, on);
  }
}

function applyTo(sheet: CSSStyleSheet | null, on: boolean): void {
  if (sheet === null) return;
  try {
    walk(sheet.cssRules, on);
  } catch {
    /* una hoja de otro origen no se deja leer: no es nuestra */
  }
}

let watcher: MutationObserver | null = null;

export function applyLessMotion(on: boolean, doc: Document = document): void {
  for (const sheet of Array.from(doc.styleSheets)) applyTo(sheet, on);
  watcher?.disconnect();
  watcher = null;
  if (!on || typeof MutationObserver === 'undefined') return;
  watcher = new MutationObserver((changes) => {
    for (const node of changes.flatMap((c) => Array.from(c.addedNodes))) {
      if (node instanceof HTMLStyleElement) applyTo(node.sheet, true);
      else if (node instanceof HTMLLinkElement) node.addEventListener('load', () => applyTo(node.sheet, true), { once: true });
    }
  });
  watcher.observe(doc.head, { childList: true });
}
