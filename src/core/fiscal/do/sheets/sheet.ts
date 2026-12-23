// Una hoja de trabajo: las cifras que van en cada casilla y de qué salen. Es para copiar en la Oficina Virtual, no el
// formulario.
import type { Minor } from '../types';

export interface SheetBox {
  /** Número oficial. «A54» es la 54 del Anexo A. */
  box: string;
  amountMinor: Minor;
  /** entries: suma de lo registrado. formula: sale de otras casillas. input: lo escribe la persona. */
  from: 'entries' | 'formula' | 'input';
  /** `id` de lo que la forma, en entries. */
  ids: string[];
  /** Casillas de las que sale, en formula. */
  of: string[];
  confirmed: boolean;
}

/** Junta casillas. Nombrar una que no existe es un error de programación, no un cero. */
export class SheetBuilder {
  private readonly map = new Map<string, SheetBox>();

  entry(box: string, amountMinor: Minor, id?: string): void {
    const current = this.map.get(box) ?? { box, amountMinor: 0, from: 'entries' as const, ids: [], of: [], confirmed: true };
    current.amountMinor += amountMinor;
    if (id !== undefined && !current.ids.includes(id)) current.ids.push(id);
    this.map.set(box, current);
  }
  input(box: string, amountMinor: Minor): void {
    this.map.set(box, { box, amountMinor, from: 'input', ids: [], of: [], confirmed: true });
  }
  formula(box: string, amountMinor: Minor, of: string[], confirmed = true): Minor {
    this.map.set(box, { box, amountMinor, from: 'formula', ids: [], of, confirmed: confirmed && of.every((b) => this.map.get(b)?.confirmed !== false) });
    return amountMinor;
  }
  get(box: string): Minor {
    const found = this.map.get(box);
    if (found === undefined) throw new RangeError(`casilla sin calcular: ${box}`);
    return found.amountMinor;
  }
  sum(box: string, of: string[]): Minor {
    return this.formula(box, of.reduce((total, b) => total + this.get(b), 0), of);
  }
  /** En el orden en que se calcularon. */
  boxes(): SheetBox[] {
    return [...this.map.values()];
  }
}

/** Números seguidos: range(2, 4, 'A') → ['A2', 'A3', 'A4']. */
export const range = (from: number, to: number, prefix = ''): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
