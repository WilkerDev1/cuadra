import { describe, expect, it } from 'vitest';
import { matchReason, matchScore, rank, type Matchable } from './match';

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

describe('por qué coincide', () => {
  const why = (label: string, query: string, words?: string) => {
    const { marks, via, named } = matchReason({ label, words }, query);
    return { said: marks.map(([a, b]) => label.slice(a, b)), via, named };
  };

  it('señala en el nombre lo escrito, con sus tildes', () => {
    expect(why('Categorías y campos', 'categoria')).toEqual({ said: ['Categoría'], via: null, named: true });
    expect(why('Modo compacto', 'comp mod')).toEqual({ said: ['Mod', 'comp'], via: null, named: true });
  });

  it('lo que solo se parece se señala entero', () => {
    expect(why('Bloquear sola', 'bloqueo')).toEqual({ said: ['Bloquear'], via: null, named: true });
    expect(why('Seguridad', 'segurydad')).toEqual({ said: ['Seguridad'], via: null, named: true });
  });

  it('si el nombre no lo dice, dice por qué otra palabra', () => {
    expect(why('Seguridad', 'huella', 'clave, huella o cara')).toEqual({ said: [], via: 'huella o cara', named: false });
    expect(why('Respaldo', 'respaldo perder', 'perder el teléfono, copia')).toEqual({ said: ['Respaldo'], via: 'perder el teléfono', named: false });
  });

  it('ni el relleno ni el verbo de quien ajusta cuentan', () => {
    expect(why('Facturas', 'quiero quitar las facturas')).toEqual({ said: ['Facturas'], via: null, named: true });
  });

  it('trozos pisados son uno', () => {
    expect(why('Facturas', 'fac factura')).toEqual({ said: ['Factura'], via: null, named: true });
  });
});
