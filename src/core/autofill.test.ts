// Una sola precedencia para rellenar, venga el movimiento del formulario, del texto o de un archivo.
import { describe, expect, it } from 'vitest';
import { autofill, matchExpected, type FillContext, type Habit, type PartialDraft } from './autofill';
import { ACCOUNTS, field, FIELDS, list, one, SUGGESTIONS } from './quicktext/quicktext.fixture';
import { taxDefaultsOf } from './tax-defaults';
import type { AgendaItem, DebtSummary, Direction, IsoDate, Tax } from './types';

const CAT = 'Categoría';
const WHO = 'Cliente o proveedor';
const HABITS: Habit[] = [
  ...SUGGESTIONS,
  { description: 'Tornillos', uses: 6, kind: 'expense', accountId: 'banco', lastValues: { [CAT]: list('Suministros y empaques'), [WHO]: list('Ferretería Central') } },
  { description: 'Pintura', uses: 2, kind: 'expense', accountId: 'caja', lastValues: { [CAT]: list('Otros gastos'), [WHO]: list('Ferretería Central') } },
];
const CTX: FillContext = { habits: HABITS, fields: FIELDS, accounts: ACCOUNTS };
const draft = (over: Partial<PartialDraft> = {}): PartialDraft => ({ kind: 'expense', accountId: 'caja', amountMinor: 30_000, date: '2026-12-22', description: null, values: {}, ...over });
const category = (d: PartialDraft, ctx: Partial<FillContext> = {}) => {
  const f = autofill(d, { ...CTX, ...ctx }).values[CAT];
  return f === undefined ? null : [f.value.type === 'list' && f.value.optionId, f.source, f.confidence];
};

describe('autofill: quién manda', () => {
  const expected = { as: 'schedule', kind: 'expense', sameName: true, sameAmount: true, days: 0, clear: true, scheduleId: 's', dueDate: '2026-12-20', description: 'Agua', expectedMinor: 30_000, accountId: 'banco', toAccountId: null, values: { [CAT]: list('Agua') } } as const;

  it('dicho > esperado > costumbre del concepto > del contacto > concepto parecido', () => {
    const contact = { [WHO]: list('Ferretería Central') };
    const d = draft({ description: 'Pan del día', values: contact });
    expect(category({ ...d, values: { ...contact, [CAT]: list('Nómina') } }, { expected })).toEqual(['Nómina', 'said', 'high']);
    expect(category(d, { expected })).toEqual(['Agua', 'expected', 'high']);
    expect(category(d)).toEqual(['Compra de mercancía', 'habit', 'medium']);
    expect(category({ ...d, description: 'Hielo' })).toEqual(['Suministros y empaques', 'habit', 'medium']); // Ferretería: 6 de 8
    expect(category(draft({ description: 'Hielo' }))).toEqual(['Suministros y empaques', 'habit', 'low']);
    expect(category(draft({ description: 'Zapatos' }))).toBeNull();
  });

  it('una categoría deducida cede ante la costumbre exacta, no ante un parecido', () => {
    const guess = { values: { [CAT]: list('Agua') }, guessed: new Set([CAT]) };
    expect(category(draft({ description: 'Pan del día', ...guess }))).toEqual(['Compra de mercancía', 'habit', 'medium']);
    expect(category(draft({ description: 'Hielo', ...guess }))).toEqual(['Agua', 'said', 'low']);
  });

  it('nunca rellena monto ni fecha; la persona, solo con el mismo concepto', () => {
    const empty = draft({ kind: null, accountId: null, amountMinor: null, date: null, description: 'Tornillos' });
    const exact = autofill(empty, CTX);
    expect(exact).toMatchObject({ kind: { value: 'expense', source: 'habit' }, accountId: { value: 'banco' }, values: { [WHO]: { value: list('Ferretería Central'), source: 'habit' } } });
    expect(exact).not.toHaveProperty('amountMinor');
    const alike = autofill({ ...empty, description: 'Hielo' }, CTX);
    expect(alike.accountId).toBeNull();
    expect(Object.keys(alike.values)).toEqual([CAT]);
  });

  it('el contacto solo enseña si casi siempre es la misma categoría', () => {
    const split = HABITS.map((h) => (h.description === 'Pintura' ? { ...h, uses: 6 } : h));
    expect(category(draft({ description: 'Brocha', values: { [WHO]: list('Ferretería Central') } }), { habits: split })).toBeNull();
  });

  it('lo usado como entrada y como salida no decide el tipo; una cuenta archivada no se propone', () => {
    expect(autofill(draft({ kind: null, description: 'Ajuste' }), CTX).kind).toBeNull();
    const old = [{ ...HABITS[0]!, accountId: 'vieja' }];
    expect(autofill(draft({ accountId: null, description: 'Hielo para la nevera' }), { ...CTX, habits: old }).accountId).toBeNull();
  });

  it('el número del terminal o de la factura no estorba para reconocer un concepto', () => {
    const habits: Habit[] = [{ description: 'COMPRA SUPERMERCADO EL SOL 4532', uses: 2, kind: 'expense', accountId: 'caja', lastValues: { [CAT]: list('Compra de mercancía') } }];
    expect(category(draft({ description: 'COMPRA SUPERMERCADO EL SOL 8871' }), { habits })).toEqual(['Compra de mercancía', 'habit', 'low']);
    expect(category(draft({ description: '8871' }), { habits })).toBeNull();
  });

  it('una opción fusionada vale por la que quedó; una desactivada, por nada', () => {
    const base = field(CAT, 'list', 'category', [['Luz', 'out'], ['Electricidad', 'out'], ['Vieja', 'out']]);
    const fields = [{ ...base, options: base.options.map((o) => (o.label === 'Luz' ? { ...o, active: false, mergedIntoId: 'Electricidad' } : o.label === 'Vieja' ? { ...o, active: false } : o)) }];
    const using = (id: string) => ({ fields, habits: [{ description: 'Recibo', uses: 1, kind: 'expense' as const, accountId: 'caja', lastValues: { [CAT]: list(id) } }] });
    expect(category(draft({ description: 'Recibo' }), using('Luz'))).toEqual(['Electricidad', 'habit', 'medium']);
    expect(category(draft({ description: 'Recibo' }), using('Vieja'))).toBeNull();
  });

  it('los impuestos salen de la categoría que quedó, si rigen ese día y van en ese sentido', () => {
    const itbis = { id: 'itbis', kind: 'vat', rateBp: 1800, appliesTo: 'both', key: null, sortOrder: 0, active: true, from: null, to: null } as unknown as Tax;
    const tax = { direction: 'out' as Direction, from: null as IsoDate | null };
    const taxes = (over: Partial<PartialDraft> = {}, { direction, from } = tax) =>
      autofill(draft({ description: 'Pan del día', ...over }), {
        ...CTX, taxes: taxDefaultsOf(new Map([['itbis', { ...itbis, from }]]), [{ optionId: 'Compra de mercancía', direction, taxIds: ['itbis'] }], []),
      }).taxIds;
    expect(taxes()).toEqual({ value: ['itbis'], source: 'default', confidence: 'medium' });
    expect(taxes({ values: { [CAT]: list('Agua') } })).toBeNull();
    expect(taxes({}, { ...tax, from: '2027-01-01' })).toBeNull();
    expect(taxes({ date: '2027-01-01' }, { ...tax, from: '2027-01-01' })?.value).toEqual(['itbis']);
    expect(taxes({}, { ...tax, direction: 'in' })).toBeNull();
  });

  it('una transferencia no lleva categoría', () => expect(autofill(draft({ kind: 'transfer', description: 'Pan del día' }), CTX).values).toEqual({}));

  it('la misma frase da la misma categoría por texto y por formulario', () => {
    for (const [said, description] of [['pan del día 300', 'Pan del día'], ['hielo 300', 'Hielo'], ['tornillos 300', 'Tornillos'], ['clases de baile 300', 'Clases de baile']] as const) {
      const text = one(said, { suggestions: HABITS });
      const form = autofill(draft({ kind: null, accountId: null, description }), CTX);
      expect([text.kind?.value, text.accountId?.value, text.values[CAT]?.value], said).toEqual([form.kind?.value, form.accountId?.value, form.values[CAT]?.value]);
    }
  });
});

describe('matchExpected', () => {
  const due = (over: Partial<AgendaItem> = {}): AgendaItem => ({
    key: 'k', source: 'schedule', date: '2026-12-20', dueDate: '2026-12-20', description: 'Agua CAASD', kind: 'expense', amountMinor: 30_000, amountIsEstimate: false,
    accountId: 'banco', toAccountId: null, scheduleId: 'agua', debtId: null, transactionId: null, mode: 'confirm', state: 'overdue', ...over,
  });
  const debt = (over: Partial<DebtSummary> = {}): DebtSummary => ({
    id: 'ana', workspaceId: 'ws', side: 'owed', name: 'Ana Pérez', notes: '', dueDate: null, settledAt: null, settledAs: null, contactId: 'Ana Pérez', createdAt: '', updatedAt: '',
    chargedMinor: 300_000, paidMinor: 0, balanceMinor: 300_000, lastEntryDate: null, scheduleIds: [], ...over,
  });
  const income = (over: Partial<PartialDraft> = {}) => draft({ kind: 'income', amountMinor: 100_000, ...over });
  const brief = (d: PartialDraft, agenda: AgendaItem[], debts: DebtSummary[] = []) => matchExpected(d, agenda, debts).map((m) => [m.as === 'schedule' ? m.scheduleId : m.debtId, m.clear]);

  it('un fijo pendiente, aunque aún no se haya elegido la cuenta', () => {
    expect(brief(draft({ accountId: 'banco' }), [due()])).toEqual([['agua', true]]);
    expect(brief(draft({ accountId: null }), [due()])).toEqual([['agua', true]]);
    expect(brief(draft({ accountId: 'caja' }), [due()])).toEqual([]);
    expect(brief(draft({ accountId: 'banco' }), [due({ source: 'transaction' })])).toEqual([]);
    expect(brief(draft({ accountId: 'banco', amountMinor: null }), [due()])).toEqual([]);
  });

  it('un cobro con su persona → lo que debe esa persona', () => {
    const ana = { values: { [WHO]: list('Ana Pérez') } };
    expect(brief(income(ana), [], [debt()])).toEqual([['ana', true]]);
    expect(brief(income({ description: 'Pago de Ana Pérez' }), [], [debt()])).toEqual([['ana', true]]);
    expect(brief(income({ description: 'Ana' }), [], [debt()])).toEqual([]); // un nombre a medias no basta
    expect(brief(income(), [], [debt({ balanceMinor: 100_000 })])).toEqual([]); // ni un monto igual
    expect(brief(draft({ ...ana, amountMinor: 100_000 }), [], [debt()])).toEqual([]); // le pago yo: no es un cobro
    expect(brief(income({ ...ana, amountMinor: 300_001 }), [], [debt()])).toEqual([]); // más de lo que debe
    expect(brief(income(ana), [], [debt({ settledAt: 'x' })])).toEqual([]);
    expect(brief(income(ana), [], [debt(), debt({ id: 'ana2' })])).toEqual([['ana', false], ['ana2', false]]);
    expect(brief(income(ana), [], [debt(), debt({ id: 'ana2', balanceMinor: 100_000 })])).toEqual([['ana2', true], ['ana', false]]);
  });

  it('la cuota de un préstamo sale una vez: por su fijo', () => {
    const loan = debt({ id: 'coop', side: 'owe', name: 'Cooperativa', contactId: null });
    expect(brief(draft({ accountId: 'banco', description: 'Cuota Cooperativa' }), [due({ description: 'Cuota Cooperativa', debtId: 'coop' })], [loan])).toEqual([['agua', true]]);
  });
});
