import { afterEach, describe, expect, it } from 'vitest';
import { clearSharedText, deliverSharedText, peekSharedText, receiveSharedText } from './sharedText';

function fakeWindow(href: string, broken = false) {
  const data = new Map<string, string>();
  const fail = () => {
    throw new Error('sin almacenamiento');
  };
  const win = {
    location: { href },
    history: { replaceState: (_: unknown, __: string, url: string) => void (win.location.href = url) },
    sessionStorage: broken
      ? { getItem: fail, setItem: fail, removeItem: fail }
      : { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) },
  };
  return { win: win as unknown as Window, data, href: () => win.location.href };
}

afterEach(() => clearSharedText(fakeWindow('https://x.test/').win));

describe('texto compartido', () => {
  it('sale de la dirección y espera', () => {
    const f = fakeWindow('https://x.test/app/?texto=pagu%C3%A9+300%0Aluz&titulo=Nota');
    receiveSharedText(f.win);
    expect(f.href()).toBe('https://x.test/app/#/compartir');
    expect(peekSharedText(f.win)).toBe('pagué 300\nluz');
    clearSharedText(f.win);
    expect(peekSharedText(f.win)).toBeNull();
    expect(f.data.size).toBe(0);
  });
  it('sin texto usa el título; sin nada, solo limpia', () => {
    const a = fakeWindow('https://x.test/?titulo=luz+300&texto=');
    receiveSharedText(a.win);
    expect(peekSharedText(a.win)).toBe('luz 300');
    clearSharedText(a.win);
    const b = fakeWindow('https://x.test/?titulo=&texto=+&otro=1');
    receiveSharedText(b.win);
    expect(b.href()).toBe('https://x.test/?otro=1');
    expect(peekSharedText(b.win)).toBeNull();
  });
  it('una dirección normal no se toca', () => {
    const f = fakeWindow('https://x.test/#/e/1?texto=no');
    receiveSharedText(f.win);
    expect(f.href()).toBe('https://x.test/#/e/1?texto=no');
  });
  it('sin sessionStorage queda en memoria; con ella sobrevive a una recarga', () => {
    const f = fakeWindow('https://x.test/?texto=luz', true);
    receiveSharedText(f.win);
    expect(peekSharedText(f.win)).toBe('luz');
    clearSharedText(f.win);
    const g = fakeWindow('https://x.test/#/compartir');
    g.data.set('cuadra.shared', 'agua 200');
    expect(peekSharedText(g.win)).toBe('agua 200');
  });
  it('la app de Android lo entrega sin pasar por la dirección', () => {
    const f = fakeWindow('https://x.test/');
    deliverSharedText('   ', f.win);
    expect(f.win.location.hash).toBeUndefined();
    deliverSharedText(' luz & agua, 50% ', f.win);
    expect(peekSharedText(f.win)).toBe('luz & agua, 50%');
    expect(f.data.get('cuadra.shared')).toBe('luz & agua, 50%');
    expect(f.win.location.hash).toBe('/compartir');
  });
});
