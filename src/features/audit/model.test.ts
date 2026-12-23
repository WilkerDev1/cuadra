import { afterEach, describe, expect, it } from 'vitest';
import type { AuditAction, AuditEntry, Field } from '../../core';
import { Money } from '../../core';
import { hasKey, t as translate } from '../../i18n';
import { dictionary } from '../../i18n/es';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { exportTranslate, sheetsToCsv } from '../../app/data/sheets';
import { historySheet } from './exportAudit';
import {
  ACTION_GROUPS,
  ENTITY_TYPES,
  NO_FILTERS,
  actionLabelKey,
  dayHeading,
  changeLines,
  describeChange,
  entryAmount,
  entryTarget,
  filtersFromParams,
  filtersToParams,
  groupByDay,
  isFiltered,
  mergePages,
  textParams,
  toQuery,
  type ChangeContext,
  type LinkKind,
} from './model';

const entry = (over: Partial<AuditEntry>): AuditEntry => ({
  id: 'e1',
  workspaceId: 'w',
  at: '2026-11-26T18:32:00.000Z',
  action: 'edit',
  entityType: 'transaction',
  entityId: 'tx1',
  accountId: 'a1',
  batchId: null,
  message: 'audit.tx.edit',
  params: { seq: 12, description: 'Cemento', amountMinor: 185000, kind: 'expense' },
  changes: [],
  ...over,
});

const field = { id: 'f1', label: 'Categoría', type: 'list', options: [{ id: 'o1', label: 'Materiales' }, { id: 'o2', label: 'Varios' }] } as unknown as Field;
const ctx: ChangeContext = {
  t: (k, p) => translate(k, p),
  formatMoney: (m) => Money.format(m, { locale: 'es-DO', currency: { code: 'DOP', minorDigits: 2, symbol: 'RD$' } }),
  formatDate: (d) => d,
  fields: [field],
};

describe('filtros ⇄ URL', () => {
  it('sin filtros la URL queda vacía y se lee igual', () => {
    expect(filtersToParams(NO_FILTERS).toString()).toBe('');
    expect(filtersFromParams(new URLSearchParams())).toEqual(NO_FILTERS);
    expect(isFiltered(NO_FILTERS)).toBe(false);
  });

  it('ida y vuelta con todo', () => {
    const f = { period: { from: '2026-01-01', to: '2026-02-01' }, accountId: 'a1', group: 'void' as const, entity: 'batch' as const };
    expect(filtersFromParams(filtersToParams(f))).toEqual(f);
    expect(isFiltered(f)).toBe(true);
  });

  it('valores inválidos se ignoran', () => {
    const f = filtersFromParams(new URLSearchParams('accion=nada&elemento=otro&periodo=ayer&desde=2026-02-31'));
    expect(f).toEqual(NO_FILTERS);
  });

  it('el grupo de acciones se traduce a las del núcleo y el periodo se resuelve contra hoy', () => {
    const q = toQuery({ ...NO_FILTERS, period: { preset: 'this_month' }, group: 'record', entity: 'transaction', accountId: 'a1' }, '2026-11-27');
    expect(q).toEqual({ from: '2026-11-01', to: '2026-11-30', accountId: 'a1', actions: [...ACTION_GROUPS.record], entityType: 'transaction' });
    expect(toQuery(NO_FILTERS, '2026-11-27')).toEqual({});
  });
});

describe('cada cosa del historial tiene su texto', () => {
  // Objetos y no listas: si el núcleo añade una acción o aquí un enlace, esto deja de compilar.
  const actions: Record<AuditAction, true> = {
    create: true, edit: true, void: true, restore: true, batch_create: true, batch_void: true, batch_restore: true, import: true, merge: true, config: true,
    archive: true, unarchive: true, template_apply: true, demo_seed: true, backup_restore: true, workspace_import: true, post: true, skip: true, pause: true,
    resume: true, end: true, settle: true, close: true, reopen: true, count: true, review: true, issue: true, reconcile: true, journal: true, budget: true,
    reserve: true, attach: true, detach: true, file: true, review_apply: true, seal: true, discard: true,
  };
  const links: Record<LinkKind, true> = { transaction: true, transfer: true, batch: true, account: true, count: true, schedule: true, goal: true, debt: true, invoice: true, contact: true, journal: true, statement: true };

  it('cada acción tiene rótulo y un solo grupo en el filtro', () => {
    const grouped: AuditAction[] = Object.values(ACTION_GROUPS).flat();
    for (const action of Object.keys(actions) as AuditAction[]) {
      expect(hasKey(`auditlog.action.${action}`), action).toBe(true);
      expect(grouped.filter((a) => a === action), action).toHaveLength(1);
    }
  });

  it('los elementos del filtro son los que tienen nombre, y cada enlace dice a qué lleva', () => {
    const named = Object.keys(dictionary).filter((k) => k.startsWith('auditlog.entity.')).map((k) => k.slice('auditlog.entity.'.length));
    expect([...ENTITY_TYPES].sort()).toEqual(named.sort());
    for (const kind of Object.keys(links)) expect(hasKey(`auditlog.link.${kind}`), kind).toBe(true);
  });

  it('un asiento de ajuste se abre', () => {
    expect(entryTarget(entry({ entityType: 'journal_entry', entityId: 'j1' }), 'w')).toEqual({ to: '/e/w/asientos/j1', kind: 'journal' });
  });
});

describe('agrupar por día', () => {
  it('agrupa consecutivos por día local y conserva el orden', () => {
    const mk = (id: string, at: string) => entry({ id, at });
    const groups = groupByDay([mk('a', '2026-11-26T16:00:00-04:00'), mk('b', '2026-11-26T09:00:00-04:00'), mk('c', '2026-11-25T23:30:00-04:00')]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.entries.map((e) => e.id)).toEqual(['a', 'b']);
    expect(groups[1]?.entries.map((e) => e.id)).toEqual(['c']);
  });

  it('une páginas sin repetir', () => {
    const a = entry({ id: 'a' });
    const b = entry({ id: 'b' });
    expect(mergePages([{ items: [a, b] }, { items: [b, entry({ id: 'c' })] }]).map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('texto de cada entrada', () => {
  it('monto: el del movimiento o la suma del lote; nada si no hay', () => {
    expect(entryAmount(entry({}))).toEqual({ minor: 185000, kind: 'expense' });
    expect(entryAmount(entry({ params: { sumMinor: 5000, count: 3, kind: 'income' } }))).toEqual({ minor: 5000, kind: 'income' });
    // Un lote mixto (datos de ejemplo) suma entradas con salidas: no se enseña.
    expect(entryAmount(entry({ params: { sumMinor: 5000, count: 3 } }))).toBeNull();
    expect(entryAmount(entry({ params: { name: 'Caja' } }))).toBeNull();
    expect(entryAmount(entry({ params: null }))).toBeNull();
  });

  it('solo interpola texto y números', () => {
    expect(textParams({ a: 'x', b: 2, c: true, d: { z: 1 }, e: null })).toEqual({ a: 'x', b: 2 });
  });

  it('enlaces: movimiento, transferencia (por una de sus filas), lote y cuenta', () => {
    expect(entryTarget(entry({}), 'ws')?.to).toBe('/e/ws/movimientos/tx1');
    const xfer = entry({ entityType: 'transfer', entityId: 'grp', changes: [{ entityId: 'tx9', path: 'amount_minor', old: 1, new: 2 }] });
    expect(entryTarget(xfer, 'ws')).toEqual({ to: '/e/ws/movimientos/tx9', kind: 'transfer' });
    expect(entryTarget(entry({ entityType: 'batch', entityId: 'b1', batchId: 'b1' }), 'ws')).toEqual({ to: '/e/ws/lotes/b1', kind: 'batch' });
    expect(entryTarget(entry({ entityType: 'account', entityId: 'a1' }), 'ws')?.to).toBe('/e/ws/cuentas/a1');
    expect(entryTarget(entry({ action: 'count', entityType: 'cash_count', entityId: 'c1' }), 'ws')).toEqual({ to: '/e/ws/arqueos/c1', kind: 'count' });
    expect(entryTarget(entry({ entityType: 'view', entityId: 'v1' }), 'ws')).toBeNull();
    expect(entryTarget(entry({ entityType: 'transaction', entityId: null }), 'ws')).toBeNull();
  });

  it('una deuda, una factura y una persona llevan a su ficha', () => {
    expect(entryTarget(entry({ entityType: 'debt', entityId: 'd1' }), 'ws')).toEqual({ to: '/e/ws/deudas/d1', kind: 'debt' });
    expect(entryTarget(entry({ entityType: 'statement', entityId: 's1' }), 'ws')).toEqual({ to: '/e/ws/conciliaciones/s1', kind: 'statement' });
    expect(entryTarget(entry({ entityType: 'invoice', entityId: 'i1' }), 'ws')).toEqual({ to: '/e/ws/facturas/i1', kind: 'invoice' });
    expect(entryTarget(entry({ entityType: 'option', entityId: 'o1', message: 'audit.contact.edit' }), 'ws')).toEqual({ to: '/e/ws/personas/o1', kind: 'contact' });
    expect(entryTarget(entry({ entityType: 'option', entityId: 'o1', message: 'audit.option.rename' }), 'ws')).toBeNull();
    expect(actionLabelKey({ action: 'reopen', entityType: 'debt' })).toBe('action.reopen_debt');
    expect(actionLabelKey({ action: 'reopen', entityType: 'closing' })).toBe('action.reopen');
    expect(actionLabelKey({ action: 'post', entityType: 'san' })).toBe('action.post_san');
    expect(actionLabelKey({ action: 'post', entityType: 'schedule' })).toBe('action.post');
  });

  it('lo que cambió de una persona o una deuda se lee, sin nombres de columna ni identificadores', () => {
    const line = (path: string, old: unknown, next: unknown) => describeChange({ entityId: 'x', path, old, new: next }, ctx);
    expect(line('contact:phone', '', '809-555-0101')).toMatchObject({ label: 'Teléfono', old: null, new: '809-555-0101' });
    expect(line('contact:credit_days', null, 30)).toMatchObject({ label: 'Días para pagar', new: '30 días' });
    expect(line('contact:credit_limit_minor', null, 500_000)?.new).toContain('5');
    expect(line('due_date', null, '2026-12-30')?.label).toBe('Vence');
    for (const path of ['contact:tax_id_kind', 'settled_as', 'ended_at', 'merged_into_id', 'entry:01J', 'voucher:01J']) expect(line(path, null, 'x')).toBeNull();
  });

  it('los períodos y las piezas se leen con sus nombres', () => {
    const line = (path: string, old: unknown, next: unknown) => describeChange({ entityId: 'ws', path, old, new: next }, ctx);
    expect(line('setting:period.monthStart', 1, 25)).toMatchObject({ label: 'Día en que empieza el mes', old: '1', new: '25' });
    expect(line('setting:period.weekStart', 1, 7)).toMatchObject({ label: 'La semana empieza el', old: 'lunes', new: 'domingo' });
    expect(line('setting:books.fiscalYearStart', 1, 10)).toMatchObject({ old: 'enero', new: 'octubre' });
    expect(line('setting:signals.minMinor', 0, 50000)).toMatchObject({ label: 'Señales desde', old: 'RD$0.00', new: 'RD$500.00' });
    expect(line('module:invoices', false, true)).toMatchObject({ label: 'Facturas', old: 'Quitado', new: 'Puesto' });
    expect(line('profile', null, { use: 'personal' })).toBeNull();
  });

  it('un cambio de monto sale con el dinero formateado, nunca como entero crudo', () => {
    expect(describeChange({ entityId: 'o1', path: 'budget:out:2026-06', old: null, new: 185000 }, ctx)).toMatchObject({ label: 'Al mes', old: null });
    const line = describeChange({ entityId: 'tx1', path: 'amount_minor', old: 150000, new: 185000 }, ctx);
    expect(line).toMatchObject({ label: 'Monto', old: 'RD$1,500.00', new: 'RD$1,850.00' });
  });

  it('campos: etiqueta del campo y nombre de la opción', () => {
    const line = describeChange({ entityId: 'tx1', path: 'field:f1', old: { type: 'list', optionId: 'o2' }, new: { type: 'list', optionId: 'o1' } }, ctx);
    expect(line).toMatchObject({ label: 'Categoría', old: 'Varios', new: 'Materiales' });
    expect(describeChange({ entityId: null, path: 'field:f1', old: null, new: { type: 'bool', value: true } }, ctx)?.new).toBe('Sí');
  });

  it('estado, tipo y la instantánea de un alta', () => {
    expect(describeChange({ entityId: null, path: 'status', old: 'active', new: 'voided' }, ctx)).toMatchObject({ old: 'Activo', new: 'Anulado' });
    expect(describeChange({ entityId: null, path: 'kind', old: 'income', new: 'expense' }, ctx)).toMatchObject({ old: 'Entrada', new: 'Salida' });
    expect(describeChange({ entityId: null, path: '*', old: undefined, new: { a: 1 } }, ctx)).toBeNull();
    expect(describeChange({ entityId: null, path: 'recipe', old: { v: 1 }, new: { v: 2 } }, ctx)).toBeNull();
  });

  it('edición: lista cada cambio; anulación: solo el motivo; lote: nada', () => {
    const edit = entry({ changes: [{ entityId: 'tx1', path: 'amount_minor', old: 100, new: 200 }, { entityId: 'tx1', path: 'notes', old: '', new: 'ojo' }] });
    expect(changeLines(edit, ctx).map((l) => l.label)).toEqual(['Monto', 'Notas']);
    const voided = entry({
      action: 'void',
      changes: [
        { entityId: 'tx1', path: 'status', old: 'active', new: 'voided' },
        { entityId: 'tx1', path: 'void_reason', old: null, new: 'Registrado dos veces' },
      ],
    });
    expect(changeLines(voided, ctx)).toHaveLength(1);
    expect(changeLines(voided, ctx)[0]).toMatchObject({ path: 'void_reason', new: 'Registrado dos veces' });
    expect(changeLines(entry({ action: 'batch_void', changes: [{ entityId: 'x', path: 'status', old: 'active', new: 'voided' }] }), ctx)).toEqual([]);
    expect(changeLines(entry({ action: 'create', changes: [{ entityId: 'x', path: '*', old: undefined, new: {} }] }), ctx)).toEqual([]);
  });
});

let h: TestCuadra | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});

describe('de punta a punta contra el núcleo', () => {
  it('cada acción real tiene texto, y el CSV lleva el monto exacto y los cambios legibles', async () => {
    h = await createTestCuadra();
    const { cuadra } = h;
    const { value: ws } = await cuadra.workspaces.create({ name: 'Colmado' });
    const { value: caja } = await cuadra.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash' });
    const { value: tx } = await cuadra.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 123456, date: '2026-06-10', description: '=HYPERLINK("x")' });
    await cuadra.transactions.update(tx.id, { amountMinor: 200000 });
    await cuadra.transactions.void(tx.id, 'Registrado dos veces');
    const page = await cuadra.audit.list(ws.id, {});
    expect(page.items.length).toBeGreaterThanOrEqual(3);
    for (const e of page.items) {
      const text = translate(e.message, textParams(e.params));
      expect(text, e.message).not.toMatch(/⟦|^audit\./);
    }
    const accounts = await cuadra.accounts.list(ws.id, { includeArchived: true });
    // Con «Esconder montos» el formato de la pantalla tapa; el archivo que se entrega, no.
    const screen = { ...ctx, formatMoney: () => 'RD$••••' };
    const sheet = historySheet(page.items, { accounts, currency: ws.currency, amountHeader: 'Monto', change: { ...screen, fields: [] }, emptyValue: 'vacío' }, exportTranslate(translate));
    const csv = sheetsToCsv([sheet]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('1234.56');
    expect(csv).toContain('Monto: RD$1,234.56 → RD$2,000.00');
    expect(csv).not.toContain('amount_minor');
    // La acción se dice como en pantalla: crear una cuenta no es «Anotado».
    expect(csv).toContain('Creación');
    expect(csv).not.toContain('accountId');
    expect(csv).toContain('Motivo de anulación: vacío → Registrado dos veces');
    expect(csv).not.toMatch(/,-?\d+\.\d{3,}/);
    const edit = page.items.find((e) => e.action === 'edit')!;
    const lines = changeLines(edit, { ...ctx, fields: [] });
    expect(lines[0]).toMatchObject({ label: 'Monto', old: 'RD$1,234.56', new: 'RD$2,000.00' });
  });
});

describe('lo de Por venir', () => {
  it('fijos, suscripciones, topes, apartados y repartos se leen con palabras y abren su ficha', async () => {
    h = await createTestCuadra();
    const { cuadra } = h;
    const { value: ws } = await cuadra.workspaces.create({ name: 'Casa' });
    const { value: bank } = await cuadra.accounts.create({ workspaceId: ws.id, name: 'Banco', type: 'bank', opening: { direction: 'in', amountMinor: 5_000_000, date: '2026-01-01' } });
    const { value: field } = await cuadra.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Comida', appliesTo: 'out' }] });
    const rule = { freq: 'month' as const, every: 1, days: [5], startDate: '2026-05-01' };
    const { value: rent } = await cuadra.schedules.create({ workspaceId: ws.id, kind: 'expense', accountId: bank.id, amountMinor: 1_800_000, description: 'Alquiler', rule });
    await cuadra.schedules.update(rent.id, { rule: { days: [15] }, amountMinor: 1_900_000, mode: 'auto', amountIsEstimate: false });
    await cuadra.schedules.skip(rent.id, '2026-05-15');
    await cuadra.schedules.pause(rent.id);
    await cuadra.schedules.resume(rent.id);
    await cuadra.schedules.end(rent.id);
    await cuadra.schedules.reopen(rent.id);
    const { value: sub } = await cuadra.subscriptions.create({ workspaceId: ws.id, accountId: bank.id, amountMinor: 79_500, description: 'Netflix', rule });
    await cuadra.subscriptions.setTrial(sub.scheduleId, '2026-07-05');
    await cuadra.subscriptions.cancel(sub.scheduleId);
    const { value: goal } = await cuadra.goals.create({ workspaceId: ws.id, accountId: bank.id, name: 'Viaje', targetMinor: 900_000 });
    await cuadra.goals.update(goal.id, { targetMinor: 1_000_000, targetDate: '2026-12-01' });
    await cuadra.budgets.set(ws.id, { optionId: field.options[0]!.id, direction: 'out', amountMinor: 500_000, fromMonth: '2026-06' });
    await cuadra.allocation.apply(ws.id, { fromAccountId: bank.id, goals: [{ goalId: goal.id, amountMinor: 100_000 }], savings: [] });

    const { items } = await cuadra.audit.list(ws.id, {});
    const about = items.filter((e) => ['schedule', 'goal', 'budget'].includes(e.entityType ?? ''));
    expect(new Set(about.map((e) => e.entityType))).toEqual(new Set(['schedule', 'goal', 'budget']));
    for (const e of about) {
      const lines = changeLines(e, { ...ctx, formatDate: (d) => `el ${Number(d.slice(8))}` });
      const all = [translate(e.message, textParams(e.params)), ...lines.flatMap((l) => [l.label, l.old ?? '', l.new ?? ''])].join(' | ');
      expect(all, e.message).not.toMatch(/⟦|audit\.|auditlog\.|\b[a-z]+_[a-z_]+\b|[0-9a-f]{8}-|\d{4}-\d{2}-\d{2}|\{|undefined/);
      expect(translate(`auditlog.${actionLabelKey(e)}`), e.action).not.toMatch(/⟦|auditlog/);
      if (e.entityType !== 'budget' && e.entityId !== null) expect(entryTarget(e, ws.id)?.to).toMatch(/\/(fijos|apartados)\//);
    }
    const edit = about.find((e) => e.message === 'audit.schedule.edit')!;
    expect(changeLines(edit, ctx)).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Cuándo', old: 'Cada día 5', new: 'Cada día 15' })]));
  });
});

describe('rótulos del historial', () => {
  it('«Anotado» solo para movimientos; otras creaciones son «Creación»', () => {
    expect(actionLabelKey({ action: 'create', entityType: 'transaction' })).toBe('action.create');
    expect(actionLabelKey({ action: 'create', entityType: 'view' })).toBe('action.created');
    expect(actionLabelKey({ action: 'create', entityType: 'account' })).toBe('action.created');
    expect(actionLabelKey({ action: 'edit', entityType: 'view' })).toBe('action.edit');
  });

  it('cabecera de día: Hoy, Ayer o el día de la semana sin repetir el número', () => {
    expect(dayHeading('2026-11-27', '2026-11-27')).toBe('Hoy');
    expect(dayHeading('2026-11-26', '2026-11-27')).toBe('Ayer');
    expect(dayHeading('2026-11-25', '2026-11-27')).toBe('miércoles');
  });
});
