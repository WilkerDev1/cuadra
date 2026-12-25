// Fechas de los fijos: casos con nombre, propiedades contra un modelo ingenuo (día a día) y cambios de regla.
import { describe, expect, it } from 'vitest';
import {
  dateWithWeekendRule,
  describeRule,
  onceOn,
  invalidRuleField,
  lastDueDate,
  monthlyEquivalent,
  nextOccurrence,
  occurrenceOn,
  occurrencesBetween,
  rebaseRule,
} from './schedule-rule';
import { prng } from './services/ledger.fixture';
import type { IsoDate, ScheduleRule } from './types';

const rule = (r: Partial<ScheduleRule>): ScheduleRule => ({
  freq: 'month', every: 1, days: null, weekend: 'keep', startDate: '2026-01-01', endDate: null, maxTimes: null, ...r,
});
const dues = (r: ScheduleRule, from: IsoDate, to: IsoDate) => occurrencesBetween(r, from, to).map((o) => o.dueDate);
const dates = (r: ScheduleRule, from: IsoDate, to: IsoDate) => occurrencesBetween(r, from, to).map((o) => o.date);

describe('meses', () => {
  it('el 31 (y el 29 y el 30) caen en el último día del mes corto, y vuelven a su día en el siguiente', () => {
    expect(dues(rule({ days: [31], startDate: '2026-01-31' }), '2026-01-01', '2026-06-30')).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30',
    ]);
    expect(dues(rule({ days: [30] }), '2028-02-01', '2028-03-31')).toEqual(['2028-02-29', '2028-03-30']);
    expect(dues(rule({ days: [29] }), '2026-02-01', '2026-03-31')).toEqual(['2026-02-28', '2026-03-29']);
    expect(dues(rule({ days: [29] }), '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
  });

  it('quincena: [15, 31] es el 15 y el último', () => {
    expect(dues(rule({ days: [15, 31] }), '2026-02-01', '2026-04-30')).toEqual([
      '2026-02-15', '2026-02-28', '2026-03-15', '2026-03-31', '2026-04-15', '2026-04-30',
    ]);
    expect(dues(rule({ days: [31, 15, 15] }), '2026-02-01', '2026-02-28')).toEqual(['2026-02-15', '2026-02-28']);
  });

  it('[30, 31] es una sola fecha en los meses de 30 días y en febrero', () => {
    expect(dues(rule({ days: [30, 31] }), '2026-02-01', '2026-05-31')).toEqual([
      '2026-02-28', '2026-03-30', '2026-03-31', '2026-04-30', '2026-05-30', '2026-05-31',
    ]);
  });

  it('cada n meses se cuenta desde el mes de comienzo, aunque su día ya hubiera pasado', () => {
    expect(dues(rule({ every: 3, days: [5], startDate: '2026-01-20' }), '2026-01-01', '2026-12-31')).toEqual(['2026-04-05', '2026-07-05', '2026-10-05']);
  });

  it('sin días manda startDate', () => {
    expect(dues(rule({ startDate: '2026-01-31' }), '2026-02-01', '2026-03-31')).toEqual(['2026-02-28', '2026-03-31']);
  });
});

describe('días, semanas y años', () => {
  it('cada n días, cruzando mes, año y bisiesto', () => {
    expect(dues(rule({ freq: 'day', every: 10, startDate: '2027-12-20' }), '2027-12-01', '2028-01-20')).toEqual(['2027-12-20', '2027-12-30', '2028-01-09', '2028-01-19']);
    expect(dues(rule({ freq: 'day', startDate: '2028-02-28' }), '2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  });

  it('semanas: varios días, cada dos semanas y sin días', () => {
    // 2026-06-03 es miércoles. Lunes y viernes, cada dos semanas desde esa semana.
    const r = rule({ freq: 'week', every: 2, days: [1, 5], startDate: '2026-06-03' });
    expect(dues(r, '2026-06-01', '2026-07-05')).toEqual(['2026-06-05', '2026-06-15', '2026-06-19', '2026-06-29', '2026-07-03']);
    expect(dues(rule({ freq: 'week', startDate: '2026-06-07' }), '2026-06-01', '2026-06-21')).toEqual(['2026-06-07', '2026-06-14', '2026-06-21']);
  });

  it('29 de febrero: el 28 en años normales y el 29 en bisiestos', () => {
    const r = rule({ freq: 'year', startDate: '2024-02-29' });
    expect(dues(r, '2024-01-01', '2028-12-31')).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
    expect(dues(rule({ freq: 'year', every: 2, startDate: '2025-07-04' }), '2025-01-01', '2030-01-01')).toEqual(['2025-07-04', '2027-07-04', '2029-07-04']);
  });
});

describe('fin de semana', () => {
  it('viernes anterior o lunes siguiente; entre semana no se mueve', () => {
    // 2026-08-01 es sábado; 2026-08-02, domingo.
    expect(dateWithWeekendRule('2026-08-01', 'before')).toBe('2026-07-31');
    expect(dateWithWeekendRule('2026-08-02', 'before')).toBe('2026-07-31');
    expect(dateWithWeekendRule('2026-08-01', 'after')).toBe('2026-08-03');
    expect(dateWithWeekendRule('2026-08-02', 'after')).toBe('2026-08-03');
    expect(dateWithWeekendRule('2026-08-02', 'keep')).toBe('2026-08-02');
    expect(dateWithWeekendRule('2026-08-03', 'before')).toBe('2026-08-03');
  });

  it('si el ajuste cambia de mes, la ocurrencia sale en el mes al que se movió y solo ahí', () => {
    const before = rule({ days: [1], weekend: 'before' });
    expect(occurrencesBetween(before, '2026-07-01', '2026-07-31')).toEqual([
      { dueDate: '2026-07-01', date: '2026-07-01' },
      { dueDate: '2026-08-01', date: '2026-07-31' },
    ]);
    expect(occurrencesBetween(before, '2026-08-01', '2026-08-31')).toEqual([]);
    const after = rule({ days: [31], weekend: 'after' });
    expect(occurrencesBetween(after, '2026-05-01', '2026-05-31')).toEqual([]);
    expect(occurrencesBetween(after, '2026-06-01', '2026-06-30')).toEqual([
      { dueDate: '2026-05-31', date: '2026-06-01' },
      { dueDate: '2026-06-30', date: '2026-06-30' },
    ]);
  });

  it('dos fechas de la regla pueden acabar el mismo día: siguen siendo dos', () => {
    expect(occurrencesBetween(rule({ days: [1, 2], weekend: 'after' }), '2026-08-01', '2026-08-31')).toEqual([
      { dueDate: '2026-08-01', date: '2026-08-03' },
      { dueDate: '2026-08-02', date: '2026-08-03' },
    ]);
  });
});

describe('fin de la regla', () => {
  it('maxTimes cuenta desde startDate, no desde la ventana', () => {
    const r = rule({ days: [15, 31], maxTimes: 5 });
    expect(dues(r, '2026-03-01', '2026-12-31')).toEqual(['2026-03-15']);
    expect(lastDueDate(r)).toBe('2026-03-15');
    expect(nextOccurrence(r, '2026-03-16')).toBeNull();
  });

  it('endDate incluye su día; con los dos manda el que llegue antes', () => {
    expect(dues(rule({ days: [10], endDate: '2026-03-10' }), '2026-01-01', '2026-12-31')).toEqual(['2026-01-10', '2026-02-10', '2026-03-10']);
    expect(lastDueDate(rule({ days: [10], endDate: '2026-03-09', maxTimes: 10 }))).toBe('2026-02-10');
    expect(lastDueDate(rule({ days: [10] }))).toBeNull();
  });

  it('occurrenceOn y nextOccurrence', () => {
    const r = rule({ days: [1], weekend: 'after' });
    expect(occurrenceOn(r, '2026-08-01')).toEqual({ dueDate: '2026-08-01', date: '2026-08-03' });
    expect(occurrenceOn(r, '2026-08-03')).toBeNull();
    expect(nextOccurrence(r, '2026-08-02')).toEqual({ dueDate: '2026-08-01', date: '2026-08-03' });
    expect(nextOccurrence(r, '2025-01-01')?.dueDate).toBe('2026-01-01');
  });

  it('termina al final del calendario en vez de dar vueltas', () => {
    expect(dues(rule({ freq: 'day', startDate: '2999-12-30' }), '2999-12-01', '2999-12-31')).toEqual(['2999-12-30', '2999-12-31']);
    expect(nextOccurrence(rule({ freq: 'year', every: 366, startDate: '2900-01-01' }), '2900-01-02')).toBeNull();
    expect(nextOccurrence(rule({ freq: 'week', days: [1], startDate: '2999-12-31' }), '2999-12-31')).toBeNull();
  });
});

describe('validez', () => {
  it('dice qué campo está mal', () => {
    expect(invalidRuleField(rule({ days: [15, 31] }))).toBeNull();
    expect(invalidRuleField(rule({ every: 0 }))).toBe('every');
    expect(invalidRuleField(rule({ every: 1.5 }))).toBe('every');
    expect(invalidRuleField(rule({ days: [] }))).toBe('days');
    expect(invalidRuleField(rule({ days: [32] }))).toBe('days');
    expect(invalidRuleField(rule({ freq: 'week', days: [8] }))).toBe('days');
    expect(invalidRuleField(rule({ freq: 'year', days: [1] }))).toBe('days');
    expect(invalidRuleField(rule({ endDate: '2025-12-31' }))).toBe('endDate');
    expect(invalidRuleField(rule({ maxTimes: 0 }))).toBe('maxTimes');
    expect(invalidRuleField(rule({ maxTimes: 1001 }))).toBe('maxTimes');
    expect(invalidRuleField(rule({ freq: 'hour' as 'day' }))).toBe('freq');
    expect(invalidRuleField(rule({ weekend: 'x' as 'keep' }))).toBe('weekend');
    // «El 20», del 1 al 15: no cae nunca.
    expect(invalidRuleField(rule({ days: [20], endDate: '2026-01-15' }))).toBe('endDate');
  });
});

describe('describeRule', () => {
  it('da datos con los que la interfaz escribe la frase', () => {
    expect(describeRule(rule({ days: [15, 31] }))).toEqual({
      pattern: 'semimonthly', freq: 'month', every: 1, weekdays: [], monthDays: [15], lastDayOfMonth: true, yearly: null, weekend: 'keep', ends: null,
    });
    expect(describeRule(rule({ freq: 'year', startDate: '2026-03-09', maxTimes: 2 }))).toMatchObject({
      pattern: 'yearly', yearly: { month: 3, day: 9 }, ends: { by: 'times', times: 2, lastDate: '2027-03-09' },
    });
    expect(describeRule(rule({ freq: 'week', every: 2, days: [5] }))).toMatchObject({ pattern: 'biweekly', weekdays: [5], monthDays: [] });
    expect(describeRule(rule({ days: [5], every: 3, endDate: '2026-12-31' }))).toMatchObject({ pattern: 'quarterly', ends: { by: 'date', date: '2026-12-31' } });
    expect(describeRule(rule({ freq: 'day', every: 5 })).pattern).toBe('custom');
  });
});

describe('lo de una sola vez', () => {
  it('dice su fecha, y no pesa al mes ni al año', () => {
    const once = rule({ freq: 'day', startDate: '2027-01-09', endDate: '2027-01-09' });
    const first = rule({ days: [5], startDate: '2026-01-10', maxTimes: 1 });
    expect([onceOn(once), onceOn(first), onceOn(rule({ days: [5] })), onceOn(rule({ days: [5], maxTimes: 2 }))]).toEqual(['2027-01-09', '2026-02-05', null, null]);
    expect(monthlyEquivalent(once, 1_000_000)).toBe(0);
    expect(monthlyEquivalent(first, 1_000_000)).toBe(0);
  });

  it('si cae en fin de semana, dice el día en que se registra', () => {
    const on = (weekend: ScheduleRule['weekend']) => rule({ freq: 'day', startDate: '2027-01-09', endDate: '2027-01-09', weekend }); // sábado
    expect([onceOn(on('keep')), onceOn(on('before')), onceOn(on('after'))]).toEqual(['2027-01-09', '2027-01-08', '2027-01-11']);
    expect(onceOn(on('after'))).toBe(nextOccurrence(on('after'), '2027-01-01')?.date);
    // La última de varias, igual: el 10 de enero es domingo.
    expect(describeRule(rule({ days: [10], startDate: '2026-11-10', maxTimes: 3, weekend: 'after' })).ends).toEqual({ by: 'times', times: 3, lastDate: '2027-01-11' });
  });
});

describe('equivalente al mes', () => {
  it('prorratea con enteros y un solo redondeo', () => {
    expect(monthlyEquivalent(rule({ days: [1] }), 1_800_000)).toBe(1_800_000);
    expect(monthlyEquivalent(rule({ days: [15, 31] }), 4_750_000)).toBe(9_500_000);
    expect(monthlyEquivalent(rule({ days: [1], every: 3 }), 100)).toBe(33);
    expect(monthlyEquivalent(rule({ days: [1], every: 6 }), 9)).toBe(2); // 1.5 sube
    expect(monthlyEquivalent(rule({ freq: 'year', startDate: '2026-01-10' }), 1_650_000)).toBe(137_500);
    expect(monthlyEquivalent(rule({ freq: 'week', days: [1] }), 10_000)).toBe(43_452);
    expect(monthlyEquivalent(rule({ freq: 'week', every: 2, days: [1] }), 10_000)).toBe(21_726);
    expect(monthlyEquivalent(rule({ freq: 'day' }), 12)).toBe(365);
    // [30, 31]: 19 fechas en un año normal.
    expect(monthlyEquivalent(rule({ days: [30, 31] }), 1_200)).toBe(1_900);
    expect(monthlyEquivalent(rule({ days: [1] }), Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

// ── Propiedades ──────────────────────────────────────────────────────────────────────

/** Modelo ingenuo: mira cada día del calendario y decide por definición si le toca. No comparte código. */
function naive(r: ScheduleRule, until: IsoDate): Array<{ dueDate: string; date: string }> {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const start = new Date(`${r.startDate}T00:00:00Z`);
  const out: Array<{ dueDate: string; date: string }> = [];
  const mondayOf = (d: Date) => d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000;
  for (let i = 0; ; i += 1) {
    const d = new Date(start.getTime() + i * 86_400_000);
    if (iso(d) > until || (r.endDate !== null && iso(d) > r.endDate) || (r.maxTimes !== null && out.length >= r.maxTimes)) return out;
    const dom = d.getUTCDate();
    const last = new Date(d.getTime() + 86_400_000).getUTCDate() === 1;
    const matches = (day: number) => dom === day || (last && day > dom);
    const months = (d.getUTCFullYear() - start.getUTCFullYear()) * 12 + d.getUTCMonth() - start.getUTCMonth();
    let hit = false;
    if (r.freq === 'day') hit = i % r.every === 0;
    else if (r.freq === 'week') hit = Math.round((mondayOf(d) - mondayOf(start)) / (7 * 86_400_000)) % r.every === 0 && (r.days ?? [start.getUTCDay() || 7]).includes(d.getUTCDay() || 7);
    else if (r.freq === 'month') hit = months % r.every === 0 && (r.days ?? [start.getUTCDate()]).some(matches);
    else hit = months % (12 * r.every) === 0 && matches(start.getUTCDate());
    if (!hit) continue;
    const moved = new Date(d);
    while (r.weekend !== 'keep' && (moved.getUTCDay() === 0 || moved.getUTCDay() === 6)) moved.setUTCDate(moved.getUTCDate() + (r.weekend === 'before' ? -1 : 1));
    out.push({ dueDate: iso(d), date: iso(moved) });
  }
}

describe('propiedades (600 reglas al azar contra el modelo ingenuo)', () => {
  const rnd = prng(20260615);
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const day = (from: string, plus: number) => new Date(Date.parse(`${from}T00:00:00Z`) + plus * 86_400_000).toISOString().slice(0, 10);
  const randomRule = (): ScheduleRule => {
    const freq = (['day', 'week', 'month', 'year'] as const)[int(0, 3)]!;
    const startDate = day('2023-01-01', int(0, 1500));
    const max = freq === 'week' ? 7 : 31;
    return {
      freq,
      every: rnd() < 0.5 ? 1 : int(2, freq === 'day' ? 40 : 5),
      days: freq === 'day' || freq === 'year' || rnd() < 0.2 ? null : Array.from({ length: int(1, 3) }, () => (rnd() < 0.4 ? max - int(0, 2) : int(1, max))),
      weekend: (['keep', 'before', 'after'] as const)[int(0, 2)]!,
      startDate,
      endDate: rnd() < 0.3 ? day(startDate, int(0, 900)) : null,
      maxTimes: rnd() < 0.3 ? int(1, 30) : null,
    };
  };

  it('mismas ocurrencias en cualquier ventana; partir la ventana no pierde ni duplica ninguna', () => {
    for (let i = 0; i < 600; i += 1) {
      const r = randomRule();
      const all = naive(r, '2030-01-10');
      const from = day('2022-12-01', int(0, 2000));
      const to = day(from, int(0, 500));
      const expected = all.filter((o) => o.date >= from && o.date <= to);
      const label = JSON.stringify({ r, from, to });
      expect(occurrencesBetween(r, from, to), label).toEqual(expected);
      const cut = day(from, int(0, 200));
      if (cut < to) expect([...occurrencesBetween(r, from, cut), ...occurrencesBetween(r, day(cut, 1), to)], label).toEqual(expected);
      expect(nextOccurrence(r, from), label).toEqual(all.find((o) => o.date >= from) ?? (r.endDate === null && r.maxTimes === null ? nextOccurrence(r, from) : null));
      expect(all.every((o, k) => k === 0 || o.date >= all[k - 1]!.date), label).toBe(true);
    }
  });

  it('no depende de la zona horaria', () => {
    const previous = process.env['TZ'];
    try {
      const r = rule({ days: [15, 31], weekend: 'after' });
      const seen = ['America/Santo_Domingo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Madrid'].map((tz) => {
        process.env['TZ'] = tz;
        return JSON.stringify(occurrencesBetween(r, '2026-01-01', '2026-12-31'));
      });
      expect(new Set(seen).size).toBe(1);
    } finally {
      if (previous === undefined) delete process.env['TZ'];
      else process.env['TZ'] = previous;
    }
  });
});

describe('cambiar la regla no toca lo resuelto', () => {
  const next = (r: ReturnType<typeof rebaseRule>, from: IsoDate) => {
    const skip = new Set(r.covered);
    return dues(r.rule, r.rule.startDate, '2026-12-31').filter((d) => !skip.has(d) && d >= from).slice(0, 3);
  };
  const paid = (r: ScheduleRule, until: IsoDate) => new Set(dues(r, r.startDate, until));

  it('del día 1 al 5 con junio pagado: sigue el 5 de julio', () => {
    const old = rule({ days: [1] });
    const r = rebaseRule(old, { ...old, days: [5] }, paid(old, '2026-06-01'), '2026-06-10');
    expect(next(r, '2026-01-01')).toEqual(['2026-07-05', '2026-08-05', '2026-09-05']);
  });

  it('del día 5 al 1 con junio pagado: no se salta julio', () => {
    const old = rule({ days: [5] });
    const r = rebaseRule(old, { ...old, days: [1] }, paid(old, '2026-06-05'), '2026-06-10');
    expect(next(r, '2026-01-01')).toEqual(['2026-07-01', '2026-08-01', '2026-09-01']);
  });

  it('junio sin pagar: queda pendiente en su día nuevo', () => {
    const old = rule({ days: [1] });
    const r = rebaseRule(old, { ...old, days: [5] }, paid(old, '2026-05-01'), '2026-06-10');
    expect(next(r, '2026-01-01')).toEqual(['2026-06-05', '2026-07-05', '2026-08-05']);
  });

  it('media quincena pagada: solo cambia la otra media', () => {
    const old = rule({ days: [15, 31] });
    const r = rebaseRule(old, { ...old, days: [10, 25] }, paid(old, '2026-06-15'), '2026-06-16');
    expect(next(r, '2026-01-01')).toEqual(['2026-06-25', '2026-07-10', '2026-07-25']);
  });

  it('cada tres meses conserva sus meses; de trimestral a mensual empieza ya', () => {
    const old = rule({ days: [1], every: 3 });
    const done = paid(old, '2026-04-01');
    expect(next(rebaseRule(old, { ...old, days: [10] }, done, '2026-05-10'), '2026-01-01')).toEqual(['2026-07-10', '2026-10-10']);
    expect(next(rebaseRule(old, { ...old, every: 1 }, done, '2026-05-10'), '2026-01-01')).toEqual(['2026-06-01', '2026-07-01', '2026-08-01']);
  });

  it('de mensual a semanal empieza desde hoy, no desde enero', () => {
    const old = rule({ days: [1] });
    const r = rebaseRule(old, { ...old, freq: 'week', days: [1] }, paid(old, '2026-06-01'), '2026-06-10');
    expect(next(r, '2026-01-01')).toEqual(['2026-06-15', '2026-06-22', '2026-06-29']);
  });

  it('anual: conserva día y mes', () => {
    const old = rule({ freq: 'year', every: 2, startDate: '2022-03-09' });
    const r = rebaseRule(old, { ...old, every: 1 }, new Set(['2022-03-09', '2024-03-09', '2026-03-09']), '2026-06-10');
    expect(r.rule.startDate).toBe('2027-03-09');
  });

  it('número de veces: descuenta las usadas', () => {
    const old = rule({ days: [1], maxTimes: 12 });
    const r = rebaseRule(old, { ...old, days: [5] }, paid(old, '2026-06-01'), '2026-06-10');
    expect(r.rule).toMatchObject({ startDate: '2026-07-05', maxTimes: 6 });
    expect(lastDueDate(r.rule)).toBe('2026-12-05');
  });

  it('julio pagado por adelantado con junio pendiente: julio no reaparece', () => {
    const old = rule({ days: [1] });
    const done = paid(old, '2026-05-01').add('2026-07-01');
    const r = rebaseRule(old, { ...old, days: [5] }, done, '2026-06-10');
    expect(r.covered).toEqual(['2026-07-05']);
    expect(next(r, '2026-01-01')).toEqual(['2026-06-05', '2026-08-05', '2026-09-05']);
  });

  it('sin nada resuelto, con otro startDate o sin cambiar los días, la regla queda como se pidió', () => {
    const old = rule({ days: [1] });
    expect(rebaseRule(old, { ...old, days: [5] }, new Set(), '2026-06-10').rule.startDate).toBe('2026-01-01');
    const moved = { ...old, days: [5], startDate: '2026-03-01' };
    expect(rebaseRule(old, moved, new Set(['2026-01-01']), '2026-06-10').rule).toEqual(moved);
    const weekend = { ...old, weekend: 'after' as const, endDate: '2026-12-31' };
    expect(rebaseRule(old, weekend, new Set(['2026-01-01']), '2026-06-10').rule).toEqual(weekend);
  });
});

it('dates: la fecha de registro es la de la regla si no hay ajuste', () => {
  expect(dates(rule({ days: [7] }), '2026-06-01', '2026-06-30')).toEqual(['2026-06-07']);
});
