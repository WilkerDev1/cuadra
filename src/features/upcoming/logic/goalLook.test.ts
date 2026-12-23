import { describe, expect, it } from 'vitest';
import { GOAL_STARTS, goalKind, goalTint, startsLeft } from './goalLook';

describe('de qué es un apartado', () => {
  it('sale del nombre, con o sin tildes y con más palabras', () => {
    expect(['Emergencias', 'Viaje a Samaná con toda la familia', 'ÚTILES ESCOLARES', 'Inicial de la casa', 'Jeepeta', 'Boda de Ana', 'Universidad', 'Dentista'].map(goalKind)).toEqual(['emergency', 'trip', 'school', 'home', 'car', 'wedding', 'study', 'health']);
  });
  it('una palabra dentro de otra no cuenta: «Casamiento» no es una casa', () => {
    expect(goalKind('Casamiento')).toBe('wedding');
    expect(goalKind('Fondo de Pedro')).toBeNull();
  });
  it('lleva el color que se guardó; si no, el de su propósito; si no, siempre el mismo para el mismo nombre', () => {
    expect(goalTint({ name: 'Viaje', color: 'tint-6' })).toBe(6);
    expect(goalTint({ name: 'Viaje', color: null })).toBe(3);
    expect(goalTint({ name: 'Fondo de Pedro', color: null })).toBe(goalTint({ name: 'fondo de pedro', color: null }));
  });
  it('se propone lo que aún no hay', () => {
    expect(startsLeft(['Viaje a Samaná', 'Emergencias'], 3)).toEqual(['christmas', 'home', 'car']);
    expect(startsLeft([], 99)).toEqual(GOAL_STARTS);
  });
});
