import { describe, expect, it } from 'vitest';
import { afterCharge, type ContactSummary, type DebtStatus, type InvoiceDetail, type Tax } from '../../../core';
import { t } from '../../../i18n';
import { compute, draftProblems, isBlank, newLine, parsePercent, previewLines, recoverDraft, stillWrong, toContent, toInput, type Draft, type DraftLine } from './invoiceDraft';
import { afterText, balanceAfter, creditTexts, crowdOf, dueCell, dueText, firstDate, groupDebts, groupPeople, installmentsOf, lastDate, lastText, limitState, netPending, positionOf, remindedText, standingOf, statementLabel, whatsAppNumber, whatsAppUrl } from './people';
import { formatQuantity, parseQuantity } from './quantity';

const person = (name: string, b: Partial<ContactSummary>): ContactSummary =>
  ({ name, owedMinor: 0, oweMinor: 0, owedCreditMinor: 0, oweCreditMinor: 0, owedOverdueMinor: 0, oweOverdueMinor: 0, nextDueDate: null, ...b }) as ContactSummary;

describe('personas', () => {
  const late = person('Ana', { owedMinor: 500, owedOverdueMinor: 200 });
  const both = person('Beto', { owedMinor: 300, oweMinor: 900 });
  const clear = person('Caro', {});

  it('dice lo pagado de más, y de quién es', () => {
    const money = (n: number) => `RD$${n}`;
    expect(creditTexts(person('Caro', { owedCreditMinor: 130, oweCreditMinor: 40 }), money, t)).toEqual(['RD$130 a su favor', 'RD$40 a tu favor']);
    expect(creditTexts(clear, money, t)).toEqual([]);
  });

  it('parte la lista en vencido, pendiente y al día, en el orden que trae', () => {
    expect(groupPeople([late, both, clear]).map((g) => [g.id, g.items.map((c) => c.name)])).toEqual([['overdue', ['Ana']], ['pending', ['Beto']], ['clear', ['Caro']]]);
    expect(groupPeople([clear]).map((g) => g.id)).toEqual(['clear']);
  });

  it('quien debe y a quien se le debe enseña lo que debe, o el lado que se mira', () => {
    expect(positionOf(both)).toEqual({ side: 'owed', minor: 300, overdue: false });
    expect(positionOf(both, 'owe')).toEqual({ side: 'owe', minor: 900, overdue: false });
    expect(positionOf(late)).toMatchObject({ overdue: true });
    expect(positionOf(clear)).toBeNull();
    expect(standingOf(person('x', { oweMinor: 5, oweOverdueMinor: 5 }))).toBe('overdue');
  });

  it('dice cuándo vence como se dice', () => {
    const at = (due: string) => dueText(due, '2026-12-23', t);
    expect(at('2026-12-22')).toBe('Venció ayer');
    expect(at('2026-12-20')).toBe('Venció hace 3 días');
    expect(at('2026-10-01')).toBe('Venció el 1 oct');
    expect(at('2026-12-23')).toBe('Vence hoy');
    expect(at('2026-12-24')).toBe('Vence mañana');
    expect(at('2026-12-29')).toBe('Vence el 29 dic');
    expect(dueText(null, '2026-12-23', t)).toBeNull();
  });

  it('lo que escribió la persona dice más que «Cargo»', () => {
    expect(statementLabel({ what: 'charge', number: null, note: 'Arroz' }, t)).toBe('Arroz');
    expect(statementLabel({ what: 'charge', number: null, note: '' }, t)).toBe('Cargo');
    expect(statementLabel({ what: 'payment', number: null, note: 'Con Azul' }, t)).toBe('Pago · Con Azul');
    expect(statementLabel({ what: 'invoice', number: 43, note: '' }, t)).toBe('Factura n.º 43');
  });

  it('el teléfono para WhatsApp lleva el código del país', () => {
    expect(whatsAppNumber('(809) 555-0134')).toBe('18095550134');
    expect(whatsAppNumber('+1 829 555 0134')).toBe('18295550134');
    expect(whatsAppNumber('0034 612 345 678')).toBe('34612345678');
    expect(whatsAppNumber('555-0134')).toBeNull();
    expect(whatsAppUrl('', 'Hola & adiós')).toBe('https://wa.me/?text=Hola%20%26%20adi%C3%B3s');
  });

  it('cuánto hace que se le recordó', () => {
    const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
    expect(remindedText(noon('2026-12-23'), '2026-12-23', t)).toBe('Recordado hoy');
    expect(remindedText(noon('2026-12-20'), '2026-12-23', t)).toBe('Recordado hace 3 días');
    expect(remindedText(noon('2026-08-20'), '2026-12-23', t)).toBeNull();
    expect(remindedText(undefined, '2026-12-23', t)).toBeNull();
  });

  it('el límite avisa solo al pasarse', () => {
    expect(limitState({ creditLimitMinor: null, owedMinor: 5 })).toBeNull();
    expect(limitState({ creditLimitMinor: 5, owedMinor: 5 })).toEqual({ limitMinor: 5, over: false });
    expect(limitState({ creditLimitMinor: 5, owedMinor: 6 })).toEqual({ limitMinor: 5, over: true });
  });
});

describe('cantidades', () => {
  it('se leen con coma o con punto y vuelven a escribirse igual', () => {
    expect(['1', '1.5', '1,5', '.25', '1,500', '12.125'].map((x) => parseQuantity(x))).toEqual([1000, 1500, 1500, 250, 1_500_000, 12_125]);
    expect(['', '0', 'dos', '1.2345', '-1', '.'].map((x) => parseQuantity(x))).toEqual([null, null, null, null, null, null]);
    expect([1000, 1500, 250, 1_500_000, 12_125].map((x) => formatQuantity(x))).toEqual(['1', '1.5', '0.25', '1,500', '12.125']);
  });
});

describe('el borrador de una factura', () => {
  const itbis = { id: 'itbis', name: 'ITBIS 18 %', rateBp: 1800, sortOrder: 0 } as Tax;
  const taxes = new Map([[itbis.id, itbis]]);
  const line = (x: Partial<DraftLine>): DraftLine => ({ ...newLine(), ...x });
  const draft = (x: Partial<Draft>): Draft => ({ contactId: 'ana', issueDate: '2026-12-23', dueDate: null, categoryOptionId: null, fiscalNumber: '', notes: '', taxIncluded: false, lines: [], ...x });
  const wire = line({ description: 'Cable', quantity: '2', priceMinor: 100_00, taxId: 'itbis' });

  it('calcula con la misma cuenta que guarda', () => {
    expect(compute(wire, false, taxes)).toMatchObject({ ok: true, line: { taxMinor: 36_00, totalMinor: 236_00 } });
    expect(compute(wire, true, taxes)).toMatchObject({ ok: true, line: { totalMinor: 200_00 } });
    expect(compute({ ...wire, discount: { minor: null, bp: 1000 } }, false, taxes)).toMatchObject({ ok: true, line: { discountMinor: 20_00 } });
  });

  it('dice qué le falta a cada línea y salta las vacías', () => {
    expect(isBlank(newLine())).toBe(true);
    const bad = [line({ priceMinor: 5 }), line({ description: 'a', quantity: '', priceMinor: 5 }), line({ description: 'a' }), line({ description: 'a', priceMinor: 100, discount: { minor: 500, bp: null } })];
    expect(draftProblems(draft({ contactId: null, lines: [newLine(), ...bad] }), taxes).map((p) => (p.at === 'line' ? p.problem : p.at))).toEqual(['contact', 'description', 'quantity', 'price', 'discount']);
    expect(draftProblems(draft({ lines: [newLine()] }), taxes)).toEqual([{ at: 'lines' }]);
    expect(toContent(draft({ lines: [wire, newLine()] })).lines).toEqual([toInput(wire, false)]);
  });

  it('lo señalado se borra al arreglarlo, y lo que se escribe después no se regaña hasta volver a intentarlo', () => {
    const one = line({ description: '', priceMinor: 5 });
    const shown = draftProblems(draft({ contactId: null, lines: [one] }), taxes);
    expect(shown.map((p) => p.at)).toEqual(['contact', 'line']);
    // Pone el cliente y empieza otra línea: solo queda lo que ya estaba dicho.
    const now = draftProblems(draft({ lines: [one, line({ description: 'a medio escribir' })] }), taxes);
    expect(now).toHaveLength(2);
    expect(stillWrong(shown, now)).toEqual([shown[1]]);
  });

  it('el papel enseña también la línea a medio escribir', () => {
    const shown = previewLines(draft({ lines: [line({ description: 'Mano de obra' }), newLine(), line({ priceMinor: 700, discount: { minor: 900, bp: null } })] }), taxes);
    expect(shown.map((l) => [l.description, l.totalMinor])).toEqual([['Mano de obra', 0], ['…', 700]]);
  });

  it('«10 %» es porcentaje y «150» no', () => {
    expect(['10%', '10 %', '7,5 %', '100%', '101%', '150', 'x%'].map(parsePercent)).toEqual([1000, 1000, 750, 10_000, null, null, null]);
  });
});

describe('deshacer un borrador tirado', () => {
  const stored = { contactId: 'ana', issueDate: '2026-06-15', dueDate: null, categoryOptionId: null, fiscalNumber: null, notes: 'guardado', lines: [] } as unknown as InvoiceDetail;
  const typed: Draft = { contactId: 'ana', issueDate: '2026-06-15', dueDate: null, categoryOptionId: null, fiscalNumber: '', notes: 'a medias', taxIncluded: false, lines: [] };
  it('vuelve con lo que se veía', async () => {
    expect(await recoverDraft(async (c) => c.notes, typed, stored)).toBe('a medias');
  });
  it('si eso no se puede guardar, con lo último guardado', async () => {
    expect(await recoverDraft(async (c) => (c.notes === 'a medias' ? Promise.reject(new Error('description_required')) : c.notes), typed, stored)).toBe('guardado');
  });
  it('si tampoco, el fallo llega a la pantalla', async () => {
    await expect(recoverDraft(() => Promise.reject(new Error('quote_billed')), typed, stored)).rejects.toThrow('quote_billed');
  });
});

describe('deudas', () => {
  const debt = (over: Partial<DebtStatus>): DebtStatus => ({ id: 'd', side: 'owed', settledAt: null, settledAs: null, nextDueDate: null, overdueMinor: 0, chargedMinor: 100, paidMinor: 0, balanceMinor: 100, ...over }) as DebtStatus;
  it('primero lo vencido; lo abierto y deshecho no sale', () => {
    const items = [
      debt({ id: 'cerrada', settledAt: '2026-06-01T00:00:00Z' }),
      debt({ id: 'cero', balanceMinor: 0, paidMinor: 100 }),
      debt({ id: 'hoy', nextDueDate: '2026-06-15' }),
      debt({ id: 'ayer', nextDueDate: '2026-06-14', overdueMinor: 40 }),
      debt({ id: 'deshecha', chargedMinor: 0, balanceMinor: 0 }),
    ];
    expect(groupDebts(items).map((g) => [g.id, g.items.map((d) => d.id)])).toEqual([['overdue', ['ayer']], ['pending', ['hoy']], ['clear', ['cero']], ['closed', ['cerrada']]]);
  });
  it('bajo «Vence» va la fecha sola, y lo atrasado con sus días', () => {
    const cell = (due: string | null) => dueCell(due, '2026-06-15', t);
    expect([cell(null), cell('2026-06-12'), cell('2026-06-15'), cell('2026-06-20')]).toEqual(['', 'Venció hace 3 días', 'Hoy', '20 jun']);
  });
  it('los plazos suman justo lo que falta: la diferencia va en el último', () => {
    expect(installmentsOf(10_000, 3)).toEqual({ eachMinor: 3_334, lastMinor: 3_332 });
    expect(installmentsOf(10_000, 4)).toEqual({ eachMinor: 2_500, lastMinor: 2_500 });
    expect(installmentsOf(10_000, 1)).toEqual({ eachMinor: 10_000, lastMinor: 10_000 });
    expect(installmentsOf(5, 10)).toEqual({ eachMinor: 1, lastMinor: 0 });
  });
  it('la primera cuota es la que toca después de hoy, y la última sale de la misma regla', () => {
    expect(firstDate('week', '2026-06-15')).toBe('2026-06-22');
    expect(firstDate('fortnight', '2026-06-15')).toBe('2026-06-30');
    expect(firstDate('month', '2026-06-15')).toBe('2026-07-15');
    expect(lastDate('fortnight', '2026-06-30', 3)).toBe('2026-07-31');
    expect(lastDate('month', '2026-07-15', 1)).toBe('2026-07-15');
  });
});

describe('mientras se teclea el monto', () => {
  it('al cobrar dice en cuánto quedará, y nunca por debajo de cero', () => {
    expect(balanceAfter(2_870_00, 870_00)).toBe(2_000_00);
    expect(balanceAfter(2_870_00, 5_000_00)).toBe(0);
  });
  it('a quien pagó de más, lo que se le fía le gasta primero lo que tiene a su favor', () => {
    const now = { pendingMinor: 0, creditMinor: 130 };
    const after = (book: number, minor: number) => afterText('owed', afterCharge(now, book, minor), (m) => `RD$${m}`, t);
    expect([after(-130, 100), after(-130, 130), after(-130, 200)]).toEqual(['quedará en RD$30 a su favor', 'quedará en RD$0', 'quedará en RD$70']);
    // Va a otra libreta: lo que tiene a su favor sigue ahí, y se dice.
    expect(after(0, 50)).toBe('quedará en RD$50, aparte de RD$130 a su favor');
    // Si algo falta, manda lo que falta: es lo que dice la lista.
    expect([netPending(500_00, 130_00), netPending(0, 0)]).toEqual([500_00, 0]);
  });
});

describe('la última vez', () => {
  it('se dice en días el último mes y, antes, con su fecha', () => {
    expect(lastText('2026-12-23', '2026-12-23')).toBe('Hoy');
    expect(lastText('2026-12-20', '2026-12-23')).toBe('Hace 3 días');
    expect(lastText('2026-10-12', '2026-12-23')).toBe('12 oct');
    expect(lastText(null, '2026-12-23')).toBeNull();
  });
});

describe('Cuánto hay en Personas', () => {
  const none = person('', {});
  const used = (name: string, b: Partial<ContactSummary> = {}) => person(name, { movementCount: 1, ...b });
  const fresh = person('Cliente al contado', { movementCount: 0 });

  it('las fichas que trae la plantilla no son nadie todavía', () => {
    expect(crowdOf([], none, 3)).toBe('blank');
    expect(crowdOf([fresh], none, 3)).toBe('blank');
  });
  it('quien ya pagó, pagó de más o tiene una deuda sin nombre cuenta', () => {
    expect(crowdOf([used('Ana')], none, 3)).toBe('many');
    expect(crowdOf([person('Ana', { movementCount: 0, owedCreditMinor: 100 })], none, 3)).toBe('many');
    expect(crowdOf([fresh], person('', { oweMinor: 100 }), 3)).toBe('many');
  });
  it('hasta tres con algo pendiente, cada uno en su pieza; con cuatro, lista', () => {
    const owing = ['Ana', 'Beto', 'Caro', 'Dany'].map((n) => used(n, { owedMinor: 100 }));
    expect(crowdOf([...owing.slice(0, 3), used('Eva'), fresh], none, 3)).toBe('few');
    expect(crowdOf(owing, none, 3)).toBe('many');
    expect(crowdOf(owing.slice(0, 1), person('', { owedMinor: 100 }), 3)).toBe('many');
  });
});
