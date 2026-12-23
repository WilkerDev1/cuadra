/** Desde qué monto avisa una señal, de lo que se escribe: vacío es «desde cualquiera» (0). null: no vale. */
export function signalFloor(text: string, parse: (text: string) => number | null): number | null {
  if (text.trim() === '') return 0;
  const minor = parse(text);
  return minor === null || minor < 0 ? null : minor;
}
