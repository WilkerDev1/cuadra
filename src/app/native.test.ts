import { describe, expect, it } from 'vitest';
import { backAction, sharedTextRoute } from './native';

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

it('el texto compartido viaja codificado en la ruta', () => {
  expect(sharedTextRoute('luz & agua, 50%')).toBe('#/compartir?text=luz+%26+agua%2C+50%25');
});
