import { describe, expect, it } from 'vitest';
import { backAction, deliverSharedText } from './native';

describe('botón Atrás de Android', () => {
  const base = { locked: false, dialog: false, popover: false, canGoBack: true };
  it('cierra lo de encima, luego retrocede y sin historial sale', () => {
    expect(backAction({ ...base, dialog: true, popover: true })).toBe('popover');
    expect(backAction({ ...base, dialog: true })).toBe('cancel');
    expect(backAction(base)).toBe('history');
    expect(backAction({ ...base, canGoBack: false })).toBe('exit');
  });
  it('con la app bloqueada sale, sin tocar lo de detrás', () => {
    expect(backAction({ locked: true, dialog: true, popover: true, canGoBack: true })).toBe('exit');
  });
});

it('el texto compartido espera en sessionStorage y no sale en la dirección', () => {
  const store = new Map<string, string>();
  const win = { sessionStorage: { setItem: (k: string, v: string) => store.set(k, v) }, location: { hash: '' } };
  deliverSharedText('luz & agua, 50%', win as unknown as Window);
  expect(store.get('cuadra.shared')).toBe('luz & agua, 50%');
  expect(win.location.hash).toBe('#/compartir');
});
