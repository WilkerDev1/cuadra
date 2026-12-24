import { describe, expect, it } from 'vitest';
import { dueWhen, habitsOf, middle, outlookOf, withoutName, type HabitEvent, type OpenCharge } from './people';

const TODAY = '2026-12-23';
const charge = (name: string, amountMinor: number, dueDate: string | null, more: Partial<OpenCharge> = {}): OpenCharge => ({ side: 'owed', contactId: name, debtId: `d-${name}`, name, dueDate, amountMinor, ...more });
const sold = (date: string, amountMinor: number, text = 'Venta', more: Partial<HabitEvent> = {}): HabitEvent => ({ date, way: 'in', what: 'trade', money: true, amountMinor, text, ...more });

describe('cuándo y de quién', () => {
  it('hoy todavía no está vencido, y la semana llega hasta el séptimo día', () => {
    expect(['2026-12-22', TODAY, '2026-12-30', '2026-12-31', null].map((d) => dueWhen(d, TODAY))).toEqual(['overdue', 'soon', 'soon', 'later', 'undated']);
  });

  it('junta lo de cada quien por cuándo, lo ordena por fecha y suma el total', () => {
    const o = outlookOf([charge('Ana', 500, '2027-02-01'), charge('Ana', 300, '2026-12-01'), charge('Ana', 200, '2026-12-10'), charge('Luis', 900, '2026-12-28'), charge('Sin nada', 0, '2026-12-01'), charge('Nevera', 7000, null, { side: 'owe', contactId: null })], [], TODAY);
    expect(o.owed.parts.map((p) => [p.name, p.when, p.amountMinor, p.dueDate])).toEqual([['Ana', 'overdue', 500, '2026-12-01'], ['Luis', 'soon', 900, '2026-12-28'], ['Ana', 'later', 500, '2027-02-01']]);
    expect(o.owed.when).toEqual({ overdue: 500, soon: 900, later: 500, quotas: 0, undated: 0 });
    expect(o.owed.totalMinor).toBe(1900);
    expect(o.owe.parts[0]).toMatchObject({ who: 'd-Nevera', contactId: null, installment: null });
  });

  describe('a plazos', () => {
    const quota = (debtId: string, date = '2027-01-15', amountMinor = 450) => ({ debtId, scheduleId: 's', date, amountMinor });
    const shape = (o: ReturnType<typeof outlookOf>) => o.owed.parts.map((p) => [p.name, p.when, p.amountMinor, p.dueDate]);

    it('con varios fijos para la misma deuda, cuenta el que llega antes, vengan como vengan', () => {
      const [soon, later] = [quota('d-Nevera', TODAY, 300), quota('d-Nevera', '2027-01-24', 450)];
      const told = shape(outlookOf([charge('Nevera', 7000, null)], [soon, later], TODAY));
      expect(told).toEqual([['Nevera', 'soon', 300, TODAY], ['Nevera', 'quotas', 6700, null]]);
      expect(shape(outlookOf([charge('Nevera', 7000, null)], [later, soon], TODAY))).toEqual(told);
      // El mismo día, lo de los dos.
      expect(shape(outlookOf([charge('Nevera', 7000, null)], [soon, quota('d-Nevera', TODAY, 200)], TODAY))[0]).toEqual(['Nevera', 'soon', 500, TODAY]);
    });

    it('la próxima cuota va en el tramo de su día y el resto en el suyo: nada con fecha queda sin fecha', () => {
      const o = outlookOf([charge('Nevera', 7000, null)], [quota('d-Nevera')], TODAY);
      expect(shape(o)).toEqual([['Nevera', 'later', 450, '2027-01-15'], ['Nevera', 'quotas', 6550, null]]);
      expect(o.owed.when).toEqual({ overdue: 0, soon: 0, later: 450, quotas: 6550, undated: 0 });
      expect(o.owed.people).toMatchObject([{ name: 'Nevera', totalMinor: 7000 }]);
      expect(o.owed.totalMinor).toBe(7000);
    });

    it('la última cuota, si es menor, es lo que falta', () => {
      expect(shape(outlookOf([charge('Nevera', 300, null)], [quota('d-Nevera', '2026-12-26')], TODAY))).toEqual([['Nevera', 'soon', 300, '2026-12-26']]);
    });

    it('con varios cargos, la cuota sale una vez', () => {
      expect(shape(outlookOf([charge('Nevera', 200, null), charge('Nevera', 1000, null)], [quota('d-Nevera')], TODAY))).toEqual([['Nevera', 'later', 450, '2027-01-15'], ['Nevera', 'quotas', 750, null]]);
    });

    it('una fecha propia manda sobre el plan', () => {
      const o = outlookOf([charge('Ana', 1000, '2026-12-25')], [quota('d-Ana')], TODAY);
      expect(o.owed.parts).toMatchObject([{ when: 'soon', amountMinor: 1000, installment: null }]);
    });

    it('si algo suyo toca antes que la cuota, se dice esa fecha y no la de la cuota', () => {
      const o = outlookOf([charge('Ana', 1000, null), charge('Ana', 50, '2027-01-02', { debtId: 'otra' })], [quota('d-Ana')], TODAY);
      expect(o.owed.parts[0]).toMatchObject({ when: 'later', amountMinor: 500, dueDate: '2027-01-02', installment: null });
    });
  });
});

describe('de quién es', () => {
  it('una vez por quien, y la mayor parte solo si lo es', () => {
    const o = outlookOf([charge('Ana', 500, '2027-02-01'), charge('Ana', 300, '2026-12-01'), charge('Luis', 900, '2026-12-28')], [], TODAY).owed;
    expect(o.people.map((p) => [p.name, p.totalMinor, p.parts.map((x) => x.when)])).toEqual([['Ana', 800, ['overdue', 'later']], ['Luis', 900, ['soon']]]);
    expect(o.people.reduce((n, p) => n + p.totalMinor, 0)).toBe(o.totalMinor);
    expect(o.most?.name).toBe('Luis');
    expect(outlookOf(['A', 'B', 'C', 'D'].map((n) => charge(n, 100, null)), [], TODAY).owed.most).toBeNull();
    expect(outlookOf([], [], TODAY).owe.most).toBeNull();
  });
});

describe('su costumbre', () => {
  const of = (events: HabitEvent[], paid: Parameters<typeof habitsOf>[1] = []) => habitsOf(events, paid, { name: 'Panadería El Trigo', today: TODAY });

  it('sin nada anotado no inventa', () => {
    expect(of([])).toMatchObject({ way: null, rhythm: null, delay: null, usual: [], yearMinor: 0 });
    expect(of([]).months).toHaveLength(12);
    expect(of([]).months.at(-1)).toEqual({ month: '2026-12', amountMinor: 0 });
    expect(of([]).months[0]!.month).toBe('2026-01');
  });

  it('cada cuánto: lo de en medio entre días distintos, y desde cuatro veces', () => {
    const three = ['2026-11-01', '2026-11-16', '2026-12-01'].map((d) => sold(d, 100));
    expect(of(three).rhythm).toBeNull();
    // Dos veces el mismo día son una, y una vez que tardó no cambia la costumbre.
    expect(of([sold('2026-09-01', 100), ...three, sold('2026-12-16', 100), sold('2026-12-16', 50)]).rhythm).toEqual({ way: 'in', everyDays: 15, times: 5, lastDate: '2026-12-16', sinceDays: 7, late: false });
  });

  it('tarda más de lo suyo: el doble', () => {
    const paid = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22'].map((d) => sold(d, 100));
    expect(of(paid).rhythm).toMatchObject({ everyDays: 7, late: true, sinceDays: 62 });
  });

  it('un préstamo no es un pago, y lo fiado cuenta como compra una sola vez', () => {
    const h = of([
      ...['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'].map((d) => sold(d, 5000, 'Préstamo', { way: 'out', what: 'loan' })),
      sold('2026-12-02', 800, 'Arroz', { money: false }), // fiado
      sold('2026-12-10', 800, '', { what: 'settle' }), // y pagado
    ]);
    expect(h).toMatchObject({ way: 'in', rhythm: null, yearMinor: 800 });
  });

  it('lo de siempre, sin su nombre detrás, como se escribió la última vez y con un monto que de verdad hubo', () => {
    const h = of([
      sold('2026-10-01', 100, 'compra de pan — Panadería El Trigo', { way: 'out' }), sold('2026-11-01', 900, 'Compra de pan — Panadería El Trigo', { way: 'out' }),
      sold('2026-12-01', 120, 'Compra de pan — Panadería El Trigo', { way: 'out' }), sold('2026-12-02', 5, 'Una vez', { way: 'out' }),
    ]);
    expect(h).toMatchObject({ way: 'out', usual: [{ text: 'Compra de pan', times: 3, typicalMinor: 120 }] });
  });

  it('el año es el de hoy, y los meses, los doce últimos: lo de mañana no ha pasado', () => {
    const h = of([sold('2025-12-31', 1), sold('2026-01-01', 10), sold('2026-12-23', 100), sold('2026-12-24', 1000)]);
    expect(h.yearMinor).toBe(110);
    expect(h.months.map((m) => m.amountMinor)).toEqual([10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100]);
  });

  it('con cuánta diferencia paga lo que tiene fecha, desde dos veces', () => {
    const paid = (dueDate: string, paidDate: string) => ({ side: 'owed' as const, dueDate, paidDate });
    expect(of([], [paid('2026-10-01', '2026-10-11')]).delay).toBeNull();
    expect(of([], [paid('2026-10-01', '2026-10-11'), paid('2026-11-01', '2026-11-13'), paid('2026-12-01', '2026-11-30')]).delay).toEqual({ way: 'in', days: 10, times: 3 });
  });

  it('piezas: lo de en medio y el nombre que sobra', () => {
    expect([middle([]), middle([4, 1]), middle([9, 1, 5])]).toEqual([0, 1, 5]);
    expect(withoutName('Compra — Almacenes del Norte', 'Almacenes del Norte, SRL')).toBe('Compra');
    expect([withoutName('Pago a Panadería El Trigo', 'Panaderia El Trigo'), withoutName('Pan de agua', 'Panadería El Trigo')]).toEqual(['Pago', 'Pan de agua']);
  });
});
