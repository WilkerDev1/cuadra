// Los enlaces sueltos (`<a href={hrefOf(…)}>`) cambian la almohadilla sin pasar por el router: su entrada nace sin
// clave propia ni rastro, y la página nueva heredaría el sitio de la anterior. Un solo oyente los lleva por el router;
// quien ya atiende su clic (`preventDefault`) o lo abre aparte (Ctrl, otra pestaña) se queda como está.
import { createPath } from 'react-router';
import type { createHashRouter } from 'react-router';

type Router = ReturnType<typeof createHashRouter>;

type Click = Pick<MouseEvent, 'defaultPrevented' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;
type Anchor = Pick<HTMLAnchorElement, 'getAttribute' | 'hasAttribute'>;

/** La ruta de la app a la que lleva este clic, o `null` si el clic es cosa del navegador o de otro. */
export function routeOfClick(click: Click, anchor: Anchor | null): string | null {
  if (anchor === null || click.defaultPrevented || click.button !== 0) return null;
  if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return null;
  if (anchor.hasAttribute('download') || (anchor.getAttribute('target') ?? '_self') !== '_self') return null;
  const href = anchor.getAttribute('href') ?? '';
  // `#main` es un salto dentro de la página, no una ruta.
  return href.startsWith('#/') ? href.slice(1) : null;
}

export function followLinks(router: Router): () => void {
  const onClick = (event: MouseEvent) => {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    const to = routeOfClick(event, anchor);
    if (to === null) return;
    event.preventDefault();
    // Como `<Link>`: volver a tocar el enlace de donde ya se está no añade una entrada al historial.
    void router.navigate(to, { viewTransition: true, replace: createPath(router.state.location) === to });
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}
