import { describe, expect, it } from 'vitest';
import { answersAt, currencyFor, freeName, nextOf, NO_ANSWERS, pathOf, stepOf } from './flow';

describe('las preguntas', () => {
  it('cada quien ve las suyas, y nunca más de cuatro pantallas', () => {
    expect(pathOf('personal')).toEqual(['para', 'ingresos', 'gastos']);
    expect(pathOf('business')).toEqual(['para', 'negocio', 'tareas']);
    expect(pathOf('both')).toEqual(['para', 'ingresos', 'gastos', 'ambos']);
    for (const p of ['personal', 'business', 'both', 'accountant', null] as const) expect(pathOf(p).length).toBeLessThanOrEqual(4);
  });
  it('la dirección no lleva a una pregunta que no toca', () => {
    expect(stepOf('gastos', 'personal')).toBe('gastos');
    expect(stepOf('gastos', 'business')).toBe('para');
    expect(stepOf('gastos', null)).toBe('para');
    expect(stepOf('cualquiera', 'personal')).toBe('para');
    expect(stepOf('excel', null)).toBe('excel');
  });
  it('la última no tiene siguiente', () => {
    expect(nextOf('ingresos', 'both')).toBe('gastos');
    expect(nextOf('gastos', 'both')).toBe('ambos');
    expect(nextOf('gastos', 'personal')).toBeNull();
  });
  it('no marcar nada es no haber contestado: no se quita ninguna categoría', () => {
    expect(answersAt('personal', { ...NO_ANSWERS, personal: { income: [], payEvery: null, spending: ['san'] } }).personal).toEqual({ income: null, payEvery: null, spending: ['san'] });
  });
});

describe('lo que no se pregunta', () => {
  it('la moneda sale del idioma del equipo', () => {
    const abroad = 'Europe/London';
    expect(currencyFor(['es-DO', 'en-US'], abroad).code).toBe('DOP');
    expect(currencyFor(['es-MX'], abroad).code).toBe('MXN');
    expect(currencyFor(['es', 'es-ES'], abroad).code).toBe('EUR');
    expect(currencyFor(['es-419'], abroad).code).toBe('DOP');
    expect(currencyFor([], abroad).symbol).toBe('RD$');
  });
  it('en Santo Domingo son pesos aunque el teléfono esté en inglés', () => {
    expect(currencyFor(['es-US', 'en-US'], 'America/Santo_Domingo').code).toBe('DOP');
    expect(currencyFor(['en-US'], 'America/Bogota').code).toBe('COP');
    expect(currencyFor(['en-US'], 'America/New_York').code).toBe('USD');
  });
  it('dos negocios no se llaman igual', () => {
    expect(freeName('Negocio', ['Casa'])).toBe('Negocio');
    expect(freeName('Negocio', ['negocio', 'Negocio 2'])).toBe('Negocio 3');
  });
});
