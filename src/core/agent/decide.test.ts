import { describe, expect, it } from 'vitest';
import { composeKit, JPG, type ComposeKit, type Operation } from '../compose.testkit';
import type { AuditEntry } from '../types';
import { INVERSES } from '../undo';
import { decide, usualLimit, type Level, type Permit, type Rehearsal, type Verdict, type Why } from './decide';

const permit = (level: Level, more: Partial<Permit> = {}): Permit => ({ level, changesLeft: 50, voidsLeft: 10, maxMinor: 100_000_00, ...more });
const list = (optionId: string) => ({ type: 'list' as const, optionId });

async function written(k: ComposeKit, operation: Operation): Promise<Rehearsal> {
  const out = await k.cuadra.compose(null, (c) => operation(c, k), { workspaceId: k.ws, mode: 'rehearse' });
  if (out.status === 'already') throw new Error('no era un ensayo');
  return out;
}
/** Lo que no se puede escribir aquí sin montar media app: la frase sola, como quedaría en el historial. */
const said = (message: string): Rehearsal => ({
  entries: [{ id: 'a1', workspaceId: 'w', at: '2026-06-30T12:00:00.000Z', action: 'edit', entityType: 'workspace', entityId: 'x', accountId: null, batchId: null, message, params: null, changes: [] } satisfies AuditEntry],
  warnings: [],
  movements: [],
  born: new Set(),
  automatic: new Set(),
});

const expense = (c: Pick<Parameters<Operation>[0], 'transactions'>, k: ComposeKit, amountMinor = 25_000, description = 'Café molido') =>
  c.transactions.create({ accountId: k.acc['caja']!, kind: 'expense', amountMinor, date: '2026-06-20', description, values: { [k.categoryField]: list(k.cat['mercancia']!) } });
/** Un gasto que ya estaba antes del ensayo. */
const old = async (k: ComposeKit) => (await expense(k.cuadra, k, 40_000, 'Fundas plásticas')).value.id;

type Go = Verdict['go'];
/** Por permiso: leer, proponer, anotar, editar, asistente. */
type Row = [name: string, go: [Go, Go, Go, Go, Go], why: Why | null, operation: (k: ComposeKit) => Promise<Operation> | Operation];
const E = 'enter';
const C = 'card';
const S = 'screen';
const N = 'no';
const LEVELS: readonly Level[] = ['read', 'propose', 'record', 'edit', 'assistant'];

const ROWS: readonly Row[] = [
  // ── ASISTENTE.md 3.1, fila 1: nuevo y sin dinero ──
  ['crear un cliente', [N, C, E, E, E], null, () => (c, k) => c.contacts.create({ workspaceId: k.ws, name: 'Colmado Rosa' })],
  ['crear una categoría', [N, C, E, E, E], null, () => (c, k) => c.fields.addOption(k.categoryField, { label: 'Jardinería', appliesTo: 'out' })],
  ['guardar una vista', [N, C, E, E, E], null, () => (c, k) => c.views.save({ workspaceId: k.ws, name: 'Mis gastos', recipe: { v: 1, kind: 'filter', filter: { kinds: ['expense'] } } })],
  // ── fila 2: mueve dinero, cambia algo que ya estaba o toca muchas cosas ──
  ['anotar un gasto', [N, C, E, E, C], null, () => (c, k) => expense(c, k)],
  ['anotar una transferencia', [N, C, E, E, C], null, () => (c, k) => c.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: k.acc['caja']!, amountMinor: 500_000, date: '2026-06-20', description: 'Para la caja' })],
  ['una compra en dos partes', [N, C, E, E, C], null, () => (c, k) => c.transactions.createSplit({
    accountId: k.acc['banco']!, kind: 'expense', amountMinor: 450_000, date: '2026-06-21', description: 'Supermercado',
    parts: [{ amountMinor: 300_000, values: { [k.categoryField]: list(k.cat['mercancia']!) } }, { amountMinor: 150_000, values: { [k.categoryField]: list(k.cat['electricidad']!) } }],
  })],
  ['un abono', [N, C, E, E, C], null, () => (c, k) => c.debts.addPayment(k.debt, { accountId: k.acc['banco']!, amountMinor: 100_000, date: '2026-06-22' })],
  ['fiado nuevo', [N, C, E, E, C], null, () => (c, k) => c.debts.chargeContact({ workspaceId: k.ws, side: 'owed', contactId: k.friend, amountMinor: 75_000, date: '2026-06-22' })],
  ['anular', [N, C, C, E, C], 'changes_existing', async (k) => { const id = await old(k); return (c) => c.transactions.void(id); }],
  ['cambiar la categoría', [N, C, C, E, C], 'changes_existing', async (k) => { const id = await old(k); return (c) => c.transactions.update(id, { values: { [k.categoryField]: list(k.cat['electricidad']!) } }); }],
  ['cambiar la nota', [N, C, C, E, C], 'changes_existing', async (k) => { const id = await old(k); return (c) => c.transactions.update(id, { notes: 'con recibo' }); }],
  ['un fijo', [N, C, C, E, C], 'changes_existing', () => (c, k) => c.schedules.create({ workspaceId: k.ws, kind: 'expense', accountId: k.acc['banco']!, amountMinor: 200_000, description: 'Internet', rule: { freq: 'month', every: 1, days: [15], startDate: '2026-07-15' } })],
  ['un presupuesto', [N, C, C, E, C], 'changes_existing', () => (c, k) => c.budgets.set(k.ws, { optionId: k.cat['mercancia']!, direction: 'out', amountMinor: 3_000_000 })],
  ['cambiar una nota de alguien', [N, C, C, E, C], 'changes_existing', () => (c, k) => c.contacts.update(k.supplier, { notes: 'Se le retiene el 30 %' })],
  // ── Siempre propuesta ──
  ['cambiar un teléfono', [N, C, C, C, C], 'identity', () => (c, k) => c.contacts.update(k.supplier, { phone: '809-555-0142' })],
  ['cambiar un correo', [N, C, C, C, C], 'identity', () => (c, k) => c.contacts.update(k.supplier, { email: 'ventas@ejemplo.do' })],
  ['ponerle RNC a quien ya estaba', [N, C, C, C, C], 'identity', () => (c, k) => c.contacts.update(k.friend, { taxId: '999000012' }, { acceptTaxId: true })],
  ['cambiar el límite de crédito', [N, C, C, C, C], 'identity', () => (c, k) => c.contacts.update(k.supplier, { creditLimitMinor: 5_000_000 })],
  ['perdonar una deuda', [N, C, C, C, C], 'no_money_settle', () => (c, k) => c.debts.settle(k.debt, 'forgiven')],
  ['saldo inicial de una cuenta', [N, C, C, C, C], 'opening', () => (c, k) => c.transactions.setOpening(k.acc['banco']!, { amountMinor: 40_000_000, direction: 'in', date: '2026-01-01' })],
  ['cuenta nueva con saldo', [N, C, C, C, C], 'opening', () => (c, k) => c.accounts.create({ workspaceId: k.ws, name: 'Cooperativa', type: 'bank', opening: { amountMinor: 1_000_000, direction: 'in', date: '2026-06-01' } })],
  ['más de veinte cosas', [N, C, C, C, C], 'too_many', () => async (c, k) => { for (let i = 0; i < 21; i++) await expense(c, k, 1_000 + i, `Compra ${i}`); }],
  ['adjuntar un archivo', [N, C, C, C, C], 'from_file', async (k) => { const id = await old(k); return (c) => c.attachments.add(id, [{ name: 'recibo.jpg', bytes: JPG(7) }]); }],
  ['el mismo gasto dos veces', [N, C, C, C, C], 'doubt', () => async (c, k) => { await expense(c, k); await expense(c, k); }],
  // ── fila 3: líneas de un documento ──
  ['anotar una línea del banco', [N, S, S, S, S], 'document_lines', () => (c, k) => c.reconciliation.record(k.statement, [{ lineId: k.line, as: 'movement', values: { [k.categoryField]: list(k.cat['electricidad']!) } }])],
  // ── fila 4: sin vuelta, DGII o terceros ──
  ['cerrar un mes', [N, S, S, S, S], 'person_only', () => (c, k) => c.closings.close(k.ws, { throughDate: '2026-05-31' })],
  ['archivar una cuenta', [N, S, S, S, S], 'person_only', () => (c, k) => c.accounts.archive(k.acc['caja']!)],
  ['juntar dos personas', [N, S, S, S, S], 'person_only', () => (c, k) => c.fields.mergeOptions(k.friend, k.supplier)],
];

const SAID: ReadonlyArray<[message: string, go: Go]> = [
  // fila 4: lo que se abre en su pantalla
  ['audit.invoice.issue', S], ['audit.invoice.void', S], ['audit.closing.reopen', S], ['audit.statement.done', S], ['audit.fiscal.profile', S], ['audit.fiscal.sequence', S], ['audit.tax.rate', S], ['audit.filing.file', S], ['audit.voucher.void', S], ['audit.option.merge', S], ['audit.workspace.archive', S],
  // fila 5: lo que no se ofrece nunca
  ['connections.audit.granted', N], ['connections.audit.added', N], ['audit.backup.restore', N], ['audit.workspace.purge', N], ['audit.demo.seed', N], ['audit.integrity.start', N],
];

describe('decidir', () => {
  it.each(ROWS)('%s', async (_name, expected, why, operation) => {
    const k = await composeKit();
    const r = await written(k, await operation(k));
    const got = LEVELS.map((level) => decide(permit(level), r));
    expect(got.map((v) => v.go)).toEqual(expected);
    // El motivo que la fila dice, en el permiso más alto que no lo deja entrar.
    if (why !== null) expect(got[3]!.go === 'enter' ? got[2]!.why : got[3]!.why).toContain(why);
  });

  it.each(SAID)('%s', (message, go) => {
    for (const level of LEVELS) expect(decide(permit(level), said(message)).go).toBe(level === 'read' ? N : go);
  });

  it('una frase que no conoce espera en una tarjeta', () => {
    for (const level of ['propose', 'record', 'edit', 'assistant'] as const) expect(decide(permit(level), said('audit.cosa.nueva')).go).toBe(C);
  });

  it('sin nada escrito no hay nada que decidir', () => {
    expect(decide(permit('edit'), { entries: [], warnings: [], movements: [], born: new Set(), automatic: new Set() })).toMatchObject({ go: 'no', why: ['nothing'] });
  });

  it('el asistente: más de cinco cosas, o con un documento en la conversación, van a tarjeta', async () => {
    const k = await composeKit();
    const six = await written(k, async (c) => { for (let i = 0; i < 6; i++) await c.contacts.create({ workspaceId: k.ws, name: `Cliente ${i} de prueba` }); });
    expect(decide(permit('assistant'), six)).toMatchObject({ go: 'card', why: ['too_many'] });
    expect(decide(permit('record'), six).go).toBe('enter');
    const one = await written(k, (c) => c.contacts.create({ workspaceId: k.ws, name: 'Panadería Sol' }));
    expect(decide(permit('assistant', { afterDocument: true }), one)).toMatchObject({ go: 'card', why: ['after_document'] });
  });

  it('lo que no se supo y lo que llega con un archivo frenan', async () => {
    const k = await composeKit();
    const r = await written(k, (c) => expense(c, k));
    expect(decide(permit('edit', { unsure: true }), r)).toMatchObject({ go: 'card', why: ['doubt'] });
    expect(decide(permit('edit', { fromFile: true }), r)).toMatchObject({ go: 'card', why: ['from_file'] });
    expect(decide(permit('edit', { unsure: false, fromFile: false }), r).go).toBe('enter');
  });

  it('topes: lo que se pasa queda en propuesta', async () => {
    const k = await composeKit();
    const id = await old(k);
    const two = await written(k, async (c) => { await expense(c, k, 1_000, 'Uno'); await expense(c, k, 2_000, 'Dos'); });
    const voided = await written(k, (c) => c.transactions.void(id));
    const transfer = await written(k, (c) => c.transactions.createTransfer({ fromAccountId: k.acc['banco']!, toAccountId: k.acc['caja']!, amountMinor: 200_000_00, date: '2026-06-20', description: 'Grande' }));
    expect(decide(permit('record', { changesLeft: 1 }), two)).toMatchObject({ go: 'card', why: ['hour_limit'], changes: 2 });
    expect(decide(permit('record', { changesLeft: 2 }), two).go).toBe('enter');
    expect(decide(permit('edit', { voidsLeft: 0 }), voided)).toMatchObject({ go: 'card', why: ['void_limit'], voids: 1 });
    // Una transferencia es una cosa.
    expect(decide(permit('record'), transfer)).toMatchObject({ go: 'card', why: ['amount_limit'], changes: 1 });
    expect(decide(permit('edit', { maxMinor: null }), two)).toMatchObject({ go: 'card', why: ['no_amount_limit'] });
    const person = await written(k, (c) => c.contacts.create({ workspaceId: k.ws, name: 'Sin dinero' }));
    expect(decide(permit('record', { maxMinor: null }), person).go).toBe('enter');
  });

  const BIG = 200_000_00;
  const rule = { freq: 'month' as const, every: 1, days: [15], startDate: '2026-07-15' };
  const fixed = (k: ComposeKit, more: object = {}) => ({ workspaceId: k.ws, kind: 'expense' as const, accountId: k.acc['banco']!, amountMinor: 200_000, description: 'Internet', rule, ...more });

  /** Cualquier monto que el ensayo escriba cuenta para el tope, se llame como se llame la llamada y también el de antes. */
  it.each<[string, (k: ComposeKit) => Promise<Operation> | Operation]>([
    ['cambiarle el monto a un fijo', (k) => (c) => c.schedules.update(k.rent, { amountMinor: BIG })],
    ['bajarle el monto a un fijo que era enorme', async (k) => { await k.cuadra.schedules.update(k.rent, { amountMinor: BIG }); return (c) => c.schedules.update(k.rent, { amountMinor: 100 }); }],
    ['un presupuesto', (k) => (c) => c.budgets.set(k.ws, { optionId: k.cat['mercancia']!, direction: 'out', amountMinor: BIG })],
    ['una meta', (k) => (c) => c.goals.create({ workspaceId: k.ws, name: 'Camioneta', accountId: k.acc['banco']!, targetMinor: BIG })],
    ['el límite de crédito de alguien nuevo', (k) => (c) => c.contacts.create({ workspaceId: k.ws, name: 'Colmado Rosa', creditLimitMinor: BIG })],
  ])('el tope también mira %s', async (_name, operation) => {
    const k = await composeKit();
    const r = await written(k, await operation(k));
    expect(decide(permit('edit'), r)).toMatchObject({ go: 'card', why: ['amount_limit'] });
    expect(decide(permit('edit', { maxMinor: BIG }), r).go).toBe('enter');
  });

  /** Un fijo automático es dinero que entra después sin nadie delante. */
  it('un fijo automático va siempre a tarjeta: crearlo, ponerlo, reanudarlo o cambiarle el dinero', async () => {
    const k = await composeKit();
    const auto = (await k.cuadra.schedules.create(fixed(k, { mode: 'auto', description: 'Luz' }))).value.id;
    const card = async (operation: Operation) => expect(decide(permit('edit'), await written(k, operation))).toMatchObject({ go: 'card', why: ['automatic'] });
    const enters = async (operation: Operation) => expect(decide(permit('edit'), await written(k, operation)).go).toBe('enter');

    await card((c) => c.schedules.create(fixed(k, { mode: 'auto' })));
    await card((c) => c.subscriptions.create({ workspaceId: k.ws, accountId: k.acc['banco']!, amountMinor: 50_000, description: 'Música', mode: 'auto', rule }));
    await card((c) => c.schedules.update(k.rent, { mode: 'auto' }));
    await card((c) => c.schedules.update(auto, { amountMinor: 300_000 }));
    await card((c) => c.schedules.update(auto, { rule: { ...rule, days: [20] } }));
    await card((c) => c.schedules.update(auto, { accountId: k.acc['caja']! }));
    await enters((c) => c.schedules.update(auto, { notes: 'con recibo' }));
    await enters((c) => c.schedules.pause(auto));
    await enters((c) => c.schedules.end(auto));
    await k.cuadra.schedules.pause(auto);
    await card((c) => c.schedules.resume(auto));
    await k.cuadra.schedules.end(auto);
    await card((c) => c.schedules.reopen(auto));
    // El manual no: entra como cualquier otro cambio.
    await enters((c) => c.schedules.update(k.rent, { amountMinor: 1_600_000 }));
    await enters((c) => c.schedules.create(fixed(k)));
  });

  it('un arqueo de caja no se retira: con cualquier permiso espera', () => {
    for (const level of ['record', 'edit'] as const) {
      for (const what of ['match', 'count', 'adjusted', 'sold']) expect(decide(permit(level), said(`audit.cash.${what}`))).toMatchObject({ go: 'card', why: expect.arrayContaining(['no_way_back']) });
    }
  });

  it('dar por perdido lo de un san es perdonar', () => {
    for (const level of ['record', 'edit'] as const) expect(decide(permit(level), said('audit.san.write_off'))).toMatchObject({ go: 'card', why: expect.arrayContaining(['no_money_settle']) });
  });

  /**
   * Con Editar, frase por frase de todo lo que Cuadra escribe en el historial: qué entra solo, qué va a tarjeta, qué se
   * hace en su pantalla y qué no se ofrece. Una frase nueva en `INVERSES` sin sitio aquí rompe la prueba.
   */
  const WITH_EDIT: Record<Go, string> = {
    enter: `
      account.create account.edit account.rename account.unarchive allocation.apply attachment.add attachment.remove attachment.restore
      batch.append batch.capture batch.restore batch.void budget.clear budget.clear_goal budget.set budget.set_goal budget.set_many bulk.account
      bulk.date bulk.reclassify bulk.taxes bulk.void card.clear card.terms contact.create contact.edit
      credit.create credit.edit credit.undiscard debt.apply_payment debt.charge debt.create debt.edit debt.link_charge debt.link_payment
      debt.payment debt.reopen debt.void_charge debt.void_payment field.create field.deactivate field.edit field.reactivate field.rename
      goal.close goal.create goal.edit goal.put goal.put_many goal.reopen goal.take invoice.collect invoice.create invoice.edit
      invoice.undiscard option.create option.deactivate option.edit option.reactivate option.rename question.ask question.close
      question.reopen quote.create quote.edit quote.undiscard san.close san.create san.edit san.member san.paid san.put san.receive
      san.reopen san.unpaid schedule.create schedule.edit schedule.end schedule.link schedule.pause schedule.post schedule.post_many
      schedule.reopen schedule.resume schedule.skip schedule.skip_many schedule.unskip share.mine share.theirs split.change split.create
      split.edit split.join split.restore split.split split.void subscription.cancel subscription.create subscription.mark
      subscription.resume subscription.trial subscription.unmark transfer.create transfer.edit transfer.restore transfer.void transferTax
      tx.create tx.edit tx.move tx.restore tx.void tx.void_reason view.create view.duplicate view.edit view.remove view.restore
      voucher.add voucher.edit voucher.link voucher.none voucher.unlink`,
    card: `
      allocation.undo bulk.revert cash.adjusted cash.count cash.match cash.sold contact.retire debt.forgiven debt.paid debt.restore_charge debt.restore_payment
      filing.restore opening.create opening.edit opening.restore opening.void question.answer question.retract san.put_undo san.receive_undo san.write_off
      schedule.auto schedule.undo schedule.undo_create schedule.undo_reopen schedule.undo_resume`,
    screen: `
      account.archive batch.import books.archive books.create books.edit books.entry books.link books.unarchive books.void closing.close
      closing.reopen contact.unmerge credit.discard credit.issue credit.void field.delete filing.file filing.void fiscal.card
      fiscal.category fiscal.profile fiscal.profile_from fiscal.sequence fiscal.sequence_close fiscal.unused import.commit invoice.discard
      invoice.issue invoice.void option.delete option.merge profile.change quote.discard quote.issue quote.void review.apply review.open
      review.reapply review.renew settings signal.review signal.review_note signal.unreview statement.discard statement.done
      statement.group statement.ignore statement.record statement.reopen statement.start statement.takeBack tax.clear_default tax.create
      tax.deactivate tax.edit tax.enable tax.rate tax.reactivate tax.set_default template.apply voucher.void voucher.void_code
      workspace.archive
      workspace.create workspace.edit workspace.import workspace.import_paused workspace.periods workspace.rename workspace.signals
      workspace.unarchive`,
    no: `backup.restore code.issue demo.seed integrity.start workspace.purge`,
  };

  it('con Editar entra lo que está dicho, frase por frase, y ninguna más', () => {
    const table = Object.entries(WITH_EDIT).flatMap(([go, list]) => list.trim().split(/\s+/).map((name) => [`audit.${name}`, go as Go] as const));
    expect(table.map(([message]) => message).sort()).toEqual(Object.keys(INVERSES).sort());
    const got = Object.fromEntries(table.map(([message]) => [message, decide(permit('edit'), said(message)).go]));
    expect(got).toEqual(Object.fromEntries(table));
  });

  it('el tope que se propone sale de lo normal del libro', () => {
    expect(usualLimit([1, 2, 3])).toBeNull();
    const usual = [...Array<number>(19).fill(80_000), 9_000_000];
    expect(usualLimit(usual)).toBe(100_000);
    expect(usualLimit(Array<number>(30).fill(2_500_000))).toBe(5_000_000);
    expect(usualLimit(Array<number>(20).fill(100_000))).toBe(100_000);
  });
});
