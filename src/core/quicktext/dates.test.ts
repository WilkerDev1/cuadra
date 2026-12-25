// Fechas en texto: hoy es martes 22 de diciembre de 2026.
import { describe, expect, it } from 'vitest';
import { one } from './quicktext.fixture';

describe('fechas', () => {
  it.each([
    ['luz 500 hoy', '2026-12-22'],
    ['ayer luz 500', '2026-12-21'],
    ['luz 500 antier', '2026-12-20'],
    ['luz 500 anteayer', '2026-12-20'],
    ['luz 500 antes de ayer', '2026-12-20'],
    ['anoche cena 500', '2026-12-21'],
    ['el lunes luz 500', '2026-12-21'],
    ['luz 500 el viernes', '2026-12-18'],
    ['luz 500 el miércoles pasado', '2026-12-16'],
    ['luz 500 el próximo viernes', '2026-12-25'],
    ['luz 500 el viernes que viene', '2026-12-25'],
    ['luz 500 el 15', '2026-12-15'],
    ['luz 500 el día 30', '2026-11-30'],
    ['luz 500 el 31', '2026-10-31'],
    ['luz 500 lunes 21', '2026-12-21'],
    ['luz 500 15/11', '2026-11-15'],
    ['luz 500 15/11/2026', '2026-11-15'],
    ['luz 500 15/11/26', '2026-11-15'],
    ['luz 500 15-11-2026', '2026-11-15'],
    ['luz 500 15.11.2026', '2026-11-15'],
    ['luz 500 2026-11-15', '2026-11-15'],
    ['luz 500 11/25/2026', '2026-11-25'],
    ['luz 500 3 de noviembre', '2026-11-03'],
    ['luz 500 3 nov', '2026-11-03'],
    ['luz 500 primero de noviembre', '2026-11-01'],
    ['luz 500 1ro de noviembre', '2026-11-01'],
    ['luz 500 3 de noviembre de 2025', '2025-11-03'],
    ['luz 500 3 de marzo del 2026', '2026-03-03'],
    ['luz 500 hace 3 días', '2026-12-19'],
    ['luz 500 hace una semana', '2026-12-15'],
    ['luz 500 hace dos meses', '2026-10-22'],
    ['luz 500 3 días atrás', '2026-12-19'],
    ['luz 500 28/12', '2026-12-28'],
    ['luz 500 15/05', '2026-05-15'],
    ['luz 500 mañana', '2026-12-23'],
    ['ayer, lunes 21, luz 500', '2026-12-21'],
  ])('%s → %s', (text, date) => {
    const d = one(text);
    expect(d.date?.value).toBe(date);
    expect(d.amountMinor?.value).toBe(50_000);
  });

  it.each([
    ['31 de febrero no existe', 'luz 500 31/02/2026'],
    ['ventas de la mañana', 'ventas de la mañana 500'],
    ['los lunes', 'clase de los lunes 500'],
    ['Santo Domingo', 'pasaje a Santo Domingo 500'],
    ['un apellido', 'pagué a Domingo Pérez 500'],
    ['un vencimiento', 'luz 500 vence el 30/12'],
    ['fecha de nacimiento', 'acta 500 12/05/1984'],
    ['fracción', '1/2 libra de queso 500'],
    ['un periodo', 'luz del 15/10 al 15/11 500'],
    ['nada', 'luz 500'],
  ])('sin fecha: %s', (_, text) => expect(one(text).date).toBeNull());

  it('dice cuándo no está seguro', () => {
    expect(one('luz 500 el martes').date).toMatchObject({ value: '2026-12-15', confidence: 'low' });
    expect(one('luz 500 28/12').date?.confidence).toBe('low');
    expect(one('luz del 15/10 al 15/11 500').doubts).toContain('several_dates');
    expect(one('luz 500 ayer').date?.confidence).toBe('high');
  });
});
