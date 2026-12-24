// Cada comprobación se celebra una sola vez, aunque el componente se monte dos o se vuelva a la pantalla.
const seen = new Set<string>();

export function once(key: string, run: () => void): void {
  if (seen.has(key)) return;
  seen.add(key);
  run();
}
