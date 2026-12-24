// Lo que los datos de ejemplo ponen encima del libro (demo/extras.ts), con los servicios de siempre: ficha de
// contactos y datos fiscales antes de anotar; después, facturas, cuentas compartidas, la conciliación a medias,
// apartados, asientos, lo ya presentado y el mes cerrado. Cada cosa queda fechada el día que le toca.
import { addDays, monthKey } from '../dates';
import { type DemoCount, type DemoFiscal, type DemoInvoice, type DemoPlan, type DemoStatement } from '../demo/plan';
import { DomainError } from '../errors';
import { chainHash, chainHead } from '../integrity/seal';
import { runSeries, type SqlStep, type SqlValue } from '../ports';
import { multiInsertSteps, recordValues, toJson, type AuditChangeRecord, type AuditLogRecord } from '../sql/rows';
import type { Id, IsoDate, Minor, Tax } from '../types';
import type { CoreDeps } from '../uow';
import { createAttentionService } from './attention';
import { createBooksService } from './books';
import { createCashService } from './cash';
import { createClosingsService } from './closings';
import { loadContact } from './contact-store';
import { patchContact } from './contacts';
import { lookup, taxOn, toValues, type Keys } from './demo-keys';
import { createDebtsService } from './debts';
import { createFieldsService } from './fields';
import { createFiscalService } from './fiscal';
import { availableToday, createGoalsService } from './goals';
import { createInvoicesService } from './invoices';
import { createQueriesService } from './queries';
import { createReconciliationService } from './reconciliation';
import { createReportsService } from './reports';
import { createSettingsService } from './settings';
import { createShareService } from './share';
import { createSignalsService } from './signals';
import { createTaxesService } from './taxes';
import { createTransactionsService } from './transactions';
import { cleanDetails, createVouchersService } from './vouchers';

/** El reloj guionizado del sembrado: cada cosa queda fechada el día en que ocurre en el plan. */
export interface ScriptTime {
  at(date: IsoDate, minutes: number): void;
}

export interface ExtrasContext {
  deps: CoreDeps;
  clock: ScriptTime;
  plan: DemoPlan;
  keys: Keys;
  workspaceId: Id;
  /** Se llama tras cada cosa guardada; `units` es la misma cuenta que `extraUnits`. */
  step(units: number): void;
}

/** Cuántos pasos de progreso son. */
export const extraUnits = (p: DemoPlan): number =>
  p.invoices.length + p.counts.length + p.statements.length + p.goals.length + p.shares.length + p.adjustments.length + (p.fiscal?.filings.length ?? 0) + (p.closing === null ? 0 : 1);

/** Antes de anotar: impuestos, fichas de contacto y datos fiscales. Devuelve los impuestos del espacio. */
export async function seedProfileData({ deps, clock, plan, keys, workspaceId }: ExtrasContext): Promise<Tax[]> {
  clock.at(plan.start, -3 * 60);
  if (plan.contacts.length > 0) {
    await deps.driver.transaction(async (tx) => {
      let head = await chainHead(tx, workspaceId);
      const now = deps.clock.now().toISOString();
      const auditLogRows: SqlValue[][] = [];
      const auditChangeRows: SqlValue[][] = [];
      const auditChainRows: SqlValue[][] = [];
      const noop = () => undefined;
      const uowLike = {
        tx,
        clock: deps.clock,
        ids: deps.ids,
        audit: deps.audit,
        setWorkspaceId: noop,
        touch: noop,
        warn: noop,
        fact: noop,
      };
      for (const c of plan.contacts) {
        const id = lookup(keys.options, `${c.field}.${c.key}`, 'option');
        const current = await loadContact(tx, id);
        if (current === null) throw new DomainError('not_found', { entity: 'contact', id });
        const changes = await patchContact(uowLike, current, {
          ...(c.taxId === undefined ? {} : { taxId: c.taxId }),
          ...(c.creditDays === undefined ? {} : { creditDays: c.creditDays }),
          ...(c.phone === undefined ? {} : { phone: c.phone }),
        });
        if (changes.length === 0) continue;
        const actionId = deps.ids.next();
        const auditRecord: AuditLogRecord = {
          id: actionId,
          workspace_id: workspaceId,
          at: now,
          action: 'edit',
          entity_type: 'option',
          entity_id: current.id,
          account_id: null,
          batch_id: null,
          message: 'audit.contact.edit',
          params: toJson({ name: current.name }),
          meta: null,
        };
        const changeRecords: AuditChangeRecord[] = changes.map((ch, ord) => ({
          action_id: actionId,
          ord,
          entity_id: ch.entityId ?? null,
          path: ch.path,
          old_value: ch.old === undefined ? null : toJson(ch.old),
          new_value: ch.new === undefined ? null : toJson(ch.new),
        }));
        auditLogRows.push(recordValues('audit_log', auditRecord));
        for (const cr of changeRecords) auditChangeRows.push(recordValues('audit_log_changes', cr));
        const pos = (head?.pos ?? 0) + 1;
        const prevHash = head?.hash ?? '';
        const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, changeRecords, []);
        auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
        head = { pos, hash };
      }
      if (auditLogRows.length > 0) {
        await runSeries(tx, [
          ...multiInsertSteps('audit_log', auditLogRows, 200),
          ...multiInsertSteps('audit_log_changes', auditChangeRows, 200),
          ...multiInsertSteps('audit_chain', auditChainRows, 200),
        ]);
      }
    });
    deps.events.emit({ workspaceId, tables: ['contacts', 'audit_log'], reason: 'contacts.update' });
  }
  const f = plan.fiscal;
  if (f === null) return [];
  const taxes = createTaxesService(deps);
  await taxes.enable(workspaceId);
  await createSettingsService(deps).setWs(workspaceId, 'invoices.issuer', f.issuer);
  const fiscal = fiscalService(deps);
  await fiscal.saveProfile(workspaceId, {
    legalName: f.legalName,
    taxId: { kind: 'rnc', value: f.taxId },
    person: 'company',
    regime: 'ordinary',
    size: 'small',
    fiscalYearEnd: '12-31',
    billing: 'paper',
    hasEmployees: true,
    soleProprietor: false,
    vatPayer: true,
    commercialActivity: true,
    paysAbroad: false,
    since: f.since,
    sells: 'services',
  });
  for (const s of f.sequences) await fiscal.addSequence(workspaceId, s);
  return taxes.list(workspaceId, { includeInactive: true });
}

function fiscalService(deps: CoreDeps) {
  const transactions = createTransactionsService(deps);
  return createFiscalService(deps, transactions, createVouchersService(deps, transactions));
}

/** Un conteo de caja, en su sitio: después de lo anotado hasta ese día. Devuelve los movimientos que creó. */
export async function seedCount({ deps, clock, keys, step }: ExtrasContext, c: DemoCount): Promise<number> {
  const cash = createCashService(deps);
  const accountId = lookup(keys.accounts, c.account, 'account');
  clock.at(c.date, 10 * 60);
  const { expectedMinor } = await cash.expected(accountId);
  const done = await cash.count({ accountId, countedMinor: expectedMinor + c.differenceMinor, note: c.note, ...(c.differenceMinor === 0 ? {} : { adjustment: {} }) });
  step(1);
  return done.movementIds.length;
}

/** Facturas en el orden en que pasaron las cosas, para que los números y los comprobantes salgan seguidos. */
export async function seedInvoices(ctx: ExtrasContext, taxes: readonly Tax[]): Promise<number> {
  const { deps, clock, plan, keys, workspaceId, step } = ctx;
  if (plan.invoices.length === 0) return 0;
  const invoices = createInvoicesService(deps);
  const contactNames = new Map(
    (
      await deps.driver.all<{ id: Id; label: string }>(
        "SELECT o.id, o.label FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? AND f.role = 'contact'",
        [workspaceId],
      )
    ).map((r) => [r.id, r.label]),
  );
  const ids = new Map<string, Id>();
  const events: Array<{ date: IsoDate; order: number; run: () => Promise<void> }> = [];
  let movements = 0;
  const idOf = (i: DemoInvoice) => lookup(Object.fromEntries(ids), i.key, 'invoice');
  plan.invoices.forEach((i, order) => {
    const contactId = lookup(keys.options, `${i.client.field}.${i.client.key}`, 'option');
    events.push({
      date: i.date,
      order,
      run: async () => {
        const draft =
          i.fromQuote === undefined
            ? await invoices.create({
                workspaceId,
                kind: i.kind,
                contactId,
                issueDate: i.date,
                categoryOptionId: lookup(keys.options, `categoria.${i.category}`, 'option'),
                lines: i.lines.map((l) => ({
                  description: l.description,
                  unitPriceMinor: l.unitPriceMinor,
                  taxId: taxOn(taxes, l.tax, i.date),
                  ...(l.quantityMilli === undefined ? {} : { quantityMilli: l.quantityMilli }),
                  ...(l.discountBp === undefined ? {} : { discountBp: l.discountBp }),
                })),
              })
            : await invoices.fromQuote(lookup(Object.fromEntries(ids), i.fromQuote, 'invoice'));
        ids.set(i.key, draft.value.id);
        if (i.issue) await invoices.issue(draft.value.id);
        step(1);
      },
    });
    for (const c of i.collections) {
      events.push({
        date: c.date,
        order,
        run: async () => {
          const who = contactNames.get(contactId) ?? '';
          await invoices.collect(idOf(i), {
            accountId: lookup(keys.accounts, c.account, 'account'),
            date: c.date,
            description: `Cobro de factura — ${who}`,
            values: toValues(keys, { metodo_pago: 'transferencia', itbis: i.lines.some((l) => l.tax === 'exento') ? 'exento' : 'gravado_18' }),
            ...(c.amountMinor === undefined ? {} : { amountMinor: c.amountMinor }),
            ...(c.withhold === undefined ? {} : { withhold: c.withhold.map((code) => taxOn(taxes, code, c.date)) }),
          });
          movements += 1;
        },
      });
    }
    const voided = i.void;
    if (voided !== undefined) events.push({ date: voided.date, order, run: async () => void (await invoices.void(idOf(i), { reason: voided.reason, code: voided.code })) });
  });
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order));
  for (const [n, e] of events.entries()) {
    clock.at(e.date, 2 * 60 + (n % 60));
    await e.run();
  }
  return movements;
}

/** Cuentas compartidas: cada persona queda en el campo de contacto, como en las deudas. */
export async function seedShares({ deps, clock, plan, keys, workspaceId, step }: ExtrasContext): Promise<number> {
  if (plan.shares.length === 0) return 0;
  const fields = createFieldsService(deps);
  const share = createShareService(deps);
  const debts = createDebtsService(deps);
  const contact = (await fields.list(workspaceId)).find((f) => f.role === 'contact');
  if (contact === undefined) throw new DomainError('not_found', { entity: 'field', role: 'contact' });
  const people = new Map(contact.options.map((o) => [o.label, o.id]));
  const personOf = async (name: string): Promise<Id> => {
    let id = people.get(name);
    if (id === undefined) people.set(name, (id = (await fields.addOption(contact.id, { label: name })).value.id));
    return id;
  };
  let movements = 0;
  for (const s of plan.shares) {
    clock.at(s.date, 8 * 60);
    const category = lookup(keys.options, `categoria.${s.category}`, 'option');
    const common = { workspaceId, amountMinor: s.amountMinor, date: s.date, description: s.description };
    if (s.paidBy !== undefined) {
      await share.split({ ...common, paidBy: { contactId: await personOf(s.paidBy) }, mineMinor: s.mineMinor, categoryOptionId: category });
      step(1);
      continue;
    }
    const others: Array<{ contactId: Id; amountMinor: Minor }> = [];
    for (const o of s.others ?? []) others.push({ contactId: await personOf(o.person), amountMinor: o.amountMinor });
    const made = await share.split({
      ...common,
      paidBy: 'me',
      accountId: lookup(keys.accounts, s.account ?? '', 'account'),
      values: toValues(keys, { categoria: s.category }),
      others,
    });
    movements += made.value.movements.length;
    for (const [i, o] of (s.others ?? []).entries()) {
      if (o.paidBack === undefined) continue;
      const debt = made.value.debts.find((d) => d.contactId === others[i]!.contactId);
      if (debt === undefined) throw new DomainError('not_found', { entity: 'debt', person: o.person });
      clock.at(o.paidBack.date, 9 * 60);
      await debts.addPayment(debt.id, { accountId: lookup(keys.accounts, o.paidBack.account, 'account'), amountMinor: o.amountMinor, date: o.paidBack.date });
      movements += 1;
    }
    step(1);
  }
  return movements;
}

/** El estado del banco del mes en curso, con dos de cada tres movimientos del libro y lo que solo trae el banco. */
export async function seedStatement(ctx: ExtrasContext, s: DemoStatement, openingMinor: Minor): Promise<void> {
  const { deps, clock, plan, keys, step } = ctx;
  const accountId = lookup(keys.accounts, s.account, 'account');
  const from = `${plan.anchor.slice(0, 8)}01`;
  const page = await createQueriesService(deps).listTransactions(ctx.workspaceId, { filter: { accountIds: [accountId], period: { from, to: plan.anchor } }, limit: 500 });
  const lines = [...page.items]
    .filter((t) => t.status === 'active')
    .reverse()
    .filter((_, i) => i % 3 !== 2)
    .map((t) => ({ date: t.date, description: t.description, amountMinor: t.direction === 'in' ? t.amountMinor : -t.amountMinor }));
  lines.push(...s.bankOnly.map((l) => ({ ...l, date: plan.anchor })));
  const money = (minor: Minor) => `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
  const text = [
    'Fecha,Descripción,Débito,Crédito',
    ...lines.map((l) => [l.date, l.description.replace(/[",\n]/g, ' '), l.amountMinor < 0 ? money(-l.amountMinor) : '', l.amountMinor > 0 ? money(l.amountMinor) : ''].join(',')),
  ].join('\n');
  clock.at(plan.anchor, -90);
  await createReconciliationService(deps).start(
    {
      accountId,
      source: { kind: 'text', text },
      openingMinor,
      closingMinor: lines.reduce((n, l) => n + l.amountMinor, openingMinor),
      throughDate: plan.anchor,
    },
    { propose: false },
  );
  step(1);
}

/**
 * El tipo de gasto del 606, solo en las compras que tienen comprobante: puesto por categoría, todo gasto de esa
 * categoría sin NCF saldría como un dato por arreglar. Se aplica en una sola transacción, con la misma validación
 * (`cleanDetails`), los mismos cambios y la misma cadena real del historial que `vouchers.update`.
 */
async function seedExpenseTypes(deps: CoreDeps, f: DemoFiscal, anchor: IsoDate, keys: Keys, workspaceId: Id): Promise<void> {
  const byContact = new Map(f.expenseTypes.byContact.map((c) => [lookup(keys.options, `${c.field}.${c.key}`, 'option'), c.type]));
  const lastMonth = monthKey(anchor);
  await deps.driver.transaction(async (tx) => {
    const rows = await tx.all<{ id: Id; number: string; contact_option_id: Id | null }>(
      `SELECT id, number, contact_option_id FROM vouchers
       WHERE workspace_id = ? AND side = 'received' AND voided_at IS NULL
         AND number IS NOT NULL AND purchase_type IS NULL
         AND report_month >= ? AND report_month <= ?
       ORDER BY report_month, doc_date, number, id`,
      [workspaceId, f.since, lastMonth],
    );
    if (rows.length === 0) return;
    let head = await chainHead(tx, workspaceId);
    const now = deps.clock.now().toISOString();
    const updateSteps: SqlStep[] = [];
    const auditLogRows: SqlValue[][] = [];
    const auditChangeRows: SqlValue[][] = [];
    const auditChainRows: SqlValue[][] = [];
    for (const v of rows) {
      const purchaseType = (v.contact_option_id === null ? undefined : byContact.get(v.contact_option_id)) ?? f.expenseTypes.usual;
      cleanDetails({ purchaseType });
      updateSteps.push({ sql: 'UPDATE vouchers SET purchase_type = ?, updated_at = ? WHERE id = ?', params: [purchaseType, now, v.id] });
      const actionId = deps.ids.next();
      const auditRecord: AuditLogRecord = {
        id: actionId,
        workspace_id: workspaceId,
        at: now,
        action: 'edit',
        entity_type: 'voucher',
        entity_id: v.id,
        account_id: null,
        batch_id: null,
        message: 'audit.voucher.edit',
        params: toJson({ number: v.number }),
        meta: null,
      };
      const changeRecord: AuditChangeRecord = {
        action_id: actionId,
        ord: 0,
        entity_id: v.id,
        path: 'purchase_type',
        old_value: 'null',
        new_value: toJson(purchaseType),
      };
      auditLogRows.push(recordValues('audit_log', auditRecord));
      auditChangeRows.push(recordValues('audit_log_changes', changeRecord));
      const pos = (head?.pos ?? 0) + 1;
      const prevHash = head?.hash ?? '';
      const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, [changeRecord], []);
      auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
      head = { pos, hash };
    }
    const allSteps: SqlStep[] = [
      ...updateSteps,
      ...multiInsertSteps('audit_log', auditLogRows, 200),
      ...multiInsertSteps('audit_log_changes', auditChangeRows, 200),
      ...multiInsertSteps('audit_chain', auditChainRows, 200),
    ];
    for (let at = 0; at < allSteps.length; at += 50) await runSeries(tx, allSteps.slice(at, at + 50));
  });
  deps.events.emit({ workspaceId, tables: ['vouchers', 'audit_log'], reason: 'vouchers.update' });
}

/** Apartados, asientos, lo presentado y el mes cerrado: en ese orden, que el cierre va al final. */
export async function seedClosing({ deps, clock, plan, keys, workspaceId, step }: ExtrasContext): Promise<void> {
  const goals = createGoalsService(deps);
  for (const g of plan.goals) {
    const first = g.moves[0]?.date ?? plan.anchor;
    clock.at(first, 6 * 60);
    const made = await goals.create({
      workspaceId,
      accountId: lookup(keys.accounts, g.account, 'account'),
      name: g.name,
      targetMinor: g.targetMinor,
      ...(g.targetDate === undefined ? {} : { targetDate: g.targetDate }),
    });
    for (const m of g.moves) {
      clock.at(m.date, 7 * 60);
      // No se aparta más de lo que había ese día: según cuándo se carguen los ejemplos, la cuenta puede venir corta.
      const amountMinor = Math.min(m.amountMinor, await availableToday(deps.driver, made.value.accountId, deps.clock.today()));
      if (amountMinor > 0) await goals.put(made.value.id, { ...m, amountMinor });
    }
    step(1);
  }
  if (plan.adjustments.length > 0) {
    const books = createBooksService(deps, createReportsService(deps));
    const { accounts } = await books.catalog(workspaceId);
    const ledger = (systemKey: string): Id => {
      const found = accounts.find((a) => a.systemKey === systemKey);
      if (found === undefined) throw new DomainError('not_found', { entity: 'ledger_account', systemKey });
      return found.id;
    };
    for (const j of plan.adjustments) {
      clock.at(j.date, 8 * 60);
      await books.adjust({
        workspaceId,
        date: j.date,
        memo: j.memo,
        lines: [
          { ledgerAccountId: ledger(j.debit), debitMinor: j.amountMinor },
          { ledgerAccountId: ledger(j.credit), creditMinor: j.amountMinor },
        ],
      });
      step(1);
    }
  }
  if (plan.fiscal !== null) {
    await seedExpenseTypes(deps, plan.fiscal, plan.anchor, keys, workspaceId);
    const fiscal = fiscalService(deps);
    for (const f of plan.fiscal.filings) {
      clock.at(f.filedAt, 5 * 60);
      await fiscal.file(workspaceId, f);
      step(1);
    }
  }
  if (plan.closing !== null) {
    clock.at(addDays(plan.anchor, 0), -60);
    await createClosingsService(deps, createAttentionService(deps, createSignalsService(deps))).close(workspaceId, plan.closing);
    step(1);
  }
}
