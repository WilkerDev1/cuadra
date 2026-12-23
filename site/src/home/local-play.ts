// Lo que la página ha pedido, medido por el propio navegador, y qué pasa si intenta sacar algo.
import { isCalm } from '../hero/motion';
import { loadAll } from './near';

/** `.invalid` no existe ni puede existir: aunque el navegador dejara salir la petición, no llegaría a nadie. */
const OUTSIDE = 'https://otro-sitio.invalid/';
const KINDS: readonly [RegExp, string, string][] = [
  [/\.js$/, 'programa', 'programas'], [/\.css$/, 'hoja de estilo', 'hojas de estilo'], [/\.woff2$/, 'letra', 'letras'],
  [/\.(png|svg|ico)$/, 'imagen', 'imágenes'], [/\/$/, 'página', 'páginas'],
];

const row = (name: string, value: string): HTMLElement => {
  const line = document.createElement('div');
  line.append(Object.assign(document.createElement('dt'), { textContent: name }), Object.assign(document.createElement('dd'), { textContent: value }));
  return line;
};
const weigh = (bytes: number): string => `${(bytes / 1000).toFixed(1)} KB`;

export function mount(root: HTMLElement): void {
  const find = (name: string): HTMLElement => {
    const node = root.querySelector<HTMLElement>(`[data-${name}]`);
    if (!node) throw new Error(`Ticket: falta ${name}`);
    return node;
  };
  const [ticket, log, own, net, kinds] = [find('ticket'), find('log'), find('own'), find('net'), find('kinds')];

  function count(): void {
    const asked = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')] as PerformanceResourceTiming[];
    const mine = asked.filter(({ name }) => new URL(name).origin === location.origin);
    // Un intento bloqueado también queda en la lista del navegador, pero de aquí no salió.
    const outside = asked.filter(({ name }) => /^https?:/.test(name) && !name.startsWith(location.origin) && name !== OUTSIDE);
    const sum = (list: PerformanceResourceTiming[]): number => list.reduce((all, { encodedBodySize }) => all + encodedBodySize, 0);
    const rows = KINDS.flatMap(([pattern, one, many]) => {
      const some = mine.filter(({ name }) => pattern.test(new URL(name).pathname));
      return some.length === 0 ? [] : [row(`${some.length} ${some.length === 1 ? one : many}`, weigh(sum(some)))];
    });
    kinds.replaceChildren(...rows.reverse());
    own.hidden = false;
    const total = own.querySelector('dd');
    if (total) total.textContent = weigh(sum(mine));
    find('others').textContent = String(outside.length);
  }

  function print(text: string, result: string): void {
    const before = ticket.offsetHeight;
    log.replaceChildren(document.createElement('li'));
    log.firstElementChild?.append(text, Object.assign(document.createElement('b'), { textContent: result }));
    const grown = ticket.offsetHeight - before || 28;
    if (isCalm()) return;
    // El papel nuevo empuja desde la ranura, a tirones, como una impresora de caja.
    ticket.animate([{ transform: `translateY(${-grown}px)` }, { transform: 'none' }], { duration: 620, easing: 'steps(7)' });
  }

  find('leak').addEventListener('click', () => {
    let blocked = false;
    const seen = (event: SecurityPolicyViolationEvent): void => {
      if (event.blockedURI.includes('otro-sitio.invalid')) blocked = true;
    };
    document.addEventListener('securitypolicyviolation', seen);
    void fetch(OUTSIDE, { method: 'POST', body: 'saldo=8000', mode: 'no-cors' })
      .catch(() => undefined)
      .then(() => new Promise((done) => setTimeout(done, 60)))
      .then(() => {
        document.removeEventListener('securitypolicyviolation', seen);
        print('Enviar «saldo 8,000»', blocked ? 'Bloqueado' : 'No salió');
        count();
      });
  });

  const wire = (): void => {
    net.textContent = navigator.onLine ? 'Ahora hay internet' : 'Sin internet';
    net.classList.toggle('is-off', !navigator.onLine);
  };
  addEventListener('offline', wire);
  addEventListener('online', wire);
  wire();
  // Para seguir sin conexión hay que tener ya lo que falta por ver.
  loadAll();
  void import('../hero/understand');
  count();
  new PerformanceObserver(count).observe({ type: 'resource' });
}
