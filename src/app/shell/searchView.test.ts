import { describe, expect, it } from 'vitest';
import type { Found, FoundGroup, FoundHit, FoundKind } from '../data/search';
import type { AppHit, PaletteItem } from './palette';
import { entriesOf, startOf, viewOf } from './searchView';

const icon = (() => null) as unknown as PaletteItem['icon'];
const hit = (kind: FoundKind, id: string): FoundHit => ({ kind, id, to: `/${kind}/${id}`, title: id, marks: [], about: null, when: null, amount: null, side: null, txKind: null, accountType: null, contactKind: null, usual: null, estimate: false, field: null, mark: { icon, tint: 1 }, state: 'active' });
const group = (kind: FoundKind, total: number, more: string | null = null): FoundGroup => ({ kind, total, hits: Array.from({ length: Math.min(total, 8) }, (_, i) => hit(kind, `${kind}${i}`)), more });
const found = (extra: Partial<Found> = {}): Found => ({ query: 'x', pieces: [], best: null, groups: [], without: null, capture: null, ...extra });
const item = (id: string, section: PaletteItem['section'] = 'go'): PaletteItem => ({ id, section, label: id, icon, run: { type: 'help' } });
const app = (id: string, extra: Partial<AppHit> = {}): AppHit => ({ item: item(id), marks: [], via: null, named: true, whole: false, ...extra });
const ids = (v: ReturnType<typeof viewOf>) => entriesOf(v.best, v.blocks).map((e) => e.id);

describe('lo que sale al escribir', () => {
  it('con varias clases, tres de cada una y las demás en su lista; el orden es el del núcleo', () => {
    const v = viewOf({ query: 'x', found: found({ groups: [group('transaction', 24, '/movimientos?q=x'), group('invoice', 2)] }), app: [], only: null });
    expect(v.blocks.map((b) => b.entries.length)).toEqual([4, 2]);
    expect(v.blocks[0]!.entries.at(-1)).toEqual({ type: 'more', id: 'more:transaction', kind: 'transaction', total: 24, to: '/movimientos?q=x' });
    expect(v.kinds).toEqual([{ kind: 'transaction', total: 24 }, { kind: 'invoice', total: 2 }]);
    expect(v.total).toBe(26);
  });

  it('una sola clase enseña ocho', () => {
    const v = viewOf({ query: 'x', found: found({ groups: [group('transaction', 24, '/m')] }), app: [], only: null });
    expect(v.blocks[0]!.entries).toHaveLength(9);
  });

  it('quedarse con una clase enseña todo lo que llegó; «ver todos» solo si hay lista a la que ir', () => {
    expect(ids(viewOf({ query: 'x', found: found({ groups: [group('invoice', 12)] }), app: [app('Facturas')], only: 'invoice' }))).toHaveLength(8);
    expect(ids(viewOf({ query: 'x', found: found({ groups: [group('transaction', 90, '/m')] }), app: [], only: 'transaction' })).at(-1)).toBe('more:transaction');
  });

  it('quien se llama así va primero, y la app detrás del libro salvo que se llame igual', () => {
    const v = viewOf({ query: 'x', found: found({ best: hit('contact', 'juana'), groups: [group('transaction', 1)] }), app: [app('Juana', { whole: true }), app('otra')], only: null });
    expect(ids(v)).toEqual(['contact:juana', 'Juana', 'transaction:transaction0', 'otra']);
  });

  it('de la app salen pocas detrás del libro y más si no hay otra cosa', () => {
    const many = Array.from({ length: 12 }, (_, i) => app(`a${i}`));
    expect(viewOf({ query: 'x', found: found({ groups: [group('debt', 1)] }), app: many, only: null }).blocks.at(-1)!.entries).toHaveLength(4);
    expect(viewOf({ query: 'x', found: found(), app: many, only: null }).blocks.at(-1)!.entries).toHaveLength(8);
  });

  it('un espacio no es una pantalla: va en su grupo, delante de lo de la app', () => {
    const church = app('ws:1', { item: item('ws:1', 'workspaces') });
    const v = viewOf({ query: 'x', found: found({ groups: [group('debt', 1)] }), app: [app('Respaldo'), church], only: null });
    expect(v.blocks.map((b) => [b.title, b.entries.map((e) => e.id)])).toEqual([[{ kind: 'debt', total: 1 }, ['debt:debt0']], ['spaces', ['ws:1']], ['app', ['Respaldo']]]);
    expect(v.total).toBe(3);
    expect(viewOf({ query: 'x', found: undefined, app: [church], only: null })).toMatchObject({ nothing: false, total: 1 });
  });

  it('solo se enseñan como fichas los montos y las fechas: las palabras ya están en el campo', () => {
    const piece = (type: 'word' | 'amount' | 'date') => ({ raw: type, type, label: type, without: '' });
    expect(viewOf({ query: 'x', found: found({ groups: [group('debt', 1)], pieces: [piece('word'), piece('date'), piece('amount')] }), app: [], only: null }).pieces.map((p) => p.type)).toEqual(['date', 'amount']);
  });

  it('sin nada, lo mismo sin el trozo que sobra y anotarlo, y se dice que no hay nada', () => {
    const dropped = { raw: 'enero', type: 'date' as const, label: 'enero 2026', without: 'luz' };
    const v = viewOf({ query: 'x', found: found({ without: { dropped, query: 'luz', total: 9 }, capture: { text: 'luz 500', to: '/nuevo' } }), app: [], only: null });
    expect(ids(v)).toEqual(['without', 'capture']);
    expect(v.blocks).toHaveLength(1);
    expect(v.nothing).toBe(true);
    expect(v.total).toBe(0);
  });

  it('lo plegado no se pide aparte: una transferencia sola es una fila y se cuenta una', () => {
    const one: FoundGroup = { kind: 'transaction', total: 2, folded: 1, hits: [hit('transaction', 't')], more: '/m' };
    const v = viewOf({ query: 'x', found: found({ groups: [one] }), app: [], only: null });
    expect([ids(v), v.total]).toEqual([['transaction:t'], 1]);
  });

  it('de una clase con más de las que llegan se sigue diciendo cuántas hay', () => {
    expect(viewOf({ query: 'x', found: found({ groups: [group('contact', 60)] }), app: [], only: 'contact' }).kinds).toEqual([{ kind: 'contact', total: 60 }]);
  });

  it('las clases se ofrecen solo si algo se queda sin enseñar', () => {
    const kinds = (...groups: ReturnType<typeof group>[]) => viewOf({ query: 'x', found: found({ groups }), app: [], only: null }).kinds.map((k) => k.kind);
    expect(kinds(group('contact', 1), group('debt', 1))).toEqual([]);
    expect(kinds(group('contact', 1), group('debt', 6))).toEqual(['contact', 'debt']);
    expect(kinds(group('debt', 20))).toEqual([]);
  });

  it('por una sola que falta no se pide otro toque', () => {
    const v = viewOf({ query: 'x', found: found({ groups: [group('contact', 1), group('debt', 4)] }), app: [], only: null });
    expect(v.blocks[1]!.entries.map((e) => e.type)).toEqual(['hit', 'hit', 'hit', 'hit']);
  });

  it('lo que se puede hacer va delante de la app si en el libro no hay nada, y detrás si lo hay', () => {
    const capture = { text: 'taxi 200', to: '/nuevo' };
    const order = (extra: Partial<Found>) => viewOf({ query: 'x', found: found({ capture, ...extra }), app: [app('Respaldo')], only: null }).blocks.map((b) => b.id);
    expect(order({})).toEqual(['next', 'app']);
    expect(order({ groups: [group('debt', 1)] })).toEqual(['debt', 'app', 'next']);
  });

  it('sin libro (fuera de un espacio, o no se pudo leer) sigue lo de la app', () => {
    const v = viewOf({ query: 'x', found: undefined, app: [app('Respaldo')], only: null });
    expect([ids(v), v.nothing]).toEqual([['Respaldo'], false]);
  });
});

describe('sin escribir', () => {
  const items = [item('quick:in', 'actions'), item('go:inicio'), item('ws:1', 'workspaces'), item('app:new-space', 'app')];
  const none = { recent: [], frequent: [] };
  const shape = (blocks: ReturnType<typeof startOf>) => blocks.map((b) => [b.title, b.entries.map((e) => e.id)]);

  it('lo último y lo que más se mueve, sin repetir', () => {
    const start = { recent: [hit('contact', 'a')], frequent: [hit('contact', 'a'), hit('account', 'b')] };
    expect(shape(startOf({ start, items, hasSpace: true, quiet: false }))).toEqual([['recent', ['contact:a']], ['frequent', ['account:b']]]);
  });
  it('mientras llega no se enseña otra cosa; en un libro vacío, anotar', () => {
    expect(startOf({ start: none, items, hasSpace: true, quiet: false })).toEqual([]);
    expect(shape(startOf({ start: none, items, hasSpace: true, quiet: true }))).toEqual([['fresh', ['quick:in']]]);
  });
  it('sin espacio abierto, los espacios y uno nuevo', () => {
    expect(shape(startOf({ start: none, items, hasSpace: false, quiet: true }))).toEqual([['spaces', ['ws:1', 'app:new-space']]]);
  });
});

describe('con una clase elegida', () => {
  it('sin nada de esa clase, la clase sigue a la vista y se ofrece buscar en todo', () => {
    const v = viewOf({ query: 'carmen', found: found(), app: [app('Carmen')], only: 'transaction' });
    expect(v).toMatchObject({ nothing: true, only: 'transaction', kinds: [{ kind: 'transaction', total: 0 }] });
    expect(v.blocks.flatMap((b) => b.entries.map((e) => e.type))).toEqual(['everywhere']);
    // Con todo, o sin libro que leer, no hay nada que quitar.
    expect(viewOf({ query: 'carmen', found: found(), app: [], only: null }).blocks).toEqual([]);
    expect(viewOf({ query: 'carmen', found: undefined, app: [], only: 'transaction' }).blocks).toEqual([]);
  });
});
