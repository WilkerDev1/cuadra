import { describe, expect, it } from 'vitest';
import { matchScore, rank, type Matchable } from './match';

const THINGS: Matchable[] = [
  { label: 'Tema', words: 'modo oscuro, modo claro, noche' },
  { label: 'Modo compacto', words: 'densidad' },
  { label: 'Facturas', words: 'facturar, cotización, cobrar' },
  { label: 'Bloquear sola', words: 'inactividad, minutos' },
  { label: 'Seguridad', words: 'huella, clave, pin' },
];
const found = (query: string) => rank(THINGS, query, (x) => x).map((x) => x.label);

describe('encontrar como lo diría la gente', () => {
  it('sin tildes ni mayúsculas, por el nombre o por otras palabras', () => {
    expect(found('COTIZACION')).toEqual(['Facturas']);
    expect(found('huella')).toEqual(['Seguridad']);
    expect(found('fact')).toEqual(['Facturas']);
  });

  it('el verbo de quien viene a ajustar no estorba', () => {
    expect(found('quitar facturas')).toEqual(['Facturas']);
    expect(found('quiero quitar las facturas')).toEqual(['Facturas']);
    expect(found('cómo bloqueo')).toEqual(['Bloquear sola']);
  });

  it('lo dicho tal cual va delante de lo que solo comparte una palabra', () => {
    expect(found('modo oscuro')).toEqual(['Tema']);
    expect(found('modo')[0]).toBe('Modo compacto');
  });

  it('perdona una letra, y no más', () => {
    expect(found('seguridda')).toEqual([]);
    expect(found('segurida')).toEqual(['Seguridad']);
    expect(found('segurydad')).toEqual(['Seguridad']);
  });

  it('todo lo que dice algo tiene que aparecer', () => {
    expect(found('facturas huella')).toEqual([]);
    expect(found('xyz')).toEqual([]);
  });

  it('un verbo solo también es una búsqueda, y sin nada escrito está todo', () => {
    expect(matchScore({ label: 'Editar vista' }, 'editar')).toBeGreaterThan(0);
    expect(matchScore({ label: 'Tema' }, 'editar')).toBe(0);
    expect(found('')).toHaveLength(THINGS.length);
  });
});
