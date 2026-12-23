import { describe, expect, it } from 'vitest';
import { prng } from '../../test/prng';
import { postDebt, postDebtTaxes, postJournal, postMovement, postSettlement, postTaxes, type MovementFact, type Posting, type TaxFact } from './rules';

const move = (over: Partial<MovementFact>): MovementFact => ({
  accountId: 'caja', kind: 'income', direction: 'in', categoryId: null, counted: false, debt: null, amountMinor: 0, principalMinor: 0, vatMinor: 0, withheldMinor: 0, ...over,
});
/** 'cuenta +debe' o 'cuenta -haber', para leer el asiento de un vistazo. */
const show = (list: Posting[]) =>
  list.map(({ ref, minor }) => {
    const name = ref.to === 'system' ? ref.key : ref.to === 'option' || ref.to === 'tax' ? `${ref.id}/${ref.direction}` : ref.id;
    return `${name} ${minor > 0 ? '+' : ''}${minor}`;
  });
const total = (list: Posting[]) => list.reduce((s, p) => s + p.minor, 0);

describe('movimientos', () => {
  it('entrada, salida, transferencia y saldo inicial', () => {
    expect(show(postMovement(move({ amountMinor: 500, categoryId: 'ventas' })))).toEqual(['caja +500', 'ventas/in -500']);
    expect(show(postMovement(move({ kind: 'expense', direction: 'out', amountMinor: 500, categoryId: 'luz' })))).toEqual(['caja -500', 'luz/out +500']);
    expect(show(postMovement(move({ kind: 'transfer', direction: 'out', amountMinor: 500 })))).toEqual(['caja -500']);
    expect(show(postMovement(move({ kind: 'opening', amountMinor: 500 })))).toEqual(['caja +500', 'opening_equity -500']);
    expect(show(postMovement(move({ kind: 'opening', direction: 'out', amountMinor: 500 })))).toEqual(['caja -500', 'opening_equity +500']);
  });
  it('sin categoría va a sin clasificar, cada sentido en la suya', () => {
    expect(show(postMovement(move({ amountMinor: 5 })))).toEqual(['caja +5', 'unclassified_in -5']);
    expect(show(postMovement(move({ kind: 'expense', direction: 'out', amountMinor: 5 })))).toEqual(['caja -5', 'unclassified_out +5']);
  });
  it('el ITBIS va aparte: 1 180 con 180 dentro son 1 000 de venta', () => {
    const f = move({ amountMinor: 1180, vatMinor: 180, categoryId: 'ventas' });
    const itbis: TaxFact = { taxId: 'itbis', kind: 'vat', amountMinor: 180 };
    expect(show([...postMovement(f), ...postTaxes(f, [itbis])])).toEqual(['caja +1180', 'ventas/in -1000', 'itbis/in -180']);
    const g = move({ ...f, kind: 'expense', direction: 'out', categoryId: 'compras' });
    expect(show([...postMovement(g), ...postTaxes(g, [itbis])])).toEqual(['caja -1180', 'compras/out +1000', 'itbis/out +180']);
  });
  it('lo retenido es parte del precio aunque no entrara a la caja', () => {
    // Honorarios de 1 000 con 180 de ITBIS; retienen 100. Entran 1 080.
    const f = move({ amountMinor: 1080, vatMinor: 180, withheldMinor: 100, categoryId: 'servicios' });
    const taxes: TaxFact[] = [{ taxId: 'itbis', kind: 'vat', amountMinor: 180 }, { taxId: 'isr', kind: 'withholding', amountMinor: 100 }];
    expect(show([...postMovement(f), ...postTaxes(f, taxes)])).toEqual(['caja +1080', 'servicios/in -1000', 'itbis/in -180', 'isr/in +100']);
  });
  it('el ajuste de un arqueo va a faltantes y sobrantes aunque lleve categoría', () => {
    expect(show(postMovement(move({ kind: 'expense', direction: 'out', amountMinor: 30, counted: true, categoryId: 'otros' })))).toEqual(['caja -30', 'cash_over_short +30']);
  });
  it('abono: lo que pasa de la deuda es interés, o su categoría si la tiene', () => {
    const pay = move({ kind: 'expense', direction: 'out', amountMinor: 1100, principalMinor: 1000, debt: { side: 'owe', kind: 'payment' } });
    expect(show(postMovement(pay))).toEqual(['caja -1100', 'payable +1000', 'interest_expense +100']);
    expect(show(postMovement({ ...pay, categoryId: 'mora' }))).toEqual(['caja -1100', 'payable +1000', 'mora/out +100']);
    expect(show(postMovement(move({ amountMinor: 1100, principalMinor: 1000, debt: { side: 'owed', kind: 'payment' } })))).toEqual(['caja +1100', 'receivable -1000', 'interest_income -100']);
  });
  it('préstamo recibido y dado: contra la deuda, no contra una categoría', () => {
    const got = move({ amountMinor: 900, principalMinor: 900, debt: { side: 'owe', kind: 'charge' }, categoryId: 'prestamo' });
    expect(show(postMovement(got))).toEqual(['caja +900', 'payable -900']);
    const lent = move({ kind: 'expense', direction: 'out', amountMinor: 900, principalMinor: 900, debt: { side: 'owed', kind: 'charge' } });
    expect(show(postMovement(lent))).toEqual(['caja -900', 'receivable +900']);
  });
});

describe('deudas sin movimiento', () => {
  it('fiado y compra a crédito, con y sin categoría', () => {
    expect(show(postDebt({ side: 'owed', kind: 'charge', categoryId: 'ventas', amountMinor: 70, vatMinor: 0, withheldMinor: 0 }))).toEqual(['receivable +70', 'ventas/in -70']);
    expect(show(postDebt({ side: 'owe', kind: 'charge', categoryId: null, amountMinor: 70, vatMinor: 0, withheldMinor: 0 }))).toEqual(['payable -70', 'unclassified_out +70']);
  });
  it('factura: por cobrar contra ventas e ITBIS', () => {
    const f = { side: 'owed', kind: 'charge', categoryId: 'ventas', amountMinor: 1180, vatMinor: 180, withheldMinor: 0 } as const;
    expect(show([...postDebt(f), ...postDebtTaxes(f, [{ taxId: 'itbis', kind: 'vat', amountMinor: 180 }])])).toEqual(['receivable +1180', 'ventas/in -1000', 'itbis/in -180']);
  });
  it('compra a crédito con ITBIS por adelantar y retención al suplidor', () => {
    const f = { side: 'owe', kind: 'charge', categoryId: 'mercancia', amountMinor: 1130, vatMinor: 180, withheldMinor: 50 } as const;
    const taxes: TaxFact[] = [{ taxId: 'itbis', kind: 'vat', amountMinor: 180 }, { taxId: 'isr', kind: 'withholding', amountMinor: 50 }];
    expect(show([...postDebt(f), ...postDebtTaxes(f, taxes)])).toEqual(['payable -1130', 'mercancia/out +1000', 'itbis/out +180', 'isr/out -50']);
    // Una nota de crédito que la rebaja es lo mismo al revés.
    expect(show([...postDebt({ ...f, kind: 'payment' }), ...postDebtTaxes({ ...f, kind: 'payment' }, taxes)])).toEqual(['payable +1130', 'mercancia/out -1000', 'itbis/out -180', 'isr/out +50']);
  });
  it('perdonar y saldar con saldo', () => {
    expect(show(postSettlement({ side: 'owed', as: 'forgiven', balanceMinor: 40 }))).toEqual(['receivable -40', 'bad_debts +40']);
    expect(show(postSettlement({ side: 'owe', as: 'forgiven', balanceMinor: 40 }))).toEqual(['payable +40', 'other_income -40']);
    expect(show(postSettlement({ side: 'owed', as: 'paid', balanceMinor: 40 }))).toEqual(['receivable -40', 'unclassified_in +40']);
    expect(show(postSettlement({ side: 'owed', as: 'paid', balanceMinor: -40 }))).toEqual(['receivable +40', 'interest_income -40']);
    expect(show(postSettlement({ side: 'owe', as: 'paid', balanceMinor: -40 }))).toEqual(['payable -40', 'interest_expense +40']);
  });
});

it('todo hecho suma cero y la suma de muchos es el hecho de la suma', () => {
  const r = prng(7);
  for (let i = 0; i < 2_000; i++) {
    const direction = r.pick(['in', 'out'] as const);
    const debt = r.chance(0.4) ? ({ side: r.pick(['owe', 'owed'] as const), kind: r.pick(['charge', 'payment'] as const) }) : null;
    const make = () => {
      const amountMinor = r.int(1, 1e6);
      const vatMinor = r.chance(0.5) ? r.int(0, amountMinor) : 0;
      const withheldMinor = r.chance(0.3) ? r.int(0, amountMinor) : 0;
      const taxes: TaxFact[] = [{ taxId: 'v', kind: 'vat', amountMinor: vatMinor }, { taxId: 'w', kind: 'withholding', amountMinor: withheldMinor }];
      return { f: move({ kind: direction === 'in' ? 'income' : 'expense', direction, debt, categoryId: null, amountMinor, vatMinor, withheldMinor, principalMinor: debt ? r.int(1, amountMinor) : 0 }), taxes };
    };
    const a = make();
    const b = make();
    const post = (x: typeof a) => [...postMovement(x.f), ...postTaxes(x.f, x.taxes)];
    expect(total(post(a))).toBe(0);
    const keys = ['amountMinor', 'vatMinor', 'withheldMinor', 'principalMinor'] as const;
    const both = { f: { ...a.f, ...Object.fromEntries(keys.map((k) => [k, a.f[k] + b.f[k]])) }, taxes: a.taxes.map((t, n) => ({ ...t, amountMinor: t.amountMinor + b.taxes[n]!.amountMinor })) };
    const net = (list: Posting[]) => {
      const m = new Map<string, number>();
      for (const p of list) m.set(JSON.stringify(p.ref), (m.get(JSON.stringify(p.ref)) ?? 0) + p.minor);
      return [...m].filter(([, v]) => v !== 0).sort();
    };
    expect(net([...post(a), ...post(b)])).toEqual(net(post(both)));
  }
});

it('un asiento manual pasa tal cual', () => {
  expect(show(postJournal([{ ledgerAccountId: 'dep', debitMinor: 9, creditMinor: 0 }, { ledgerAccountId: 'acum', debitMinor: 0, creditMinor: 9 }]))).toEqual(['dep +9', 'acum -9']);
});
