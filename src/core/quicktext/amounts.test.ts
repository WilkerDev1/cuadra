// Montos: qué se lee, qué se confunde con dinero y qué se deja vacío.
import { describe, expect, it } from 'vitest';
import { one } from './quicktext.fixture';

const amount = (text: string) => one(text).amountMinor?.value ?? null;

describe('formas de escribir un monto', () => {
  it.each([
    ['luz 1500', 150_000],
    ['luz 1,500', 150_000],
    ['luz 1.500', 150_000],
    ['luz 1.500,50', 150_050],
    ['luz 1,500.50', 150_050],
    ['luz RD$ 1,250.00', 125_000],
    ['luz RD$1250', 125_000],
    ['luz $75.5', 7_550],
    ['luz 75,5', 7_550],
    ['luz 0.50', 50],
    ['luz 1,250,000', 125_000_000],
    ['luz 1.250.000', 125_000_000],
    ['luz 1.250.000,75', 125_000_075],
    ["luz 1'500", 150_000],
    ['luz 1.5k', 150_000],
    ['luz 15k', 1_500_000],
    ['luz 1,5 K', 150_000],
    ['luz 2 mil', 200_000],
    ['luz 2.5 mil', 250_000],
    ['luz 25 mil pesos', 2_500_000],
    ['luz 2 mil 500', 250_000],
    ['luz 2 mil quinientos', 250_000],
    ['luz 1.2 millones', 120_000_000],
    ['luz 1 millón 200 mil', 120_000_000],
    ['luz 2 millones de pesos', 200_000_000],
    ['luz mil quinientos', 150_000],
    ['luz mil quinientos pesos', 150_000],
    ['luz treinta y cinco mil', 3_500_000],
    ['luz doscientos cincuenta', 25_000],
    ['luz veinte pesos', 2_000],
    ['luz quinientas veinte y cinco', 52_500],
    ['luz dos millones trescientos mil', 230_000_000],
    ['luz 500 pesos', 50_000],
    ['luz 500 pesos con 25 centavos', 50_025],
    ['luz 500$', 50_000],
    ['luz DOP 500', 50_000],
    ['luz 1500 + 350', 185_000],
    ['luz 1500+350.50', 185_050],
    ['luz por 90,071,992,547,409.91', 9_007_199_254_740_991],
  ])('%s', (text, minor) => expect(amount(text)).toBe(minor));

  it('nunca pasa por flotantes: 0.1 + 0.2 y 1.15 mil son exactos', () => {
    expect(amount('luz 0.1 + 0.2')).toBe(30);
    expect(amount('luz 1.15 mil')).toBe(115_000);
    expect(amount('luz 4.35k')).toBe(435_000);
  });

  it('respeta los decimales de la moneda', () => {
    const clp = { currency: { code: 'CLP', minorDigits: 0 } as const };
    expect(one('luz 1.500', clp).amountMinor?.value).toBe(1_500);
    expect(one('luz 1500.00', clp).amountMinor?.value).toBe(1_500);
    expect(one('luz 1500.50', clp).amountMinor).toBeNull();
    expect(one('luz 12.500', { currency: { code: 'KWD', minorDigits: 3 } }).amountMinor?.value).toBe(12_500);
  });
});

describe('números que no son el monto', () => {
  it.each([
    ['fecha corta', 'pagué luz 15/11 1500', 150_000],
    ['fecha larga', 'pagué luz 15/11/2026 1500', 150_000],
    ['fecha con guiones', 'pagué luz 2026-11-15 1500', 150_000],
    ['el 15', 'pagué luz el 15 1500', 150_000],
    ['día y mes', 'el 3 de noviembre pagué 800 de agua', 80_000],
    ['hace días', 'hace 3 días pagué 800 de agua', 80_000],
    ['mes con año', 'alquiler diciembre 2026 15000', 1_500_000],
    ['hora', 'taxi 3:45 pm 250', 25_000],
    ['hora corta', 'taxi 10am 250', 25_000],
    ['teléfono', 'recarga 809-555-0134 200', 20_000],
    ['teléfono entre paréntesis', 'recarga (809) 555-0134 200', 20_000],
    ['teléfono seguido', 'recarga 8095550134 200', 20_000],
    ['teléfono sin zona', 'recarga al cel 5550134 200', 20_000],
    ['el recibo del teléfono', 'telefono 400', 40_000],
    ['el recibo del celular', 'pagué el celular 1500', 150_000],
    ['tarjeta', 'compra tarjeta *4321 RD$ 300', 30_000],
    ['terminada en', 'compra con tarjeta terminada en 4321 por 300', 30_000],
    ['balance', 'compra 300, balance disponible 12,500.00', 30_000],
    ['saldo después', 'compra RD$ 300.00. Tu saldo es RD$ 9,000.00', 30_000],
    ['disponible detrás', 'compra RD$ 300.00, RD$ 9,000.00 disponibles', 30_000],
    ['NCF', 'cemento NCF B0100000123 1800', 180_000],
    ['factura', 'cemento factura 4471 1800', 180_000],
    ['número con almohadilla', 'pedido #2231 cemento 1800', 180_000],
    ['código largo', 'cemento 1800 aut. 009812', 180_000],
    ['cantidad', '2 cafés 150', 15_000],
    ['cantidad y medida', '5 galones de gasolina 1450', 145_000],
    ['cantidad con palabra', 'dos refrescos 150', 15_000],
    ['porcentaje', 'cemento 1800 con 18% de ITBIS', 180_000],
    ['por ciento', 'cemento 1800 con 18 por ciento', 180_000],
    ['comisión aparte', 'transferí 5000 a Juan, comisión 25', 500_000],
    ['cuotas', 'nevera cuota 3/12 4500', 450_000],
    ['mesa', 'mesa 4 1850', 185_000],
    ['fracción', '1/2 libra de queso 180', 18_000],
    ['total entre varios', 'arroz 300 aceite 450 total 750', 75_000],
    ['con moneda entre varios', '20 fundas 12 vasos RD$ 640', 64_000],
  ])('%s', (_, text, minor) => expect(amount(text)).toBe(minor));
});

describe('ante la duda, vacío', () => {
  it.each([
    ['dos montos', 'luz 500 y agua 300', 'several_amounts', [50_000, 30_000]],
    ['precio por unidad', '3 cajas a 500', 'unclear_amount', [300, 50_000]],
    ['cada uno', '3 refrescos 50 c/u', 'unclear_amount', [300, 5_000]],
    ['solo la tarjeta', 'compra tarjeta 4321', 'unclear_amount', [432_100]],
    ['solo el balance', 'balance disponible RD$ 9,000.00', 'unclear_amount', [900_000]],
    ['solo la factura', 'pagué factura 1500', 'unclear_amount', [150_000]],
    ['aproximado', 'gasté mil y pico', 'unclear_amount', [100_000]],
    ['otra moneda', 'dominio web US$ 12.00', 'foreign_currency', []],
    ['otra moneda en palabras', 'dominio web 12 dólares', 'foreign_currency', []],
  ] as const)('%s', (_, text, doubt, options) => {
    const d = one(text);
    expect(d.amountMinor).toBeNull();
    expect(d.doubts).toContain(doubt);
    expect(d.missing).toContain('amount');
    expect(d.amountOptions.map((o) => o.minor)).toEqual(options);
  });

  it.each([
    'hola, ¿cómo estás?', 'mil gracias', 'llámame al 809-555-0134', 'Tu código es 482913', '100% seguro', '1,50,000 luz', '1.2.3', 'nos vemos a las 3', 'el 15 de noviembre',
    'B0100000123', 'luz 0', 'luz 0.00', 'luz 99999999999999999999.00', '5 galones de gasolina', 'dos refrescos', '1/2',
  ])('sin monto: %s', (text) => expect(amount(text)).toBeNull());
});
