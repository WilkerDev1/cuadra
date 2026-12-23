// Cada demostración se descarga cuando le falta poco para verse, y una sola vez.
export type Mount = (root: HTMLElement) => void;

const waiting = new Set<() => void>();

export function near(selector: string, load: () => Promise<{ mount: Mount }>): void {
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) return;
  const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) start(); }, { rootMargin: '700px 0px' });
  const start = (): void => {
    observer.disconnect();
    waiting.delete(start);
    void load().then(({ mount }) => mount(root));
  };
  waiting.add(start);
  observer.observe(root);
}

/** Trae ya lo que falte: para seguir sin conexión hay que tenerlo todo. */
export function loadAll(): void {
  for (const start of [...waiting]) start();
}
