import { expect, it } from 'vitest';
import { PLAN_MODULES } from '../../core/profile';
import { MODULES } from './modules';

it('el perfil del principio pone módulos del registro, y los conoce todos', () => {
  expect(PLAN_MODULES).toEqual(MODULES.map((m) => m.id));
});
