// El perfil sobre el libro: nace el espacio entero en una acción, quedan las tareas de un toque y volver a contestar no
// borra nada.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { businessProfile, personalProfile, PLAN_MODULES } from '../profile';
import type { Id } from '../types';
import { codeOf } from './movements.testkit';

let h: TestCuadra;
beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15
});
afterEach(() => h.driver.close());

const start = async (profile: Parameters<typeof h.cuadra.profile.start>[0]['profile'], name = 'Personal') => (await h.cuadra.profile.start({ profile, name })).value;
const labels = async (ws: Id) => (await h.cuadra.fields.list(ws)).find((f) => f.role === 'category')!.options.filter((o) => o.active).map((o) => o.label);
const keys = async (ws: Id) => (await h.cuadra.profile.tasks(ws)).map((t) => (t.kind === 'opening' ? `opening:${t.name}` : t.key));

describe('nace el espacio', () => {
  it('con lo suyo y nada más, en una sola acción', async () => {
    const profile = personalProfile({ income: ['salary'], payEvery: 'half_month', spending: ['housing', 'debt', 'san'] });
    const ws = await start(profile);
    expect(ws).toMatchObject({ name: 'Personal', templateId: 'personal' });
    expect((await h.cuadra.accounts.list(ws.id)).map((a) => a.name)).toEqual(['Efectivo', 'Cuenta bancaria', 'Tarjeta de crédito']);
    expect(await labels(ws.id)).toEqual(expect.arrayContaining(['Salario', 'Alquiler o hipoteca', 'Pago de préstamos']));
    expect(await labels(ws.id)).not.toContain('Remesas recibidas');
    const modules = await h.cuadra.settings.getWs(ws.id, 'modules');
    expect(modules).toEqual({ ...Object.fromEntries(PLAN_MODULES.map((m) => [m, false])), budget: true, goals: true, subscriptions: true, small_spend: true, san: true });
    expect(await h.cuadra.settings.getWs(ws.id, 'nav.bar')).toEqual(['home', 'movements', 'upcoming', 'analysis']);
    expect(await h.cuadra.settings.getWs(ws.id, 'period.unit')).toBe('half_month');
    expect(await h.cuadra.profile.get(ws.id)).toEqual(profile);
    expect((await h.cuadra.audit.list(ws.id, {})).items.map((e) => e.action)).toEqual(['template_apply']);
  });
  it('«las dos cosas» son dos libros aparte', async () => {
    const home = await start(personalProfile());
    const shop = await start(businessProfile({ helpers: true, does: ['credit', 'invoices'] }), 'Negocio');
    expect((await h.cuadra.workspaces.list()).map((w) => w.name)).toEqual(['Personal', 'Negocio']);
    expect((await h.cuadra.settings.getWs(shop.id, 'modules'))['invoices']).toBe(true);
    expect((await h.cuadra.settings.getWs(home.id, 'modules'))['invoices']).toBe(false);
    expect(await h.cuadra.settings.getWs(shop.id, 'nav.bar')).toEqual(['home', 'movements', 'upcoming', 'people']);
  });
});

describe('lo que queda por poner', () => {
  it('cuánto hay en cada cuenta y cuánto es cada fijo; se van solas al hacerlas', async () => {
    const ws = await start(personalProfile({ income: ['salary'], payEvery: 'month', spending: ['housing', 'power_water', 'subscriptions'] }));
    expect(await keys(ws.id)).toEqual(['opening:Efectivo', 'opening:Cuenta bancaria', 'fixed:salary', 'fixed:housing', 'fixed:power', 'fixed:water', 'subscriptions']);
    const [, bank] = await h.cuadra.accounts.list(ws.id);
    await h.cuadra.transactions.setOpening(bank!.id, { amountMinor: 500_000, direction: 'in', date: '2026-06-15' });
    expect(await keys(ws.id)).not.toContain('opening:Cuenta bancaria');
    const m = await h.cuadra.profile.addFixed(ws.id, 'fixed:housing', { amountMinor: 1_800_000, accountId: bank!.id, description: 'Alquiler' });
    expect(m.value).toMatchObject({ description: 'Alquiler', kind: 'expense', amountIsEstimate: false, next: { dueDate: '2026-07-01' } });
    expect(Object.values(m.value.values)).toHaveLength(1); // con su categoría
    // La luz se confirma cada vez: el monto cambia.
    expect((await h.cuadra.profile.addFixed(ws.id, 'fixed:power', { amountMinor: 230_000, accountId: bank!.id, description: 'Luz', day: 20 })).value).toMatchObject({ amountIsEstimate: true, next: { dueDate: '2026-06-20' } });
    await h.cuadra.subscriptions.create({ workspaceId: ws.id, accountId: bank!.id, amountMinor: 69_500, description: 'Netflix', rule: { freq: 'month', days: [3], startDate: '2026-07-03' } });
    expect(await keys(ws.id)).toEqual(['opening:Efectivo', 'fixed:salary', 'fixed:water']);
  });
  it('«luego» la quita, y deshacer la devuelve', async () => {
    const ws = await start(personalProfile({ spending: ['san'] }));
    await h.cuadra.profile.dismiss(ws.id, 'san');
    expect(await keys(ws.id)).toEqual(['opening:Efectivo', 'opening:Cuenta bancaria']);
    await h.cuadra.profile.dismiss(ws.id, 'san', false);
    expect(await keys(ws.id)).toContain('san');
    expect(await codeOf(h.cuadra.profile.addFixed(ws.id, 'fixed:salary', { amountMinor: 1, accountId: 'x', description: 'X' }))).toBe('not_found');
  });
  it('lo que se apagó en Ajustes no se pide', async () => {
    const ws = await start(personalProfile({ spending: ['san', 'subscriptions'] }));
    expect(await keys(ws.id)).toEqual(expect.arrayContaining(['san', 'subscriptions']));
    await h.cuadra.settings.setWs(ws.id, 'modules', { ...(await h.cuadra.settings.getWs(ws.id, 'modules')), san: false, subscriptions: false });
    expect(await keys(ws.id)).toEqual(['opening:Efectivo', 'opening:Cuenta bancaria']);
  });
  it('la tarjeta pide su corte; la contraseña, solo a quien presta el teléfono', async () => {
    const home = await start(personalProfile({ spending: ['debt'] }));
    expect(await keys(home.id)).toContain('card');
    const card = (await h.cuadra.accounts.list(home.id)).find((a) => a.type === 'card')!;
    await h.cuadra.cards.setTerms(card.id, { closingDay: 20, dueDay: 14 });
    expect(await keys(home.id)).not.toContain('card');
    const shop = await start(businessProfile({ helpers: true }), 'Negocio');
    expect(await keys(shop.id)).toContain('lock');
    await h.cuadra.auth.setup({ profileName: 'Yo', password: 'clave segura 1' });
    expect(await keys(shop.id)).not.toContain('lock');
  });
  it('un espacio sin perfil no tiene tareas', async () => {
    const ws = (await h.cuadra.templates.apply('personal', { name: 'Vieja' })).value;
    expect(await h.cuadra.profile.get(ws.id)).toBeNull();
    expect(await h.cuadra.profile.tasks(ws.id)).toEqual([]);
  });
});

describe('volver a contestar', () => {
  it('mueve módulos y categorías sin borrar nada, en una acción', async () => {
    const ws = await start(personalProfile({ income: ['salary'], payEvery: 'month', spending: ['housing', 'school', 'going_out'] }));
    const [cash] = await h.cuadra.accounts.list(ws.id);
    const field = (await h.cuadra.fields.list(ws.id)).find((f) => f.role === 'category')!;
    const school = field.options.find((o) => o.label === 'Educación')!;
    await h.cuadra.transactions.create({ accountId: cash!.id, kind: 'expense', amountMinor: 100, date: '2026-06-01', description: 'Colegio', values: { [field.id]: { type: 'list', optionId: school.id } } });
    const next = personalProfile({ income: ['salary'], payEvery: 'half_month', spending: ['housing', 'san', 'health'] });
    const m = await h.cuadra.profile.change(ws.id, next);
    expect(m.value).toMatchObject({ turnOn: ['san'], turnOff: [], hide: ['restaurantes'] });
    const now = await labels(ws.id);
    expect(now).toEqual(expect.arrayContaining(['Educación', 'Salud y farmacia', 'Seguro médico'])); // la usada se queda
    expect(now).not.toContain('Restaurantes y salidas');
    expect((await h.cuadra.settings.getWs(ws.id, 'modules'))['san']).toBe(true);
    expect(await h.cuadra.settings.getWs(ws.id, 'period.unit')).toBe('half_month');
    expect(await h.cuadra.profile.get(ws.id)).toEqual(next);
    const said = (await h.cuadra.audit.list(ws.id, {})).items[0]!;
    expect(said).toMatchObject({ action: 'config', message: 'audit.profile.change' });
    // Las categorías que añadió quedan en el historial, no solo las que escondió.
    const added = (await h.cuadra.fields.list(ws.id)).find((f) => f.role === 'category')!.options.filter((o) => ['Salud y farmacia', 'Seguro médico'].includes(o.label));
    expect(said.changes.filter((c) => c.path === '*').map((c) => c.entityId).sort()).toEqual(expect.arrayContaining(added.map((o) => o.id).sort()));
    // Y a la vuelta, reaparece la que se escondió en vez de crearse otra.
    await h.cuadra.profile.change(ws.id, personalProfile({ income: ['salary'], payEvery: 'month', spending: ['housing', 'school', 'going_out'] }));
    const all = (await h.cuadra.fields.list(ws.id, { includeInactive: true })).find((f) => f.role === 'category')!.options.filter((o) => o.label === 'Restaurantes y salidas');
    expect(all).toHaveLength(1);
    expect(all[0]!.active).toBe(true);
    expect((await h.cuadra.audit.list(ws.id, {})).items[0]!.changes).toContainEqual(expect.objectContaining({ entityId: all[0]!.id, path: 'deactivated_at', new: null }));
  });
  it('lo que se tocó a mano se respeta, y contestar lo mismo no escribe nada', async () => {
    const profile = personalProfile({ spending: ['housing'] });
    const ws = await start(profile);
    await h.cuadra.settings.setWs(ws.id, 'modules', { ...(await h.cuadra.settings.getWs(ws.id, 'modules')), invoices: true, budget: false });
    expect((await h.cuadra.profile.change(ws.id, profile)).auditActionId).toBeNull();
    await h.cuadra.profile.change(ws.id, personalProfile({ spending: ['housing', 'san'] }));
    expect(await h.cuadra.settings.getWs(ws.id, 'modules')).toMatchObject({ invoices: true, budget: false, san: true });
  });
  it('dice antes lo que haría, sin tocar nada', async () => {
    const ws = await start(personalProfile({ spending: ['housing', 'going_out'] }));
    const next = personalProfile({ spending: ['housing', 'san'] });
    const before = await h.cuadra.settings.allWs(ws.id);
    const said = await h.cuadra.profile.preview(ws.id, next);
    expect(said).toMatchObject({ turnOn: ['san'], hide: ['restaurantes'] });
    expect(await h.cuadra.settings.allWs(ws.id)).toEqual(before);
    expect((await h.cuadra.profile.change(ws.id, next)).value).toEqual(said);
  });
  it('un espacio de plantilla no «enciende» lo que ya llevaba', async () => {
    const ws = (await h.cuadra.templates.apply('personal', { name: 'De plantilla' })).value;
    const lleva = { modules: ['budget', 'goals', 'subscriptions', 'small_spend'] };
    expect((await h.cuadra.profile.preview(ws.id, personalProfile({ spending: ['san'] }), lleva)).turnOn).toEqual(['san']);
    // Nació sin preguntas: contestarlas por primera vez no apaga nada.
    expect((await h.cuadra.profile.change(ws.id, businessProfile({ does: ['invoices'] }), lleva)).value).toMatchObject({ turnOn: ['invoices'], turnOff: [] });
  });
});
