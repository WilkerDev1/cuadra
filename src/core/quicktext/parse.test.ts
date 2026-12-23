// De la frase al borrador: tipo, cuentas, campos, concepto, varias líneas, avisos y costumbres del libro.
import { describe, expect, it } from 'vitest';
import { brief, CTX, field, list, one, read } from './quicktext.fixture';
import { QUICK_TEXT_MAX_ENTRIES } from './index';
import { cpuNow } from '../../test/cpu';

describe('una frase', () => {
  it('«pagué 1,500 de luz ayer con Banco» queda completo y señala cada trozo', () => {
    const text = 'pagué 1,500 de luz ayer con Banco';
    const d = one(text);
    expect(brief(d)).toEqual({ kind: 'expense', amount: 150_000, date: '2026-12-21', account: 'banco', to: null, text: 'Luz', category: 'Electricidad' });
    expect(d.missing).toEqual([]);
    const cut = (s: { start: number; end: number }) => text.slice(s.start, s.end);
    expect(d.kind!.spans.map(cut)).toEqual(['pagué']);
    expect(d.amountMinor!.spans.map(cut)).toEqual(['1,500']);
    expect(d.date!.spans.map(cut)).toEqual(['ayer']);
    expect(d.accountId!.spans.map(cut)).toEqual(['Banco']);
    expect(d.description!.spans.map(cut)).toEqual(['luz']);
    expect(d.values['Categoría']!.spans.map(cut)).toEqual(['luz']);
  });

  it.each([
    ['compré fundas 300', 'expense', 'Fundas'],
    ['gasté 300 en fundas', 'expense', 'Fundas'],
    ['hoy le pagué 300 a la vecina', 'expense', 'Vecina'],
    ['gasto fundas 300', 'expense', 'Fundas'],
    ['compra de fundas 300', 'expense', 'Compra de fundas'],
    ['vendí 300 de queso', 'income', 'Queso'],
    ['cobré 300 de la clase', 'income', 'Clase'],
    ['me pagaron 300 por la clase', 'income', 'Clase'],
    ['ya me depositaron 300 de la clase', 'income', 'Clase'],
    ['me han pagado la clase 300', 'income', 'Clase'],
    ['me cobraron 300 de comisión', 'expense', 'Comisión'],
    ['nos cobraron 300 de comisión', 'expense', 'Comisión'],
    ['recibí 300 de la clase', 'income', 'Clase'],
    ['venta de queso 300', 'income', 'Venta de queso'],
    ['entrada 300 clase', 'income', 'Clase'],
    ['compré cobre 300', 'expense', 'Cobre'],
    ['-300 fundas', 'expense', 'Fundas'],
    ['+300 clase', 'income', 'Clase'],
    ['anota que pagué fundas 300', 'expense', 'Fundas'],
    ['pasé 300 a Juan', 'expense', 'Juan'],
  ])('tipo y concepto: %s', (text, kind, concept) => {
    const d = one(text);
    expect(d.kind?.value).toBe(kind);
    expect(d.description?.value).toBe(concept);
    expect(d.amountMinor?.value).toBe(30_000);
  });

  it.each(['fundas 300', 'entrada al cine 300', 'no pagué las fundas 300', 'no pagué la luz 300', 'vendí queso y pagué fundas 300', 'debo 300 de fundas'])('sin tipo claro: %s', (text) => {
    expect(one(text).kind).toBeNull();
    expect(one(text).missing).toContain('kind');
  });
});

describe('cuentas y transferencias', () => {
  it.each([
    ['pagué fundas 300 con Caja', 'caja'],
    ['pagué fundas 300 desde el banco', 'banco'],
    ['pagué fundas 300, Banco', 'banco'],
    ['pagué fundas 300 en efectivo', 'caja'],
    ['pagué fundas 300 con la tarjeta', 'tarjeta'],
    ['pagué fundas 300 con tarjeta de credito', 'tarjeta'],
    ['pagué fundas 300 con bamco', 'banco'],
    ['pagué fundas 300 con ahoros', 'ahorros'],
    ['me depositaron 300 en BANCO', 'banco'],
  ])('%s', (text, account) => {
    const d = one(text);
    expect(d.accountId?.value).toBe(account);
    expect(d.kind?.value).not.toBe('transfer');
  });

  it.each(['compré una caja de clavos 300', 'compré 3 cajas de clavos 900', 'pagué fundas 300', 'gasté 300 con Cooperativa'])('no es una cuenta: %s', (text) =>
    expect(one(text).accountId).toBeNull());

  it.each([
    ['pasé 5000 de Caja a Banco', 'caja', 'banco'],
    ['transferí 5,000 desde Banco hacia Ahorros', 'banco', 'ahorros'],
    ['moví 5 mil del banco a la caja', 'banco', 'caja'],
    ['transferencia de Caja a Banco 5000', 'caja', 'banco'],
    ['5000 de Caja a Banco', 'caja', 'banco'],
    ['pagué 5000 de la tarjeta con Banco', 'banco', 'tarjeta'],
    ['pagué la tarjeta 5,000 desde Banco', 'banco', 'tarjeta'],
    ['deposité 5000 en Banco', null, 'banco'],
    ['pasé 5000 a Ahorros', null, 'ahorros'],
    ['saqué 5000 del banco', 'banco', 'caja'],
    ['retiré 5000 del cajero', 'banco', 'caja'],
  ])('transferencia: %s', (text, from, to) => {
    const d = one(text);
    expect(brief(d)).toMatchObject({ kind: 'transfer', amount: 500_000, account: from, to });
    expect(d.missing).toEqual(from === null ? ['account'] : []);
  });

  it('el destino que se dedujo queda marcado para revisar', () => expect(one('saqué 5000 del banco').toAccountId?.confidence).toBe('low'));

  it('con dos cajas, «en efectivo» no elige ninguna', () => {
    const accounts = [...CTX.accounts, { id: 'chica', name: 'Caja chica', type: 'cash', archivedAt: null } as const];
    expect(one('pagué fundas 300 en efectivo', { accounts }).accountId).toBeNull();
    expect(one('pagué fundas 300 con caja chica', { accounts }).accountId?.value).toBe('chica');
    expect(one('pagué fundas 300 con Caja', { accounts }).accountId?.value).toBe('caja');
  });
});

describe('campos', () => {
  it.each([
    ['pagué la electricidad 300', 'Electricidad', 'medium'],
    ['pagué electrisidad 300', 'Electricidad', 'low'],
    ['pagué internet 300', 'Internet y teléfono', 'medium'],
    ['gasolina 300', 'Transporte y combustible', 'medium'],
    ['pagué una cosa 300, categoría: Agua', 'Agua', 'high'],
    ['vendí 300', 'Ventas', 'medium'],
  ])('categoría: %s', (text, optionId, confidence) => {
    const d = one(text);
    expect(d.values['Categoría']).toMatchObject({ value: list(optionId), confidence });
  });

  it('una categoría de salida dice el tipo; una de entrada no se propone en una salida', () => {
    expect(one('gasolina 300').kind).toMatchObject({ value: 'expense', confidence: 'medium' });
    expect(one('pagué ventas 300').values['Categoría']).toBeUndefined();
  });

  it('contacto y método de pago salen del concepto y van a su campo', () => {
    const d = one('pagué 1800 de cemento a ferreteria central por transferencia');
    expect(d.values['Cliente o proveedor']?.value).toEqual(list('Ferretería Central'));
    expect(d.values['Método de pago']?.value).toEqual(list('Transferencia'));
    expect(d.description?.value).toBe('Cemento');
    expect(d.kind?.value).toBe('expense');
  });

  it('solo la persona: sirve de concepto', () => expect(brief(one('me pagó Ana Pérez 500'))).toMatchObject({ kind: 'income', text: 'Ana Pérez', amount: 50_000 }));

  it('un «don» o un «doña» no dicen de quién se habla', () => {
    const fields = [field('Cliente o proveedor', 'list', 'contact', [['Doña Carmen', 'both'], ['Don Rafelito', 'both']])];
    const who = (text: string) => one(text, { fields }).values['Cliente o proveedor']?.value;
    expect([who('cobré a Doña Mercedes 2,000'), who('pagué 300 a don Luis')]).toEqual([undefined, undefined]);
    expect([who('cobré a Carmen 300'), who('cobré a doña Carmen 300'), who('pagué 300 a Rafelito')]).toEqual([list('Doña Carmen'), list('Doña Carmen'), list('Don Rafelito')]);
  });

  it('el número de comprobante va a su campo', () => {
    const d = one('cemento 1800 NCF B0100000123');
    expect(d.values['Comprobante']?.value).toEqual({ type: 'text', value: 'B0100000123' });
    expect(d.description?.value).toBe('Cemento');
  });

  it('no usa campos ni opciones desactivados, ni elige entre dos que empatan', () => {
    const off = [field('Categoría', 'list', 'category', [['Agua', 'out']], { active: false })];
    expect(one('pagué agua 300', { fields: off }).values).toEqual({});
    const tie = [field('Categoría', 'list', 'category', [['Agua potable', 'out'], ['Agua del camión', 'out']])];
    expect(one('pagué agua 300', { fields: tie }).values).toEqual({});
  });
});

describe('costumbres del libro', () => {
  it('mismo concepto: misma categoría, cuenta y método, dicho como costumbre', () => {
    const d = one('hielo para la nevera 300');
    expect(brief(d)).toMatchObject({ kind: 'expense', account: 'caja', category: 'Suministros y empaques' });
    expect(d.accountId?.source).toBe('history');
    expect(d.values['Método de pago']).toMatchObject({ source: 'history', value: list('Efectivo') });
  });
  it('concepto parecido: solo tipo y categoría, con poca seguridad', () => {
    const d = one('hielo 300');
    expect(d.values['Categoría']).toMatchObject({ source: 'history', confidence: 'low' });
    expect(d.accountId).toBeNull();
  });
  it('lo escrito manda sobre la costumbre', () => expect(brief(one('pagué pan del día 300 con Banco'))).toMatchObject({ account: 'banco', category: 'Compra de mercancía' }));
  it('no copia textos como el comprobante', () => expect(one('pan del día 300').values['Comprobante']).toBeUndefined());
  it('un concepto usado de las dos formas no decide', () => expect(one('ajuste 300').kind).toBeNull());
});

describe('varias líneas', () => {
  it('cada renglón es un borrador; las viñetas y los separadores no estorban', () => {
    const r = read('- pagué luz 1500\n• agua 300 ayer\n3. vendí queso 200\n-----\n\ncompré pan 50');
    expect(r.drafts.map((d) => [d.kind?.value, d.amountMinor?.value, d.description?.value])).toEqual([
      ['expense', 150_000, 'Luz'], ['expense', 30_000, 'Agua'], ['income', 20_000, 'Queso'], ['expense', 5_000, 'Pan'],
    ]);
    expect(r.ignored.map((i) => i.reason)).toEqual(['noise']);
  });
  it('un encabezado da la fecha y el tipo de los que siguen', () => {
    const r = read('Gastos de ayer:\nfundas 300\nvasos 200 hoy\n\nVentas del 15:\nqueso 900');
    expect(r.drafts.map((d) => [d.kind?.value, d.date?.value, d.description?.value])).toEqual([
      ['expense', '2026-12-21', 'Fundas'], ['expense', '2026-12-22', 'Vasos'], ['income', '2026-12-15', 'Queso'],
    ]);
  });
  it('la línea del total no se anota dos veces', () => {
    const r = read('fundas 300\nvasos 200\nTotal 500');
    expect(r.drafts).toHaveLength(2);
    expect(r.ignored.map((i) => i.reason)).toEqual(['total']);
  });
  it('un renglón sin monto no se pierde: queda por completar', () => {
    const r = read('fundas 300\nvasos');
    expect(r.drafts[1]).toMatchObject({ amountMinor: null, description: { value: 'Vasos' } });
    expect(r.drafts[1]?.missing).toContain('amount');
  });
  it('conversación exportada: quita la hora y el nombre, usa la fecha', () => {
    const r = read('[20/12/26, 9:15 a. m.] Ana: pagué fundas 300\n21/12/2026, 10:02 - Luis: compré vasos 200');
    expect(r.drafts.map((d) => [d.date?.value, d.amountMinor?.value, d.description?.value])).toEqual([['2026-12-20', 30_000, 'Fundas'], ['2026-12-21', 20_000, 'Vasos']]);
  });
  it('acota lo que lee y lo dice', () => {
    const r = read(Array.from({ length: QUICK_TEXT_MAX_ENTRIES + 5 }, (_, i) => `pan ${i + 100}`).join('\n'));
    expect(r.drafts).toHaveLength(QUICK_TEXT_MAX_ENTRIES);
    expect(r.truncated).toBe(true);
  });
});

describe('renglones en columnas (lo que devuelve una IA)', () => {
  const text = [
    '| fecha | tipo | monto | concepto | cuenta | categoría |', '|---|---|---|---|---|---|', '| 15/11/2026 | salida | 1500.00 | Factura de luz | Banco | Electricidad |',
    '16/11/2026 | entrada | 2300.50 | Clase del sábado | Caja | -', '17/11/2026 | transferencia | 5000 | Depósito | Caja > Banco', '18/11/2026 | salida | ? | Recibo borroso',
  ].join('\n');
  it('lee cada celda por lo que es y salta el encabezado', () => {
    const r = read(text);
    expect(r.drafts.map(brief)).toEqual([
      { kind: 'expense', amount: 150_000, date: '2026-11-15', account: 'banco', to: null, text: 'Factura de luz', category: 'Electricidad' },
      { kind: 'income', amount: 230_050, date: '2026-11-16', account: 'caja', to: null, text: 'Clase del sábado', category: null },
      { kind: 'transfer', amount: 500_000, date: '2026-11-17', account: 'caja', to: 'banco', text: 'Depósito', category: null },
      { kind: 'expense', amount: null, date: '2026-11-18', account: null, to: null, text: 'Recibo borroso', category: null },
    ]);
    expect(r.ignored).toHaveLength(2);
  });
});

describe('avisos pegados o compartidos (ejemplos inventados)', () => {
  it.each([
    [
      'consumo en una línea',
      'Consumo aprobado por RD$ 1,250.00 en SUPERMERCADO EL SOL con tu tarjeta terminada en 4321 el 20/12/2026 3:45 PM. Balance disponible RD$ 18,400.00',
      { kind: 'expense', amount: 125_000, date: '2026-12-20', account: 'tarjeta', text: 'Supermercado El Sol' },
    ],
    [
      'consumo en varias líneas',
      'Notificación de consumo\nMonto: RD$ 865.50\nComercio: FERRETERIA LA LLAVE\nTarjeta: ****4321\nFecha: 19/12/2026\nHora: 10:22\nDisponible: RD$ 9,134.50\nAutorización: 004512',
      { kind: 'expense', amount: 86_550, date: '2026-12-19', account: 'tarjeta', text: 'Ferreteria La Llave' },
    ],
    [
      'transferencia recibida',
      'Has recibido una transferencia de RD$ 5,000.00 de MARIA GOMEZ en tu cuenta terminada en 9876. Referencia 88123456. Balance: RD$ 22,000.00',
      { kind: 'income', amount: 500_000, date: null, account: 'banco', text: 'Maria Gomez' },
    ],
    [
      'transferencia enviada',
      'Transferencia realizada por RD$ 2,300.00 a JUAN SOTO desde tu cuenta *9876 el 18/12/2026. Ref: 7781234',
      { kind: 'expense', amount: 230_000, date: '2026-12-18', account: 'banco', text: 'Juan Soto' },
    ],
    [
      'retiro',
      'Retiro en cajero por RD$ 4,000.00 de tu cuenta *9876 el 17/12/2026. Balance disponible RD$ 1,000.00',
      { kind: 'transfer', amount: 400_000, date: '2026-12-17', to: 'caja' },
    ],
  ])('%s', (_, text, expected) => expect(brief(one(text))).toMatchObject(expected));

  it('la cuenta cuyo nombre lleva los dígitos gana', () => {
    const accounts = [...CTX.accounts, { id: 'otra', name: 'Tarjeta 4321', type: 'card', archivedAt: null } as const];
    expect(one('Consumo aprobado por RD$ 100.00 en TIENDA UNO, tarjeta ****4321. Disponible RD$ 5.00', { accounts }).accountId).toMatchObject({ value: 'otra', confidence: 'high' });
  });
  it('una operación rechazada no es un movimiento', () => {
    const r = read('Transacción declinada por RD$ 1,250.00 en TIENDA UNO con tu tarjeta terminada en 4321. Fondos insuficientes.');
    expect(r.drafts).toEqual([]);
    expect(r.ignored.map((i) => i.reason)).toEqual(['declined']);
  });
  it('dos avisos separados son dos borradores', () => {
    const a = 'Consumo aprobado\nRD$ 100.00 en TIENDA UNO\nTarjeta *4321\nDisponible RD$ 900.00';
    const b = 'Consumo aprobado\nRD$ 200.00 en TIENDA DOS\nTarjeta *4321\nDisponible RD$ 700.00';
    expect(read(`${a}\n\n${b}`).drafts.map((d) => [d.amountMinor?.value, d.description?.value])).toEqual([[10_000, 'Tienda Uno'], [20_000, 'Tienda Dos']]);
  });
});

describe('frases de la calle', () => {
  it.each([
    ['2 fundas de hielo 150', { amount: 15_000, text: '2 fundas de hielo' }],
    ['almuerzo con Ana 450', { amount: 45_000, text: 'Almuerzo con Ana' }],
    ['Uber al aeropuerto RD$650 ayer', { kind: 'expense', amount: 65_000, date: '2026-12-21', text: 'Uber al aeropuerto', category: 'Transporte y combustible' }],
    ['le presté 2 mil a Pedro', { kind: 'expense', amount: 200_000, text: 'Pedro' }],
    ['Pedro me devolvió 2 mil', { kind: 'income', amount: 200_000, text: 'Pedro' }],
    ['renta de diciembre 15,000 desde Banco', { amount: 1_500_000, account: 'banco', text: 'Renta de diciembre', category: 'Alquiler del local' }],
    ['compré un regalo de 1,200 para mamá con la tarjeta', { kind: 'expense', amount: 120_000, account: 'tarjeta', text: 'Regalo para mamá' }],
    ['PAGUE LUZ 1500 AYER', { kind: 'expense', amount: 150_000, date: '2026-12-21', text: 'LUZ' }],
    ['pago nómina quincena 45,000.00 banco', { kind: 'expense', amount: 4_500_000, account: 'banco', category: 'Nómina' }],
    ['ventas del día 12,350', { kind: 'income', amount: 1_235_000, text: 'Ventas del día', category: 'Ventas' }],
    ['me pagaron el préstamo 5000', { kind: 'income', amount: 500_000, category: 'Préstamo recibido' }],
    ['gasolina 1,000 tarjeta', { amount: 100_000, account: 'tarjeta', text: 'Gasolina' }],
    ['1500 luz', { amount: 150_000, text: 'Luz' }],
    ['refrescos 150, hielo', { amount: 15_000, text: 'Refrescos hielo' }],
  ] as const)('%s', (text, expected) => expect(brief(one(text))).toMatchObject(expected));
});

describe('robustez', () => {
  it.each(['', '   \n\n ', '-----', '😀', '\u0000\u200b'])('texto vacío o ruido: %j', (text) => {
    const r = read(text);
    expect(r.drafts.every((d) => d.amountMinor === null)).toBe(true);
  });
  it('mismas palabras con tildes descompuestas dan lo mismo', () => expect(brief(one('pagué el almacén 300'.normalize('NFD')))).toEqual(brief(one('pagué el almacén 300'))));
  it('es determinista y los trozos caen dentro del texto', () => {
    const text = 'pagué 1,500 de luz ayer con Banco\nvendí 3 quesos 900\nConsumo aprobado RD$ 5.00 en X con tarjeta *1234 balance 3';
    const r = read(text);
    expect(read(text)).toEqual(r);
    for (const d of r.drafts) for (const u of [d.kind, d.amountMinor, d.date, d.accountId, d.description]) for (const s of u?.spans ?? []) expect(s.start >= 0 && s.end > s.start && s.end <= r.text.length).toBe(true);
  });
  it('sin cuentas, campos ni sugerencias también lee', () => expect(brief(one('pagué 300 de fundas con Banco', { accounts: [], fields: [], suggestions: [] }))).toMatchObject({ kind: 'expense', amount: 30_000, account: null }));
  it.each(['1'.repeat(20_000), 'a '.repeat(10_000), '1,'.repeat(10_000), 'de '.repeat(6_000), 'mil '.repeat(5_000), 'en a de por '.repeat(1_600), 'consumo tarjeta balance en '.repeat(700)])('un texto enorme no se atasca', (text) => {
    const t0 = cpuNow();
    read(text);
    // Tarda décimas de segundo; el margen es para máquinas muy cargadas y aun así delata un coste cuadrático grave.
    expect(cpuNow() - t0).toBeLessThan(4_000);
  });
});
