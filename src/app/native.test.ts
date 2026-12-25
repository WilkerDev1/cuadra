import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { backAction } from './native';
import { THEME_COLOR } from './state/theme';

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

it('el fondo de arranque de Android es el del tema, para que no haya un destello al abrir', () => {
  const colors = { light: 'values', dark: 'values-night' } as const;
  for (const theme of ['light', 'dark'] as const) {
    const xml = readFileSync(`src-tauri/gen/android/app/src/main/res/${colors[theme]}/colors.xml`, 'utf8');
    expect(/name="fondo">(#\w+)</.exec(xml)?.[1]?.toLowerCase()).toBe(THEME_COLOR[theme]);
  }
});
