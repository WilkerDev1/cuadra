// Una sola precedencia para rellenar, venga el movimiento del formulario, del texto o de un archivo.
import { describe, expect, it } from 'vitest';
import { autofill, matchExpected, type FillContext, type Habit, type PartialDraft } from './autofill';
import { ACCOUNTS, field, FIELDS, list, one, SUGGESTIONS } from './quicktext/quicktext.fixture';
import { proposeForLines, type MovementFill } from './statements/propose';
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

  it('el número del terminal o de la factura no estorba para reconocer un concepto, con poca seguridad', () => {
    const habits: Habit[] = [{ description: 'COMPRA SUPERMERCADO EL SOL 4532', uses: 2, kind: 'expense', accountId: 'caja', lastValues: { [CAT]: list('Compra de mercancía') } }];
    expect(category(draft({ description: 'COMPRA SUPERMERCADO EL SOL 8871' }), { habits })).toEqual(['Compra de mercancía', 'habit', 'low']);
    expect(category(draft({ description: '8871' }), { habits })).toBeNull();
  });

  it.each([
    ['Recibo 1203', 'Recibo 1204'],
    ['CHEQUE PAGADO NO. 1203', 'CHEQUE PAGADO NO. 1204'],
    ['Mensualidad 15', 'Mensualidad 30'],
  ])('de «%s» a «%s» solo se aprende la categoría: ni persona, ni método, ni cuenta', (before, now) => {
    const habits: Habit[] = [{ description: before, uses: 1, kind: 'expense', accountId: 'banco', lastValues: { [CAT]: list('Suministros y empaques'), [WHO]: list('Ana Pérez'), 'Método de pago': list('Efectivo') } }];
    const filled = autofill(draft({ kind: null, accountId: null, description: now }), { ...CTX, habits });
    // Lo que el texto nombra (el método «Cheque») sí se pone: está escrito.
    const learned = Object.entries(filled.values).filter(([, v]) => v.source === 'habit');
    expect(learned).toEqual([[CAT, { value: list('Suministros y empaques'), source: 'habit', confidence: 'low', why: 'alike' }]]);
    expect([filled.kind?.confidence, filled.accountId, filled.values[WHO]]).toEqual(['low', null, undefined]);
  });

  it.each([
    ['Alquiler del salón.', 'ALQUILER DEL SALON'],
    ['CHEQUE PAGADO NO. 1203', 'Cheque pagado no 1203'],
    ['POS*EL SOL', 'pos el sol'],
  ])('«%s» y «%s» son el mismo concepto: los signos no cuentan', (before, now) => {
    const habits: Habit[] = [{ description: before, uses: 1, kind: 'expense', accountId: 'banco', lastValues: { [WHO]: list('Ana Pérez') } }];
    const filled = autofill(draft({ accountId: null, description: now }), { ...CTX, habits });
    expect([filled.accountId?.value, filled.values[WHO]?.why]).toEqual(['banco', 'last_time']);
  });

  it('a igual concepto manda lo último, aunque otro se usara más', () => {
    const at = (description: string, last: string, uses: number, cat: string): Habit => ({ description, last, uses, kind: 'expense', accountId: 'caja', lastValues: { [CAT]: list(cat) } });
    const habits = [at('Super El Sol 11', '2026-01-01', 9, 'Agua'), at('Súper El Sol 12', '2026-02-01', 1, 'Nómina')];
    expect(category(draft({ description: 'SUPER EL SOL 99' }), { habits })?.[0]).toBe('Nómina');
    expect(category(draft({ description: 'super el sol 11' }), { habits })?.[0]).toBe('Agua');
  });

  it('dice por qué: la última vez, el nombre, la persona o un parecido', () => {
    const why = (description: string, over: Partial<PartialDraft> = {}) => {
      const { values, concept } = autofill(draft({ description, ...over }), CTX);
      return [CAT, WHO, 'Método de pago'].map((id) => (values[id]?.value.type === 'list' ? `${values[id].value.optionId}/${values[id].why}` : null)).concat(concept);
    };
    expect(why('Tornillos')).toEqual(['Suministros y empaques/last_time', 'Ferretería Central/last_time', null, 'Tornillos']);
    expect(why('Clavos de Ferretería Central')).toEqual(['Suministros y empaques/person', 'Ferretería Central/name', null, null]);
    expect(why('Recibo del agua en efectivo')).toEqual(['Agua/name', null, 'Efectivo/name', null]);
    expect(why('COMPRA HIELO PARA LA NEVERA SUCURSAL 3')).toEqual(['Suministros y empaques/alike', null, null, 'Hielo para la nevera']);
    expect(why('Compra', {})).toEqual([null, null, null, null]);
  });

  it('una línea del banco ya anotada enseña cómo se llama en el libro', () => {
    const habits: Habit[] = [{ description: 'POS 4532 SM EL SOL', named: 'Compra del mes', uses: 0, kind: 'expense', accountId: 'banco', lastValues: { [CAT]: list('Compra de mercancía') } }];
    const filled = autofill(draft({ description: 'POS 8871 SM EL SOL' }), { ...CTX, habits });
    expect([filled.concept, filled.values[CAT]?.why]).toEqual(['Compra del mes', 'alike']);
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
    expect(taxes()).toEqual({ value: ['itbis'], source: 'default', confidence: 'medium', why: 'usual_tax' });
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

describe('qué deuda paga una línea: la misma regla al importar y al conciliar', () => {
  type Spec = readonly [id: string, name: string, contact: string | null, balanceMinor: number];
  const OVEN: Spec = ['horno', 'Préstamo del horno', 'Juana Ejemplo', 80_000];
  const FRIDGE: Spec = ['nevera', 'Nevera', 'Juana Ejemplo', 50_000];
  const blank: MovementFill = { concept: null, values: {}, taxIds: [], why: null, last: null };

  const imported = (text: string, minor: number, specs: readonly Spec[]) => {
    const debts = specs.map(([id, name, contactName, balanceMinor]) => ({
      id, workspaceId: 'ws', side: 'owe' as const, name, notes: '', dueDate: null, settledAt: null, settledAs: null, contactId: contactName, contactName, createdAt: '', updatedAt: '',
      chargedMinor: balanceMinor, paidMinor: 0, balanceMinor, lastEntryDate: null, scheduleIds: [],
    }));
    const line = { kind: minor < 0 ? ('expense' as const) : ('income' as const), accountId: 'banco', amountMinor: Math.abs(minor), date: '2026-12-20', description: text, values: {} };
    const match = matchExpected(line, [], debts).find((m) => m.clear);
    return match?.as === 'debt' ? match.debtId : null;
  };
  const reconciled = (text: string, minor: number, specs: readonly Spec[]) => {
    const debts = specs.map(([debtId, name, contact, balanceMinor]) => ({ debtId, names: contact === null ? [name] : [name, contact], sign: -1 as const, balanceMinor, dueDate: null }));
    const lines = [{ id: 'l', ord: 0, date: '2026-12-20', amountMinor: minor, description: text, reference: '' }];
    const found = proposeForLines(lines, { pending: [], transfers: [], debts }, () => blank).get('l');
    return found?.as === 'debt' ? found.debtId : null;
  };

  it.each([
    ['por el nombre de su persona', 'PAGO JUANA EJEMPLO', -50_000, [OVEN], 'horno'],
    ['por el nombre de la deuda', 'CUOTA PRESTAMO HORNO', -50_000, [OVEN], 'horno'],
    ['sin nombre, el monto no basta', 'PAGO LUZ', -80_000, [OVEN], null],
    ['con medio nombre no basta', 'PAGO JUANA', -50_000, [OVEN], null],
    ['un cobro no paga lo que debo', 'PAGO JUANA EJEMPLO', 50_000, [OVEN], null],
    ['no cabe en lo que falta', 'PAGO JUANA EJEMPLO', -90_000, [OVEN], null],
    ['dos deudas de la misma persona: no está claro', 'PAGO JUANA EJEMPLO', -10_000, [OVEN, FRIDGE], null],
    ['el monto justo desempata', 'PAGO JUANA EJEMPLO', -50_000, [OVEN, FRIDGE], 'nevera'],
    ['nombrar más palabras pesa más que el monto', 'PRESTAMO HORNO JUANA', -50_000, [OVEN, ['otro', 'Horno', null, 50_000] as Spec], 'horno'],
  ] as const)('%s', (_name, text, minor, specs, debtId) => {
    expect([imported(text, minor, specs), reconciled(text, minor, specs)]).toEqual([debtId, debtId]);
  });
});
