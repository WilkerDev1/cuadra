/** No empiezan un nombre: «Distribuidora del Norte» es DN. */
const SKIP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e']);

/** Hasta dos iniciales para reconocer a alguien de un vistazo: «Doña Carmen» es DC; «Ferretería», F. */
export function personInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const main = words.filter((w) => !SKIP.has(w.toLocaleLowerCase('es')));
  const first = (w: string | undefined) => /[\p{L}\p{N}]/u.exec(w ?? '')?.[0]?.toLocaleUpperCase('es') ?? '';
  const [a, b] = main.length === 0 ? words : main;
  return `${first(a)}${first(b)}` || '?';
}
