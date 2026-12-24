import { expect, it } from 'vitest';
import { businessProfile, personalProfile, PLAN_MODULES, planFromProfile, type Profile } from '../../core/profile';
import { matchingPreset, MODULES, PRESETS, presetChanges } from './modules';

it('el perfil del principio pone módulos del registro, y los conoce todos', () => {
  expect(PLAN_MODULES).toEqual(MODULES.map((m) => m.id));
});

it('cada perfil de partida pone lo mismo que las preguntas del principio con esas respuestas', () => {
  const same: [string, Profile][] = [
    ['mine', personalProfile()],
    ['solo', businessProfile({ helpers: false, does: ['invoices'] })],
    ['team', businessProfile({ helpers: true, does: ['invoices', 'tax_id'] })],
    ['client', { v: 1, use: 'client' }],
  ];
  for (const [id, profile] of same) expect(PRESETS.find((p) => p.id === id)?.modules, id).toEqual(planFromProfile(profile).modules);
  expect(PRESETS.find((p) => p.id === 'all')?.modules).toEqual(MODULES.map((m) => m.id));
});

it('lo puesto tiene nombre solo si es justo lo de un perfil, contando lo que esta versión ofrece', () => {
  const all = MODULES.map((m) => m.id);
  expect(matchingPreset(['invoices'], all)).toBe('solo');
  expect(matchingPreset(['invoices', 'san'], all)).toBeNull();
  expect(matchingPreset(['invoices', 'san'], ['invoices', 'taxes'])).toBe('solo');
});

it('aplicar un perfil dice qué se enciende y qué se apaga, y solo eso', () => {
  const all = MODULES.map((m) => m.id);
  expect(presetChanges('team', ['invoices', 'budget'], all)).toEqual({ on: ['taxes'], off: ['budget'] });
  expect(presetChanges('solo', ['invoices'], all)).toEqual({ on: [], off: [] });
});
