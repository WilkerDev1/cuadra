// Códigos de verificación: forma, repetición, búsqueda y qué dicen cuando el libro cambia.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { tamper } from '../../test/tamper';
import type { Account, Workspace } from '../types';
import { base32Of, canonicalJson, formatCode, normalizeCode } from './codes';

describe('forma', () => {
  it('base32 de Crockford por la izquierda', () => {
    expect(base32Of('ffffffffff', 8)).toBe('ZZZZZZZZ');
    expect(base32Of('0000000001', 8)).toBe('00000001');
    expect(base32Of('08421', 4)).toBe('1111');
  });
  it('acepta minúsculas, espacios, guiones largos y las letras que se confunden', () => {
    expect(formatCode('ABCD12340000')).toBe('ABCD-1234-0000');
    for (const text of ['abcd-1234-0000', ' ABCD 1234 0000 ', 'ABCD–l2340OoO', 'abcdi234oooo']) expect(normalizeCode(text), text).toBe('ABCD12340000');
    for (const text of ['', 'ABCD-1234', 'ABCD-1234-000U', 'ABCD-1234-00000']) expect(normalizeCode(text), text).toBeNull();
  });
  it('canonicalJson no depende del orden de las claves', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(canonicalJson({ a: { c: null, d: [2, 1] }, b: 1 }));
  });
});

describe('emitir y comprobar', () => {
  let t: TestCuadra;
  let ws: Workspace;
  let caja: Account;
  beforeEach(async () => {
    t = await createTestCuadra();
    ws = (await t.cuadra.workspaces.create({ name: 'Colmado' })).value;
    caja = (await t.cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 1_000, direction: 'in', date: '2026-01-01' } })).value;
  });
  afterEach(async () => {
    await t.driver.close();
  });
  const sale = async (amountMinor: number, date: string) =>
    (await t.cuadra.transactions.create({ accountId: caja.id, kind: 'income', amountMinor, date, description: 'Venta' })).value;
  const issue = async (title = 'Mayo') =>
    t.cuadra.reports.issueCode(ws.id, await t.cuadra.reports.build(ws.id, t.cuadra.reports.preset('detailed', { preset: 'last_month' })), title);
  const count = async () => Number((await t.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM verification_codes'))!.n);

  it('el mismo informe da el mismo código, sin otra fila ni otra acción', async () => {
    await sale(500, '2026-05-10');
    const a = await issue();
    const other = await issue('Mayo, copia');
    const again = await issue();
    expect(again).toEqual(a);
    expect(a.display).toBe(formatCode(a.code));
    expect(other.code).not.toBe(a.code);
    expect(await count()).toBe(2);
    const entries = (await t.cuadra.audit.list(ws.id, { entityType: 'code' })).items;
    expect(entries.map((e) => e.params?.['code'])).toEqual([other.code, a.code]);
  });

  it('cuadra aunque pase el tiempo y se anote en otras fechas', async () => {
    await sale(500, '2026-05-10');
    const { display } = await issue();
    t.clock.setToday('2026-08-20');
    await sale(900, '2026-08-01');
    const r = await t.cuadra.integrity.verifyCode(` ${display.toLowerCase()} `);
    expect(r).toMatchObject({ status: 'match', workspaceId: ws.id, kind: 'report', title: 'Mayo', historyIntact: true, printedBalanceMinor: 1_500, currentBalanceMinor: 1_500 });
    expect(r.printed).toEqual(r.current);
    expect(r.printed?.inMinor).toBe(500);
  });

  it('changed: se añadió algo al periodo, o algo anterior cambia el saldo', async () => {
    await sale(500, '2026-05-10');
    const { code } = await issue();
    const late = await sale(70, '2026-05-20');
    expect(await t.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', historyIntact: true, printed: { inMinor: 500 }, current: { inMinor: 570 } });
    await t.cuadra.transactions.void(late.id);
    expect((await t.cuadra.integrity.verifyCode(code)).status).toBe('match');
    await sale(30, '2026-04-20');
    expect(await t.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', printed: { inMinor: 500 }, current: { inMinor: 500 }, printedBalanceMinor: 1_500, currentBalanceMinor: 1_530 });
  });

  it('changed con las mismas cifras si el historial se reescribió', async () => {
    const { code } = await issue();
    await tamper(t.driver, `UPDATE audit_chain SET hash = '${'0'.repeat(64)}' WHERE scope = '${ws.id}'`);
    expect(await t.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', historyIntact: false });
  });

  it('una fila retocada no enseña sus cifras como impresas', async () => {
    const { code } = await issue();
    await tamper(t.driver, `UPDATE verification_codes SET content = replace(content, '"inMinor":0', '"inMinor":5')`);
    expect(await t.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'changed', historyIntact: false, printed: null, current: null });
  });

  it('unknown: no es un código, no es de aquí', async () => {
    for (const text of ['hola', '0000-0000-0000', '']) expect(await t.cuadra.integrity.verifyCode(text)).toMatchObject({ status: 'unknown', workspaceId: null, printed: null });
  });

  it('informe filtrado y de todo el historial', async () => {
    await sale(500, '2026-05-10');
    const recipe = t.cuadra.reports.preset('summary', { preset: 'all' });
    recipe.filter = { ...recipe.filter, kinds: ['income'] };
    const { code } = await t.cuadra.integrity.issueCode({
      workspaceId: ws.id, kind: 'report', title: 'Solo entradas',
      content: await t.cuadra.reports.build(ws.id, recipe).then((d) => ({ recipe: d.recipe, totals: d.totals, statement: d.statement })),
    });
    expect(await t.cuadra.integrity.verifyCode(code)).toMatchObject({ status: 'match', printed: { inMinor: 500, openingsMinor: 0 } });
  });

  it('con algo fechado después, el código no cambia al llegar ese día', async () => {
    await sale(500, '2026-05-10');
    await sale(40, '2026-07-01');
    const recipe = t.cuadra.reports.preset('summary', { preset: 'all' });
    const report = await t.cuadra.reports.issueCode(ws.id, await t.cuadra.reports.build(ws.id, recipe), 'Todo');
    const books = await t.cuadra.books.issueCode(ws.id, await t.cuadra.books.pack(ws.id, { from: '2026-01-01', to: '2026-12-31' }), 'Libros');
    const states = async () => Promise.all([report, books].map(async (c) => (await t.cuadra.integrity.verifyCode(c.code)).status));
    expect(await states()).toEqual(['match', 'match']);
    t.clock.set('2026-07-02T12:00:00Z');
    expect(await states()).toEqual(['match', 'match']);
  });

  it('lo entregado se lista con sus fechas, lo último primero, y dice si son libros', async () => {
    const recipe = t.cuadra.reports.preset('summary', { preset: 'last_month' });
    const one = await t.cuadra.reports.issueCode(ws.id, await t.cuadra.reports.build(ws.id, recipe), 'Resumido');
    t.clock.set('2026-07-03T12:00:00Z');
    const two = await t.cuadra.books.issueCode(ws.id, await t.cuadra.books.pack(ws.id, { from: '2026-01-01', to: '2026-01-31' }), 'Paquete');
    const list = await t.cuadra.integrity.issued(ws.id);
    expect(list.map((p) => [p.title, p.display, p.books])).toEqual([['Paquete', two.display, true], ['Resumido', one.display, false]]);
    expect(list[0]).toMatchObject({ from: '2026-01-01', to: '2026-01-31' });
    expect(await t.cuadra.integrity.issued(ws.id, { limit: 1 })).toHaveLength(1);
    expect(await t.cuadra.integrity.issued('nada')).toEqual([]);
  });

  it('título vacío o espacio inexistente', async () => {
    await expect(issue('  ')).rejects.toMatchObject({ code: 'name_required' });
    const doc = await t.cuadra.reports.build(ws.id, t.cuadra.reports.preset('summary', { preset: 'all' }));
    await expect(t.cuadra.reports.issueCode('nada', doc, 'x')).rejects.toMatchObject({ code: 'not_found' });
  });
});
