// El perfil: lo que se contestó al empezar y lo que eso pone y quita. Tabla de casos sobre las plantillas reales.
import { describe, expect, it } from 'vitest';
import { BUNDLED_TEMPLATES } from '../templates';
import type { TemplateFile } from '../templates/schema';
import {
  businessProfile,
  PLAN_MODULES,
  parseProfile,
  personalProfile,
  planFromProfile,
  profileChange,
  profilesOf,
  templateForPlan,
  type Profile,
  type SpacePlan,
} from './profile';
import { validateTemplate } from './services/templates';

const template = (id: string): TemplateFile => BUNDLED_TEMPLATES.find((t) => t.id === id)!;
const labels = (plan: SpacePlan): string[] => templateForPlan(template(plan.templateId), plan).fields.find((f) => f.role === 'category')!.options!.map((o) => o.label);

describe('qué se pone según lo contestado', () => {
  const cases: Array<[string, Profile, Partial<SpacePlan>, Array<SpacePlan['fixed'][number]['key']>?]> = [
    ['mi dinero, sin contestar nada más', personalProfile(), {
      templateId: 'personal', modules: ['budget', 'goals', 'subscriptions', 'small_spend'], fourth: 'analysis', period: 'month',
      accounts: ['efectivo', 'cuenta'], without: [], setup: [],
    }, []],
    ['sueldo cada quincena', personalProfile({ income: ['salary'], payEvery: 'half_month' }), { period: 'half_month' }, ['salary']],
    ['sueldo cada semana: el período es la semana', personalProfile({ income: ['salary'], payEvery: 'week' }), { period: 'week' }, ['salary']],
    ['la cadencia sin sueldo no cuenta', personalProfile({ income: ['tips'], payEvery: 'week' }), { period: 'month' }, []],
    ['san marcado', personalProfile({ spending: ['san'] }), { modules: ['budget', 'goals', 'subscriptions', 'small_spend', 'san'], setup: ['san'] }],
    ['deudas o tarjeta: nace la tarjeta', personalProfile({ spending: ['debt'] }), { accounts: ['efectivo', 'cuenta', 'tarjeta'], setup: ['card'] }],
    ['alquiler, luz y suscripciones', personalProfile({ spending: ['subscriptions', 'power_water', 'housing'] }), { setup: ['subscriptions'] }, ['housing', 'power', 'water']],
    ['negocio sin contestar nada más', businessProfile(), { templateId: 'negocio', modules: [], fourth: 'people', without: [], setup: [], period: 'month' }, []],
    ['negocio que ni fía ni factura', businessProfile({ helpers: false, sells: 'goods', does: [] }), { modules: [], fourth: 'analysis' }],
    ['negocio que fía', businessProfile({ helpers: false, sells: 'goods', does: ['credit'] }), { modules: [], fourth: 'people' }],
    ['negocio con RNC y facturas', businessProfile({ helpers: false, sells: 'services', does: ['invoices', 'tax_id'] }), { modules: ['invoices', 'taxes'], fourth: 'people' }],
    ['negocio con ayudantes', businessProfile({ helpers: true, sells: 'both', does: ['payroll'] }), { setup: ['lock'] }, ['payroll']],
    ['cliente de un contador', { v: 1, use: 'client' }, { templateId: 'despacho', modules: ['taxes', 'books'], fourth: 'analysis', setup: [] }, []],
  ];
  it.each(cases)('%s', (_name, profile, expected, fixed) => {
    const plan = planFromProfile(profile);
    expect(plan).toMatchObject(expected);
    if (fixed) expect(plan.fixed.map((f) => f.key)).toEqual(fixed);
  });

  it('no depende del orden en que se tocó', () => {
    const a = planFromProfile(personalProfile({ income: ['tips', 'salary'], payEvery: 'month', spending: ['san', 'food', 'debt', 'housing'] }));
    const b = planFromProfile(personalProfile({ income: ['salary', 'tips'], payEvery: 'month', spending: ['housing', 'debt', 'food', 'san'] }));
    expect(a).toEqual(b);
  });
});

describe('tarjetas de Inicio', () => {
  const home = (p: Profile) => planFromProfile(p).home;
  it('mi dinero empieza por lo que queda hasta cobrar; un negocio, por el dinero que hay', () => {
    expect(home(personalProfile({ income: ['salary'], payEvery: 'half_month' }))[0]).toBe('payday');
    expect(home(businessProfile())[0]).toBe('money');
  });
  it('sin ingreso fijo no se promete la cuenta atrás, pero queda lista para cuando lo haya', () => {
    expect(home(personalProfile({ income: ['varies'], payEvery: null }))[0]).toBe('money');
  });
  it('gastos hormiga solo sale en Inicio si se marcó salidas o comida', () => {
    expect(home(personalProfile({ spending: ['housing'] }))).not.toContain('small_spend');
    expect(home(personalProfile({ spending: ['going_out'] }))).toContain('small_spend');
  });
  it('con ayudantes, cerrar el día va arriba', () => {
    expect(home(businessProfile({ helpers: true })).slice(0, 2)).toEqual(['money', 'close_day']);
    expect(home(businessProfile({ helpers: false }))).not.toContain('close_day');
  });
});

describe('categorías que nacen, y las que no', () => {
  it('sin contestar en qué se va, están todas', () => {
    const all = template('personal').fields[0]!.options!.map((o) => o.label);
    expect(labels(planFromProfile(personalProfile()))).toEqual(all);
    expect(labels(planFromProfile(personalProfile({ income: ['salary'], payEvery: 'month' }))).length).toBeLessThan(all.length); // solo se recortan los ingresos
  });
  it('lo marcado está y lo no marcado no estorba', () => {
    const got = labels(planFromProfile(personalProfile({ income: ['remittance'], spending: ['housing', 'school'] })));
    expect(got).toEqual(expect.arrayContaining(['Remesas recibidas', 'Alquiler o hipoteca', 'Educación', 'Supermercado y colmado', 'Otros gastos', 'Otros ingresos']));
    for (const gone of ['Salario', 'Suscripciones', 'Pago de préstamos', 'Restaurantes y salidas']) expect(got).not.toContain(gone);
  });
  it('propinas, pensión y familia tienen su categoría', () => {
    const got = labels(planFromProfile(personalProfile({ income: ['tips', 'pension'], spending: ['family', 'vehicle'] })));
    expect(got).toEqual(expect.arrayContaining(['Propinas', 'Pensión', 'Ayuda a la familia', 'Taller y mantenimiento']));
  });
  it('quien da servicios no carga con la compra de mercancía', () => {
    const goods = labels(planFromProfile(businessProfile({ sells: 'goods', does: [] })));
    const services = labels(planFromProfile(businessProfile({ sells: 'services', does: [] })));
    expect(goods).toContain('Compra de mercancía');
    expect(services).not.toContain('Compra de mercancía');
    expect(labels(planFromProfile(businessProfile({ sells: 'services', does: ['suppliers'] })))).toContain('Compra de mercancía');
  });
  it('fiar no es una categoría: lo que se fía vive en Personas', () => {
    expect(labels(planFromProfile(businessProfile({ sells: 'goods', does: ['credit'] })))).not.toContain('Cobros de ventas a crédito');
  });
});

describe('todas las combinaciones', () => {
  const INCOME = ['salary', 'freelance', 'remittance', 'tips', 'pension', 'business', 'varies'] as const;
  const SPENDING = ['housing', 'power_water', 'internet_phone', 'subscriptions', 'food', 'vehicle', 'school', 'debt', 'san', 'family', 'health', 'going_out'] as const;
  const DOES = ['credit', 'invoices', 'tax_id', 'suppliers', 'payroll'] as const;
  const subset = <T,>(xs: readonly T[], bits: number): T[] => xs.filter((_, i) => (bits >> i) & 1);
  const check = (profile: Profile) => {
    const plan = planFromProfile(profile);
    const file = templateForPlan(template(plan.templateId), plan);
    expect(validateTemplate(file)).toMatchObject({ ok: true }); // cuentas, claves y recetas de vistas siguen cuadrando
    expect(file.accounts.map((a) => a.key)).toEqual(plan.accounts);
    const keys = new Set(file.fields.find((f) => f.role === 'category')!.options!.map((o) => o.key));
    const all = new Set(template(plan.templateId).fields.find((f) => f.role === 'category')!.options!.map((o) => o.key));
    for (const c of plan.without) expect(all, 'ninguna clave inventada').toContain(c);
    for (const f of plan.fixed) expect(keys, `${f.key} en su categoría`).toContain(f.category);
    expect(plan.modules).toEqual(PLAN_MODULES.filter((m) => plan.modules.includes(m)));
    expect(new Set(plan.home).size).toBe(plan.home.length);
    // La respuesta se guarda como JSON y vuelve igual.
    expect(parseProfile(JSON.parse(JSON.stringify(profile)))).toEqual(profile);
  };
  it('mi dinero: cada respuesta suelta, cada pareja y todas', () => {
    for (let i = 0; i < 1 << INCOME.length; i += 5) check(personalProfile({ income: subset(INCOME, i), payEvery: i % 2 ? 'half_month' : null }));
    for (let a = 0; a < SPENDING.length; a++) for (let b = a; b < SPENDING.length; b++) check(personalProfile({ spending: subset(SPENDING, (1 << a) | (1 << b)) }));
    check(personalProfile({ income: [...INCOME], payEvery: 'week', spending: [...SPENDING] }));
  });
  it('mi negocio: las 192', () => {
    for (const helpers of [null, false, true]) for (const sells of ['goods', 'services', 'both', null] as const) for (let d = 0; d < 16; d++) check(businessProfile({ helpers, sells, does: subset(DOES, d * 2 + (d % 2)) }));
  });
});

describe('las respuestas de «las dos cosas»', () => {
  const personal = { income: ['salary' as const], payEvery: 'month' as const, spending: null };
  const business = { helpers: false, sells: 'goods' as const, does: null };
  it('dos espacios, el de casa primero; el del contador, ninguno', () => {
    expect(profilesOf({ purpose: 'both', personal, business })).toEqual([personalProfile(personal), businessProfile(business)]);
    expect(profilesOf({ purpose: 'personal', personal, business })).toEqual([personalProfile(personal)]);
    expect(profilesOf({ purpose: 'business', personal, business })).toEqual([businessProfile(business)]);
    expect(profilesOf({ purpose: 'accountant', personal, business })).toEqual([]);
  });
});

describe('leer un perfil guardado', () => {
  it('lo que no se entiende no rompe nada', () => {
    expect(parseProfile(null)).toBeNull();
    expect(parseProfile({ v: 1, use: 'granja' })).toBeNull();
    expect(parseProfile({ v: 2, use: 'personal' })).toBeNull();
    // Una respuesta de una versión futura se ignora; las demás valen.
    expect(parseProfile({ v: 1, use: 'personal', income: ['salary', 'cripto'], payEvery: 'lunes', spending: null })).toEqual(personalProfile({ income: ['salary'] }));
    expect(parseProfile({ v: 1, use: 'business', helpers: 'sí', sells: 'humo', does: 'credit' })).toEqual(businessProfile());
  });
});

describe('volver a contestar', () => {
  const before = personalProfile({ income: ['salary'], payEvery: 'month', spending: ['housing', 'school'] });
  it('mueve módulos, pone lo que falta y esconde solo lo que no se ha usado', () => {
    const after = personalProfile({ income: ['salary'], payEvery: 'half_month', spending: ['housing', 'san', 'health'] });
    const change = profileChange(before, after, { modules: planFromProfile(before).modules, categories: [{ key: 'educacion', used: false, active: true }, { key: 'vivienda', used: true, active: true }, { key: 'salario', used: true, active: true }] });
    expect(change).toMatchObject({ turnOn: ['san'], turnOff: [], hide: ['educacion'], period: 'half_month' });
    expect(change.add).toEqual(expect.arrayContaining(['salud', 'seguro']));
    expect(change.add).not.toContain('vivienda');
  });
  it('una categoría con movimientos no se esconde nunca', () => {
    const change = profileChange(before, personalProfile({ income: ['salary'], payEvery: 'month', spending: ['housing'] }), { modules: [], categories: [{ key: 'educacion', used: true, active: true }] });
    expect(change.hide).toEqual([]);
  });
  it('lo que la persona encendió o apagó a mano se respeta', () => {
    const san = personalProfile({ spending: ['san'] });
    // Apagó presupuesto y encendió facturas; quitar el san no se lo deshace.
    const change = profileChange(san, personalProfile({ spending: ['housing'] }), { modules: ['invoices', 'goals', 'subscriptions', 'small_spend', 'san'], categories: [] });
    expect(change.turnOn).toEqual([]);
    expect(change.turnOff).toEqual(['san']);
  });
  it('contestar lo mismo no cambia nada', () => {
    const modules = planFromProfile(before).modules;
    const categories = template('personal').fields[0]!.options!.filter((o) => !planFromProfile(before).without.includes(o.key)).map((o) => ({ key: o.key, used: false, active: true }));
    expect(profileChange(before, before, { modules, categories })).toMatchObject({ turnOn: [], turnOff: [], add: [], hide: [] });
  });
  it('lo que se había escondido vuelve a salir en vez de crearse otra vez', () => {
    const change = profileChange(personalProfile({ spending: ['housing'] }), before, { modules: [], categories: [{ key: 'educacion', used: false, active: false }] });
    expect(change.show).toEqual(['educacion']);
    expect(change.add).not.toContain('educacion');
  });
});
