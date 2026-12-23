import { describe, expect, it } from 'vitest';
import { buildStatement, matchesContact, possibleDuplicates, statementText, type StatementLedger } from './contacts';
import type { TaxIdKind } from './types';

describe('matchesContact', () => {
  const c = { name: 'Colmado Peña', legalName: 'Inversiones Ñico SRL', taxId: { value: '101010632' }, phone: '(809) 555-0143' };
  it.each(['pena', 'COLMADO', 'peña colmado', 'nico srl', '1-01-01063-2', '10101', '809-555', '5550143', '', ' '])('encuentra «%s»', (q) => expect(matchesContact(c, q)).toBe(true));
  it.each(['colmados', '809 556', '55', 'peña 809', 'local 555'])('no encuentra «%s»', (q) => expect(matchesContact(c, q)).toBe(false));
});

describe('possibleDuplicates', () => {
  const person = (id: string, name: string, more: { rnc?: string; phone?: string; email?: string } = {}) => ({
    id,
    name,
    legalName: '',
    phone: more.phone ?? '',
    email: more.email ?? '',
    taxId: more.rnc === undefined ? null : { kind: 'rnc' as TaxIdKind, value: more.rnc },
  });
  const pairs = (...people: Array<ReturnType<typeof person>>) => possibleDuplicates(people).map((p) => `${p.a}${p.b} ${p.reason}`);

  it('por documento, teléfono, correo o nombre, lo más seguro primero', () => {
    expect(
      pairs(
        person('a', 'Ana Pérez'),
        person('b', 'Perez, Ana'),
        person('c', 'Suplidora del Norte', { phone: '1 809 555 0143' }),
        person('d', 'Depósito Central', { phone: '(809) 555-0143', rnc: '1' }),
        person('e', 'Bodega', { rnc: '1', email: 'A@x.do' }),
        person('f', 'Otro', { email: 'a@x.do ' }),
      ),
    ).toEqual(['de tax_id', 'cd phone', 'ef email', 'ab name']);
  });

  it('un error al escribir en un nombre largo sí; en uno corto son dos personas', () => {
    expect(pairs(person('a', 'Ferretería Americana'), person('b', 'Ferreteria Amercana'))).toEqual(['ab name']);
    expect(pairs(person('a', 'Luis'), person('b', 'Luisa'), person('c', 'Juan'), person('d', 'Juana'))).toEqual([]);
  });

  it('dos documentos distintos son dos personas, y dos números también', () => {
    expect(pairs(person('a', 'Ana Pérez', { rnc: '1' }), person('b', 'Ana Pérez', { rnc: '2' }))).toEqual([]);
    expect(pairs(person('a', 'Apartamento 12'), person('b', 'Apartamento 13'))).toEqual([]);
  });

  it('mil contactos se comparan sin esperar', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => person(String(i), `Cliente ${String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26))} ${i}`));
    const start = performance.now();
    expect(possibleDuplicates(many)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe('buildStatement', () => {
  let n = 0;
  const next = (date: string) => {
    n += 1;
    return { id: `e${n}`, createdAt: `${date}T${String(n).padStart(4, '0')}`, date };
  };
  const charge = (date: string, amountMinor: number, more: Partial<StatementLedger['charges'][number]> = {}) => ({
    ...next(date), amountMinor, invoiceId: null, invoiceNumber: null, dueDate: null, note: '', ...more,
  });
  const pay = (date: string, amountMinor: number, more: Partial<StatementLedger['payments'][number]> = {}) => ({
    ...next(date), amountMinor, links: [], transactionId: 't', note: '', creditNote: null, ...more,
  });
  const ledger = (charges: StatementLedger['charges'], payments: StatementLedger['payments'], settled: StatementLedger['settled'] = null): StatementLedger => ({
    debtId: 'd', charges, payments, settled,
  });
  const book = [
    ledger(
      [charge('2026-01-10', 500), charge('2026-05-01', 11_800, { invoiceId: 'f1', invoiceNumber: 1, dueDate: '2026-05-31' }), charge('2026-06-01', 3_000, { note: 'Pan' })],
      [pay('2026-02-01', 500), pay('2026-05-20', 1_800), pay('2026-06-05', 2_000, { creditNote: { id: 'n1', number: 4 }, transactionId: null })],
    ),
  ];

  it('empieza donde la cuenta estuvo en cero por última vez', () => {
    const s = buildStatement(book, { side: 'owed', to: '2026-06-15' });
    expect(s.lines.map((l) => [l.date, l.what, l.number, l.chargeMinor - l.paymentMinor, l.balanceMinor])).toEqual([
      ['2026-05-01', 'invoice', 1, 11_800, 11_800],
      ['2026-05-20', 'payment', null, -1_800, 10_000],
      ['2026-06-01', 'charge', null, 3_000, 13_000],
      ['2026-06-05', 'credit_note', 4, -2_000, 11_000],
    ]);
    expect(s).toMatchObject({ openingMinor: 0, chargesMinor: 14_800, paymentsMinor: 3_800, closingMinor: 11_000, from: null });
    expect(s.pending).toEqual([
      { what: 'invoice', number: 1, note: '', date: '2026-05-01', dueDate: '2026-05-31', amountMinor: 11_800, pendingMinor: 8_000, daysLate: 15 },
      { what: 'charge', number: null, note: 'Pan', date: '2026-06-01', dueDate: null, amountMinor: 3_000, pendingMinor: 3_000, daysLate: 0 },
    ]);
    expect(s.aging).toEqual({ current: 3_000, d30: 8_000, d60: 0, d90: 0, older: 0 });
  });

  it('entre dos fechas, lo de antes va en el saldo inicial y lo de después no cuenta', () => {
    const s = buildStatement(book, { side: 'owed', from: '2026-05-10', to: '2026-06-01' });
    expect(s).toMatchObject({ openingMinor: 11_800, chargesMinor: 3_000, paymentsMinor: 1_800, closingMinor: 13_000 });
    expect(s.lines).toHaveLength(2);
    expect(s.pending.map((p) => [p.pendingMinor, p.daysLate])).toEqual([[10_000, 1], [3_000, 0]]);
    expect(buildStatement(book, { side: 'owed', from: null, to: '2026-06-15' }).lines).toHaveLength(6);
    expect(buildStatement(book, { side: 'owed', from: '2027-01-01', to: '2027-02-01' })).toMatchObject({ openingMinor: 11_000, lines: [], closingMinor: 11_000 });
  });

  it('una cuenta ya saldada enseña su última vuelta, y sin nada queda vacía', () => {
    const s = buildStatement([ledger([charge('2026-01-01', 100), charge('2026-02-01', 70)], [pay('2026-01-02', 100), pay('2026-02-03', 70)])], { side: 'owed', to: '2026-06-15' });
    expect(s.lines.map((l) => l.balanceMinor)).toEqual([70, 0]);
    expect(buildStatement([], { side: 'owe', to: '2026-06-15' })).toMatchObject({ lines: [], closingMinor: 0, pending: [] });
  });

  it('lo perdonado y lo dado por saldado cierran la cuenta en cero', () => {
    const s = buildStatement(
      [
        ledger([charge('2026-01-01', 900)], [pay('2026-01-02', 400)], { on: '2026-03-01', at: '2026-03-01T10', as: 'forgiven' }),
        ledger([charge('2026-02-01', 100)], [pay('2026-02-02', 130)], { on: '2026-04-01', at: '2026-04-01T10', as: 'paid' }),
      ],
      { side: 'owed', from: null, to: '2026-06-15' },
    );
    expect(s.lines.map((l) => [l.what, l.balanceMinor])).toEqual([
      ['charge', 900],
      ['payment', 500],
      ['charge', 600],
      ['payment', 470],
      ['forgiven', -30],
      ['settled', 0],
    ]);
    expect(s.pending).toEqual([]);
  });

  it('como texto: primero lo que se debe', () => {
    const t = (key: string, params: Record<string, string | number> = {}) => `${key.slice('contacts.statement.'.length)}${Object.values(params).map((v) => ` ${v}`).join('')}`;
    const f = { t, money: (m: number) => `$${m}`, date: (d: string) => d.slice(5) };
    const s = buildStatement(book, { side: 'owed', from: '2026-06-01', to: '2026-06-15' });
    expect(statementText(s, { contact: 'Ana', issuer: 'Mi Negocio', footer: 'Gracias' }, f)).toBe(
      [
        'title Ana\nMi Negocio',
        'total_owed $11000 06-15',
        'pending\n• invoice 1: $8000 (was_due 05-31)\n• charge: Pan: $3000',
        'lines\nopening $10000\n06-01 · charge: Pan · +$3000 · balance $13000\n06-05 · credit_note 4 · −$2000 · balance $11000',
        'Gracias',
      ].join('\n\n'),
    );
    expect(statementText(buildStatement([], { side: 'owe', to: '2026-06-15' }), { contact: 'Ana', issuer: '' }, f)).toBe('title Ana\n\ntotal_nothing $0 06-15');
  });

  it('como texto: lo pagado de más se dice a favor, sin signo menos', () => {
    const t = (key: string, params: Record<string, string | number> = {}) => `${key.slice('contacts.statement.'.length)}${Object.values(params).map((v) => ` ${v}`).join('')}`;
    const f = { t, money: (m: number) => `$${m}`, date: (d: string) => d.slice(5) };
    const paid = [ledger([charge('2026-06-01', 100), charge('2026-06-10', 20)], [pay('2026-06-05', 150)])];
    const text = (from: string | null) => statementText(buildStatement(paid, { side: 'owed', from, to: '2026-06-15' }), { contact: 'Ana', issuer: '' }, f);
    expect(text(null)).toContain('06-05 · payment · −$150 · balance_credit $50');
    expect(text('2026-06-06')).toContain('opening_credit $50\n06-10 · charge · +$20 · balance_credit $30');
    expect(text(null)).not.toContain('$-');
  });
});
