import { describe, expect, it } from 'vitest';
import { resolveListKey, type ListKeyContext, type ListKeyInput } from './listKeys';

const press = (key: string, over: Partial<ListKeyInput> = {}): ListKeyInput => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, typing: false, modalOpen: false, ...over });
const ctx = (over: Partial<ListKeyContext> = {}): ListKeyContext => ({ marks: true, edits: true, actions: new Set(['c', 'a']), accepts: false, arrows: false, aimed: true, singleKey: true, ...over });

describe('teclas de una lista', () => {
  it('J y K mueven, también al mantenerlas; con Mayús extienden lo marcado', () => {
    expect(resolveListKey(press('j'), ctx())).toEqual({ type: 'move', by: 1, extend: false });
    expect(resolveListKey(press('k', { repeat: true }), ctx())).toEqual({ type: 'move', by: -1, extend: false });
    expect(resolveListKey(press('J', { shiftKey: true }), ctx())).toEqual({ type: 'move', by: 1, extend: true });
    expect(resolveListKey(press('J', { shiftKey: true }), ctx({ marks: false }))).toEqual({ type: 'move', by: 1, extend: false });
  });
  it('marcar, marcar todo, editar y actuar', () => {
    expect(resolveListKey(press('x'), ctx())).toEqual({ type: 'mark' });
    expect(resolveListKey(press('a', { ctrlKey: true }), ctx())).toEqual({ type: 'markAll' });
    expect(resolveListKey(press('a', { metaKey: true }), ctx({ singleKey: false }))).toEqual({ type: 'markAll' });
    expect(resolveListKey(press('F2'), ctx({ singleKey: false }))).toEqual({ type: 'edit' });
    expect(resolveListKey(press('c'), ctx())).toEqual({ type: 'act', key: 'c' });
    expect(resolveListKey(press('q'), ctx())).toBeNull();
    expect(resolveListKey(press('q'), ctx({ actions: new Set(['q']) }))).toEqual({ type: 'act', key: 'q' });
  });
  it('sin fila ni nada marcado, las letras quedan para el marco', () => {
    for (const key of ['x', 'c', 'a', 'F2']) expect(resolveListKey(press(key), ctx({ aimed: false }))).toBeNull();
    expect(resolveListKey(press('p'), ctx())).toBeNull();
  });
  it('escribiendo, con un diálogo o con los atajos apagados no hace nada', () => {
    expect(resolveListKey(press('j', { typing: true }), ctx())).toBeNull();
    expect(resolveListKey(press('a', { ctrlKey: true, typing: true }), ctx())).toBeNull();
    expect(resolveListKey(press('j', { modalOpen: true }), ctx())).toBeNull();
    expect(resolveListKey(press('j'), ctx({ singleKey: false }))).toBeNull();
    expect(resolveListKey(press('c', { ctrlKey: true }), ctx())).toBeNull();
    expect(resolveListKey(press('a', { repeat: true }), ctx())).toBeNull();
  });
  it('donde Enter acepta, las flechas recorren; en las demás listas mueven la página', () => {
    expect(resolveListKey(press('ArrowDown'), ctx())).toBeNull();
    expect(resolveListKey(press('ArrowDown', { repeat: true }), ctx({ arrows: true }))).toEqual({ type: 'move', by: 1, extend: false });
    expect(resolveListKey(press('ArrowUp'), ctx({ arrows: true, singleKey: false }))).toEqual({ type: 'move', by: -1, extend: false });
    expect(resolveListKey(press('ArrowDown', { typing: true }), ctx({ arrows: true }))).toBeNull();
    expect(resolveListKey(press('ArrowDown', { shiftKey: true }), ctx({ arrows: true }))).toBeNull();
  });
  it('X marca donde se marca y, donde no, es de la fila; Z deshace sin fila', () => {
    const own = ctx({ marks: false, actions: new Set(['x', 'z', 'e']) });
    expect(resolveListKey(press('x'), own)).toEqual({ type: 'act', key: 'x' });
    expect(resolveListKey(press('e'), own)).toEqual({ type: 'act', key: 'e' });
    expect(resolveListKey(press('x'), { ...own, aimed: false })).toBeNull();
    expect(resolveListKey(press('z'), { ...own, aimed: false })).toEqual({ type: 'act', key: 'z' });
    expect(resolveListKey(press('z'), ctx())).toBeNull();
  });
});
