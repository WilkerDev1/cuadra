// Lectores de estados de cuenta, con archivos inventados pero con la forma de los de verdad (__fixtures__).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isDomainError } from '../errors';
import type { Currency } from '../types';
import { MAX_STATEMENT_BYTES } from './limits';
import { readStatement, type StatementSource } from './read';
import type { ParsedStatement, StatementLayout } from './types';
import { cpuNow } from '../../test/cpu';

const DOP: Currency = { code: 'DOP', minorDigits: 2 };
const TODAY = '2026-06-30';
const file = (name: string): StatementSource => ({ kind: 'bytes', bytes: new Uint8Array(readFileSync(join(import.meta.dirname, '__fixtures__', name))) });
const read = (source: StatementSource, layout?: StatementLayout): ParsedStatement[] => readStatement(source, { currency: DOP, today: TODAY, layout });
const one = (source: StatementSource, layout?: StatementLayout): ParsedStatement => {
  const all = read(source, layout);
  expect(all).toHaveLength(1);
  return all[0]!;
};
const text = (t: string): StatementSource => ({ kind: 'text', text: t });
const brief = (s: ParsedStatement) => s.lines.map((l) => [l.date, l.amountMinor, l.description, l.reference]);
const codes = (s: ParsedStatement) => s.notes.map((n) => n.code);
const reasonOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    if (isDomainError(e) && e.code === 'statement_file_invalid') return e.details?.['reason'];
    throw e;
  }
  return 'no falló';
};

describe('CSV de banco', () => {
  it('con preámbulo, débito y crédito, saldo y totales', () => {
    const s = one(file('banco-debito-credito.csv'));
    expect(s).toMatchObject({ format: 'csv', account: { number: '000-123456-7' }, fromDate: '2026-06-02', throughDate: '2026-06-15', openingMinor: 25_000_00, closingMinor: 40_959_25 });
    expect(brief(s)).toEqual([
      ['2026-06-02', 8_500_00, 'DEPOSITO EN EFECTIVO SUC. CENTRO', '00045121'],
      ['2026-06-05', -3_240_50, 'PAGO SERVICIO ELECTRICIDAD', '00045333'],
      ['2026-06-05', -1_125_25, 'COMPRA TARJETA SUPERMERCADO EL SOL', '00045390'],
      ['2026-06-12', 12_000_00, 'TRANSFERENCIA RECIBIDA JUANA EJEMPLO', '00046002'],
      ['2026-06-15', -175_00, 'COMISION POR MANEJO DE CUENTA', '00046110'],
    ]);
    expect(s.notes).toEqual([]);
    expect(s.table?.layout).toMatchObject({ delimiter: ',', headerRow: 4, amount: { mode: 'split', inColumn: 4, outColumn: 3 }, signs: 'as_is', balance: 5 });
  });

  it('con punto y coma, coma decimal y lo más nuevo primero', () => {
    const s = one(file('banco-punto-y-coma.csv'));
    expect(brief(s)).toEqual([
      ['2026-06-01', -3_00, 'COMISION', ''],
      ['2026-06-09', -1_018_75, 'COMPRA FERRETERIA LA TUERCA', ''],
      ['2026-06-18', -45_30, 'RECIBO AGUA', ''],
      ['2026-06-30', 2_150_00, 'NOMINA JUNIO; EMPRESA EJEMPLO', ''],
    ]);
    expect(s.table?.layout).toMatchObject({ delimiter: ';', amountLocale: 'es-ES' });
    expect([s.openingMinor, s.closingMinor]).toEqual([null, null]);
  });

  it('con montos sin signo: lo dice el saldo; y mes delante', () => {
    const s = one(file('banco-sin-signo.csv'));
    expect(s.lines.map((l) => [l.date, l.amountMinor])).toEqual([
      ['2026-06-03', 1_200_00],
      ['2026-06-14', -80_25],
      ['2026-06-20', -40_00],
      ['2026-06-28', 10_25],
    ]);
    expect(s).toMatchObject({ openingMinor: 500_00, closingMinor: 1_590_00 });
    expect(s.table?.layout).toMatchObject({ signs: 'by_balance', date: { format: 'MM/dd/yyyy' } });
  });

  it('con la letra D o C en su columna', () => {
    expect(brief(one(file('banco-tipo.csv')))).toEqual([
      ['2026-06-01', 5_000_00, 'Abono intereses', '778120'],
      ['2026-06-04', -750_00, 'Retiro cajero 114', '778190'],
      ['2026-06-09', -1_250_00, 'Cheque 000321', '778233'],
    ]);
  });

  it('sin cabeceras', () => {
    const s = one(file('banco-sin-cabecera.csv'));
    expect(s.table?.layout.headerRow).toBeNull();
    expect(brief(s)).toEqual([
      ['2026-06-01', 1_500_00, 'DEPOSITO', ''],
      ['2026-06-03', -320_00, 'PAGO INTERNET', ''],
      ['2026-06-22', -95_50, 'FARMACIA', ''],
    ]);
  });

  it('de una tarjeta con las compras en positivo: el saldo lo delata y se invierte', () => {
    const s = one(file('tarjeta.csv'));
    expect(s.lines.map((l) => l.amountMinor)).toEqual([-1_850_00, -3_000_00, 4_850_00]);
    expect(s.table?.layout.signs).toBe('inverted');
    expect(s).toMatchObject({ openingMinor: 0, closingMinor: 0 });
  });

  it('de una tarjeta sin columna de saldo: lo delata lo que había al abrir y al cerrar', () => {
    const card = (closing: string) => text(['Balance anterior,,1000.00', 'Fecha,Concepto,Monto', '03/06/2026,Ferretería El Clavo,1850.00', '05/06/2026,Pago recibido,-500.00', `Balance al corte,,${closing}`].join('\n'));
    // Debía 1,000.00 y pasa a deber 2,350.00: la compra resta, aunque venga en positivo.
    const owed = one(card('-350.00'));
    expect(owed.table?.layout.signs).toBe('inverted');
    expect(owed.lines.map((l) => l.amountMinor)).toEqual([-1_850_00, 500_00]);
    // Si las cuentas salen con los signos como vienen, no se toca nada.
    const kept = one(card('2350.00'));
    expect(kept.table?.layout.signs).toBe('as_is');
    expect(kept.lines.map((l) => l.amountMinor)).toEqual([1_850_00, -500_00]);
  });

  it('una hoja de Excel (fechas y números de verdad) se lee igual', () => {
    const s = one({
      kind: 'rows',
      rows: [
        ['Estado de cuenta', null, null, null],
        ['Fecha', 'Detalle', 'Retiros', 'Depósitos'],
        [new Date(Date.UTC(2026, 5, 2)), 'Compra', 125.5, null],
        [new Date(Date.UTC(2026, 5, 9)), 'Depósito', null, 0.1 + 0.2],
      ],
    });
    expect(s.format).toBe('xlsx');
    expect(brief(s)).toEqual([
      ['2026-06-02', -125_50, 'Compra', ''],
      ['2026-06-09', 30, 'Depósito', ''],
    ]);
  });

  it('«Débito/Crédito» en una columna son montos con signo, y una cabecera desconocida se deduce por lo que trae', () => {
    expect(one(text('F. Mov,Débito/Crédito,Leyenda\n13/06/2026,-20.00,Peaje\n14/06/2026,50.00,Abono\n')).lines.map((l) => l.amountMinor)).toEqual([-20_00, 50_00]);
  });

  it('se puede corregir la lectura: el mapeo dado manda', () => {
    const csv = text('Fecha,Detalle,A,B\n03/04/2026,Uno,10.00,\n04/04/2026,Dos,,5.00\n');
    const guess = one(csv);
    expect(guess.lines.map((l) => [l.date, l.amountMinor])).toEqual([
      ['2026-04-03', -10_00],
      ['2026-04-04', 5_00],
    ]);
    const layout: StatementLayout = { ...guess.table!.layout, date: { column: 0, format: 'MM/dd/yyyy' }, amount: { mode: 'split', inColumn: 2, outColumn: 3 } };
    const fixed = one(csv, layout);
    expect(fixed.lines.map((l) => [l.date, l.amountMinor])).toEqual([
      ['2026-03-04', 10_00],
      ['2026-04-04', -5_00],
    ]);
    expect(fixed.table?.layout).toEqual(layout);
  });

  it('si no se encuentran las columnas, se enseña la tabla para señalarlas en vez de fallar', () => {
    const s = one(text('a,b,c\nuno,dos,tres\ncuatro,cinco,seis\n'));
    expect(s.lines).toEqual([]);
    expect(s.notes).toEqual([{ code: 'columns_unknown', missing: ['date', 'amount'] }]);
    expect(s.table).toMatchObject({ headers: ['a', 'b', 'c'], rowCount: 3 });
  });

  it('las filas ilegibles se cuentan y se enseñan', () => {
    const s = one(text('Fecha,Descripción,Monto\n01/06/2026,Bien,10.00\nayer mismo,Mal,20.00\n03/06/2026,Peor,1O.00\n04/06/2026,Bien,-7.00\n05/06/2026,Bien,-8.00\n06/06/2026,Bien,-9.00\n'));
    expect(s.lines).toHaveLength(4);
    expect(s.skipped).toEqual([
      { row: 3, text: 'ayer mismo Mal 20.00', reason: 'no_date' },
      { row: 4, text: '03/06/2026 Peor 1O.00', reason: 'invalid_amount' },
    ]);
    expect(s.notes).toContainEqual({ code: 'rows_skipped', count: 2 });
  });

  it('en windows-1252 y en UTF-16', () => {
    const csv = 'Fecha,Descripción,Monto\n01/06/2026,Peluquería Ñandú,-10.00\n';
    const latin = Uint8Array.from([...csv].map((c) => c.charCodeAt(0)));
    expect(one({ kind: 'bytes', bytes: latin }).lines[0]?.description).toBe('Peluquería Ñandú');
    const wide = new Uint8Array(2 + csv.length * 2);
    wide.set([0xff, 0xfe]);
    [...csv].forEach((c, i) => new DataView(wide.buffer).setUint16(2 + i * 2, c.charCodeAt(0), true));
    expect(one({ kind: 'bytes', bytes: wide }).lines[0]?.description).toBe('Peluquería Ñandú');
  });
});

describe('repetidas', () => {
  it('la misma línea dos veces, con el saldo de testigo, se quita y se dice', () => {
    const s = one(text('Fecha,Descripción,Monto,Saldo\n01/06/2026,A,-10.00,90.00\n02/06/2026,B,-20.00,70.00\n02/06/2026,B,-20.00,70.00\n03/06/2026,B,-20.00,50.00\n'));
    expect(s.lines).toHaveLength(3);
    expect(s.notes).toEqual([{ code: 'repeated_dropped', count: 1 }]);
  });
  it('dos compras iguales sin saldo se conservan y se avisa', () => {
    const s = one(text('Fecha,Descripción,Monto\n01/06/2026,Café,-10.00\n01/06/2026,Café,-10.00\n03/06/2026,Pan,-20.00\n'));
    expect(s.lines).toHaveLength(3);
    expect(s.notes).toEqual([{ code: 'repeated_kept', count: 1 }]);
  });
  it('el mismo texto pegado dos veces cuenta una', () => {
    const body = '01/06/2026,A,-10.00\n02/06/2026,B,-20.00\n03/06/2026,C,-30.00\n';
    const s = one(text(`Fecha,Descripción,Monto\n${body}Fecha,Descripción,Monto\n${body}`));
    expect(s.lines).toHaveLength(3);
    expect(s.notes).toEqual([{ code: 'repeated_dropped', count: 3 }]);
  });
});

describe('OFX, QIF, CAMT y MT940', () => {
  it('OFX 1: etiquetas sin cerrar, coma decimal, FITID repetido', () => {
    const s = one(file('ofx1.ofx'));
    expect(s).toMatchObject({ format: 'ofx', account: { number: '0001234567', currency: 'DOP' }, fromDate: '2026-06-01', throughDate: '2026-06-30', closingMinor: 31_669_25, openingMinor: 20_000_00 });
    expect(brief(s)).toEqual([
      ['2026-06-03', 15_000_00, 'TRANSFERENCIA DE JUANA Pago factura 118', ''],
      ['2026-06-10', -2_350_75, 'CHEQUE', '000321'],
      ['2026-06-18', -980_00, 'FERRETERIA P&G', ''],
    ]);
    expect(s.lines[0]?.bankId).toBe('A-1');
    expect(codes(s)).toEqual(['repeated_dropped']);
  });
  it('OFX 2: XML de una tarjeta', () => {
    const s = one(file('ofx2.ofx'));
    expect(s).toMatchObject({ account: { number: 'XXXXXXXXXXXX4321' }, fromDate: '2026-05-15', throughDate: '2026-06-14', closingMinor: -4_300_00, openingMinor: -6_100_00 });
    expect(brief(s).map((l) => l[2])).toEqual(['SUPERMERCADO EL SOL', 'PAGO RECIBIDO']);
  });
  it('QIF: saldo inicial, partes de un movimiento y mes delante', () => {
    const s = one(file('quicken.qif'));
    expect(s).toMatchObject({ format: 'qif', account: { name: 'Cuenta corriente' }, openingMinor: 10_000_00, closingMinor: 13_050_50 });
    expect(brief(s)).toEqual([
      ['2026-06-03', -1_250_00, 'Imprenta Rápida Tarjetas de presentación', '1042'],
      ['2026-06-28', 4_300_50, 'Depósito', ''],
    ]);
  });
  it('CAMT.053: con quién fue, referencia, y lo pendiente se deja fuera', () => {
    const s = one(file('banco.camt053.xml'));
    expect(s).toMatchObject({ format: 'camt', account: { number: 'ES0000000000000000000001', currency: 'EUR' }, fromDate: '2026-06-01', throughDate: '2026-06-30', openingMinor: 1_500_00, closingMinor: 1_920_10 });
    expect(brief(s)).toEqual([
      ['2026-06-08', 500_10, 'Taller Ejemplo SL Factura 2026/014', 'FAC-2026-014'],
      ['2026-06-19', -80_00, 'Recibo de luz', 'R-101'],
    ]);
    expect(s.skipped).toEqual([{ row: 3, text: 'Compra pendiente', reason: 'pending' }]);
  });
  it('MT940: los días de una cuenta se juntan; una anulación de débito entra', () => {
    const s = one(file('banco.mt940'));
    expect(s).toMatchObject({ format: 'mt940', account: { number: '999/0001234567', currency: 'DOP' }, openingMinor: 10_000_00, closingMinor: 15_000_00, throughDate: '2026-06-04', notes: [] });
    expect(brief(s)).toEqual([
      ['2026-06-02', 5_000_00, 'Juana Ejemplo Pago factura 118', 'FAC118'],
      ['2026-06-03', -1_250_50, 'CHEQUE PAGADO EN VENTANILLA', '321'],
      ['2026-06-04', 1_250_50, 'BANCO EJEMPLO Cheque 321 devuelto', '321'],
    ]);
  });
  it('un OFX con dos cuentas da dos estados', () => {
    const st = (id: string, bal: string) => `<STMTRS><CURDEF>DOP<BANKACCTFROM><ACCTID>${id}</BANKACCTFROM><BANKTRANLIST></BANKTRANLIST><LEDGERBAL><BALAMT>${bal}<DTASOF>20260630</LEDGERBAL></STMTRS>`;
    expect(read(text(`<OFX>${st('1', '10.00')}${st('2', '20.00')}</OFX>`)).map((s) => [s.account.number, s.closingMinor])).toEqual([
      ['1', 10_00],
      ['2', 20_00],
    ]);
  });
});

describe('texto pegado', () => {
  it('un movimiento por renglón, con saldo y descripciones partidas', () => {
    const s = one(file('pegado-un-renglon.txt'));
    expect(s).toMatchObject({ format: 'text', account: { number: '****4567' }, openingMinor: 12_000_00, closingMinor: 12_500_00, notes: [] });
    expect(brief(s)).toEqual([
      ['2026-06-01', -1_500_00, 'COMPRA SUPERMERCADO EL SOL', ''],
      ['2026-06-02', 4_000_00, 'TRANSFERENCIA DE JUANA EJEMPLO REF. 889911', '889911'],
      ['2026-06-15', -2_000_00, 'RETIRO CAJERO SUC. CENTRO', ''],
    ]);
  });
  it('agrupado por día, con «Hoy» y «Ayer»', () => {
    expect(brief(one(file('pegado-por-dia.txt')))).toEqual([
      ['2026-06-15', -640_00, 'Farmacia', ''],
      ['2026-06-15', -1_875_40, 'Supermercado El Sol', ''],
      ['2026-06-29', 3_000_00, 'Transferencia recibida Pedro Ejemplo', ''],
      ['2026-06-30', -250_00, 'Cafetería La Esquina', ''],
    ]);
  });
  it('con la fecha debajo del monto', () => {
    expect(brief(one(file('pegado-fecha-debajo.txt')))).toEqual([
      ['2026-06-10', 5_000_00, 'Depósito', ''],
      ['2026-06-12', -1_200_00, 'Movimientos Supermercado El Sol', ''],
    ]);
  });
  it('copiado de una tabla, con tabuladores', () => {
    const s = one(file('pegado-columnas.txt'));
    expect(s).toMatchObject({ format: 'text', openingMinor: 10_000_00, closingMinor: 10_800_00 });
    expect(s.lines.map((l) => [l.date, l.amountMinor])).toEqual([
      ['2026-06-10', -1_200_00],
      ['2026-06-12', 2_000_00],
    ]);
  });
  it('sin año es el más reciente que no caiga en el futuro', () => {
    expect(one(text('28 dic\nCena\n-RD$ 900.00\n3 ene\nPan\n-RD$ 50.00\n')).lines.map((l) => l.date)).toEqual(['2025-12-28', '2026-01-03']);
  });
  it('sin signo ni saldo, se deduce por las palabras y se avisa', () => {
    const s = one(text('01/06/2026 COMPRA TIENDA 500.00\n02/06/2026 DEPOSITO 800.00\n'));
    expect(s.lines.map((l) => l.amountMinor)).toEqual([-500_00, 800_00]);
    expect(s.notes).toEqual([{ code: 'signs_guessed', count: 2 }]);
  });
});

describe('archivos equivocados, hostiles o enormes', () => {
  const bytes = (...b: number[]): StatementSource => ({ kind: 'bytes', bytes: Uint8Array.from([...b, ...Array.from({ length: 40 }, () => 1)]) });
  it.each([
    ['vacío', text(' \n '), 'empty'],
    ['filas vacías', { kind: 'rows', rows: [[null, '']] } as StatementSource, 'empty'],
    ['Excel', bytes(0x50, 0x4b, 3, 4), 'excel'],
    ['Excel viejo', bytes(0xd0, 0xcf, 0x11, 0xe0), 'excel_old'],
    ['PDF', text('%PDF-1.7 …'), 'pdf'],
    ['foto', bytes(0xff, 0xd8, 0xff), 'image'],
    ['binario', bytes(9, 0, 0, 0), 'unknown'],
    ['página web', text('<!DOCTYPE html><html><body>Hola</body></html>'), 'html'],
    ['otro XML', text('<?xml version="1.0"?><rss/>'), 'unknown'],
    ['prosa', text('Hola, te mando el estado de cuenta mañana.\nSaludos.'), 'unknown'],
    ['inversiones', text('!Type:Invst\nD6/1/26\n^\n'), 'investment'],
    ['OFX cortado', text('OFXHEADER:100\n'), 'broken'],
    ['OFX sin nada', text('<OFX><STMTRS><CURDEF>DOP</STMTRS></OFX>'), 'no_lines'],
    ['etiqueta sin cerrar', text('<Document><BkToCstmrStmt><Stmt><Id'), 'broken'],
    ['MT940 con saldo ilegible', text(':20:X\n:25:1\n:60F:ZZZ\n'), 'broken'],
  ])('%s', (_, source, reason) => {
    expect(reasonOf(() => read(source))).toBe(reason);
  });

  it('un DTD con entidades (bomba) no se lee', () => {
    const xml = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><Document><BkToCstmrStmt>&b;</BkToCstmrStmt></Document>';
    expect(reasonOf(() => read(text(xml)))).toBe('broken');
  });
  it('anidado sin fin', () => {
    expect(reasonOf(() => read(text(`<Document><BkToCstmrStmt>${'<a>'.repeat(50_000)}`)))).toBe('broken');
  });
  it('demasiado grande o con demasiadas líneas', () => {
    expect(reasonOf(() => read(text('x'.repeat(MAX_STATEMENT_BYTES + 1))))).toBe('too_large');
    expect(reasonOf(() => read(text(`Fecha,Monto\n${'01/06/2026,1.00\n'.repeat(50_000)}`)))).toBe('too_many_lines');
    expect(reasonOf(() => read(text(`Fecha,Monto\n${'01/06/2026,1.00\n'.repeat(25_000)}`)))).toBe('too_many_lines');
  });
  it.each([
    ['una sola línea de comas', ','.repeat(3_000_000)],
    ['una sola línea de cifras', '1'.repeat(3_000_000)],
    ['espacios', `x${' '.repeat(3_000_000)}x`],
    ['comillas sin cerrar', `Fecha,Monto\n"${'01/06/2026,1.00\n'.repeat(15_000)}`],
    ['montos larguísimos', `01/06/2026 ${'1,1'.repeat(300)}\n`.repeat(8_000)],
    ['menores que', `<OFX>${'<'.repeat(200_000)}`],
    ['etiquetas a medias', `<OFX>${'<a '.repeat(200_000)}`],
    ['cierres sin apertura', `<OFX>${'</a>'.repeat(300_000)}`],
  ])('no se cuelga con %s', (_, content) => {
    const start = cpuNow();
    try {
      read(text(content));
    } catch (e) {
      if (!isDomainError(e)) throw e;
    }
    expect(cpuNow() - start).toBeLessThan(4_000);
  });
  it('una celda enorme se recorta y los caracteres de control desaparecen', () => {
    const s = one(text(`Fecha,Descripción,Monto\n01/06/2026,"A\u0000\u202EB ${'z'.repeat(1_000_000)}",-1.00\n02/06/2026,ok,-2.00\n`));
    expect(s.lines[0]!.description.length).toBeLessThanOrEqual(500);
    expect(s.lines[0]!.description).toMatch(/^A B z/);
  });
  it('montos que no caben en un entero seguro no pasan', () => {
    const s = one(text('Fecha,Descripción,Monto\n01/06/2026,A,99999999999999999999.00\n02/06/2026,B,-2.00\n03/06/2026,C,-2.00\n04/06/2026,D,-2.00\n'));
    expect(s.skipped[0]?.reason).toBe('invalid_amount');
  });
});
