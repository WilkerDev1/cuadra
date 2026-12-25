import { createHash } from 'node:crypto';
import { APP } from './site';

/**
 * Hasta la 0.1 la app vivía en la raíz. La portada manda a `/app/` a quien llega por un enlace viejo (`#/…`) y a las
 * instalaciones antiguas, que siguen abriendo la raíz en su propia ventana. Es el único script del sitio.
 */
export const HANDOFF_SCRIPT = `(function () {
  var old = location.hash.startsWith('#/');
  var installed = navigator.standalone === true || ['standalone', 'minimal-ui', 'window-controls-overlay'].some(function (mode) {
    return matchMedia('(display-mode: ' + mode + ')').matches;
  });
  if (old || installed) location.replace(${JSON.stringify(APP)} + location.search + (old ? location.hash : ''));
})();`;

export const HANDOFF_HASH = `sha256-${createHash('sha256').update(HANDOFF_SCRIPT).digest('base64')}`;
