import { expect, it } from 'vitest';
import { personInitials } from './personInitials';

it('dos iniciales como mucho, saltando lo que no nombra', () => {
  expect(['Doña Carmen', 'Distribuidora del Norte', 'La Esquina', 'ferretería', 'Óscar de la Cruz Peña', '3M Dominicana', '«El Primo»', 'De la', '  ', '—'].map(personInitials)).toEqual(['DC', 'DN', 'E', 'F', 'ÓC', '3D', 'EP', 'DL', '?', '?']);
});
