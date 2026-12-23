import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import writeXlsx from 'write-excel-file/node';
import { mkdtemp, readFile as readDisk, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sheetsToXlsxBlob } from '../../app/data/sheets';
import { reportToSheets, transactionsToSheet, type ColumnMapping, type ImportPreviewRow } from '../../core';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { assignTarget, byDay, shownCell, mappingFromTargets, optionsOf, targetsFromMapping, type Target } from './logic';
import { readFile, readText, type ReadContext } from './source';

describe('qué es cada columna', () => {
  it('un destino está en una sola columna, y el monto suelta a Entra y Sale', () => {
    const t: Target[] = ['date', 'in', 'out', 'ignore'];
    expect(assignTarget(t, 3, 'date')).toEqual(['ignore', 'in', 'out', 'date']);
    expect(assignTarget(t, 3, 'amount')).toEqual(['date', 'ignore', 'ignore', 'amount']);
    expect(assignTarget(['date', 'amount', 'type'], 1, 'in')).toEqual(['date', 'in', 'ignore']);
  });

  it('lo que se dedujo va y vuelve igual', () => {
    const amounts: ColumnMapping['amount'][] = [
      { mode: 'signed', column: 1 },
      { mode: 'signed', column: 1, positive: 'each' },
      { mode: 'signed', column: 1, positive: 'out' },
      { mode: 'split', inColumn: 1, outColumn: 2 },
      { mode: 'with_type', column: 1, typeColumn: 2, inValues: ['Ingreso'] },
    ];
    for (const amount of amounts) {
      const mapping: ColumnMapping = {
        date: { column: 0, format: 'auto' }, amount, amountLocale: 'auto', description: { column: 3 }, account: { column: 4 }, counterpart: { column: 5 }, notes: { column: 6 }, status: { column: 7 },
        fields: { cat: { column: 8 } }, createMissingOptions: true,
      };
      expect(mappingFromTargets(targetsFromMapping(9, mapping), optionsOf(mapping))).toEqual({ ok: true, mapping });
    }
  });

  it('dice lo que falta, y sin concepto vale la persona o la categoría', () => {
    expect(mappingFromTargets(['ignore', 'type'], optionsOf({}))).toEqual({ ok: false, missing: ['date', 'amount', 'description'] });
    expect(mappingFromTargets(['date', 'amount', 'type', 'description'], optionsOf({}))).toEqual({ ok: false, missing: ['type_values'] });
    expect(mappingFromTargets(['date', 'amount', 'field:quien'], optionsOf({}))).toMatchObject({ ok: true, mapping: { description: { column: 2 } } });
  });
});

const row = (index: number, date: string | null, kind: 'income' | 'expense' = 'expense'): ImportPreviewRow => ({
  index, status: date === null ? 'error' : 'ok', skipByDefault: false, opening: null, transfer: null, issues: [], pendingOptions: [], duplicateOf: null, raw: [],
  draft: date === null ? null : { accountId: 'a', kind, amountMinor: 100, date, description: 'x' },
});

it('por días, lo último primero; suma solo lo que entra', () => {
  const items = byDay([row(0, '2026-06-01'), row(1, '2026-06-03', 'income'), row(2, null), row(3, '2026-06-01')], new Set([0, 1]));
  expect(items.map((i) => (i.type === 'day' ? `${i.date} +${i.in} -${i.out}` : `${i.row.index} ${i.place}`))).toEqual([
    'null +0 -0', '2 only', '2026-06-03 +0 -0', '1 only', '2026-06-01 +0 -100', '0 first', '3 last',
  ]);
});

describe('reconocer lo que llega', () => {
  let h: TestCuadra;
  let ctx: ReadContext;
  let dir: string;
  beforeEach(async () => {
    h = await createTestCuadra();
    dir = await mkdtemp(join(tmpdir(), 'cuadra-origen-'));
    const ws = (await h.cuadra.templates.apply('negocio', { name: 'Prueba' })).value;
    const [account] = await h.cuadra.accounts.list(ws.id);
    ctx = { cuadra: h.cuadra, accountId: account!.id, fields: await h.cuadra.fields.list(ws.id), currency: { code: 'DOP', minorDigits: 2 } };
  });
  afterEach(async () => {
    await h.driver.close();
    await rm(dir, { recursive: true });
  });
  const file = (name: string, content: string | Uint8Array<ArrayBuffer>, type = '') => new File([content], name, { type });

  it('una lista escrita y una tabla pegada', () => {
    expect(readText(ctx, '3 junio gasolina 1,500\nAna me pagó 2,000', 'Lista')).toMatchObject({ ok: true, source: { kind: 'text' } });
    expect(readText(ctx, 'Fecha\tConcepto\tMonto\n01/06/2026\tPan\t-50\n02/06/2026\tVenta\t90', 'Lista')).toMatchObject({ ok: true, source: { kind: 'table', statement: false, raw: { headers: ['Fecha', 'Concepto', 'Monto'] } } });
    expect(readText(ctx, '  \n', 'Lista')).toEqual({ ok: false, reason: 'empty' });
  });

  it('un Excel con portada abre la hoja que se entiende', async () => {
    const path = join(dir, 'libro.xlsx');
    await writeXlsx([
      { sheet: 'Portada', data: [[{ value: 'Mi negocio' }], [{ value: '2026' }]] },
      { sheet: 'Junio', data: [[{ value: 'Fecha' }, { value: 'Concepto' }, { value: 'Monto' }], [{ value: '01/06/2026' }, { value: 'Pan' }, { value: -50 }]] },
    ] as never).toFile(path);
    const result = await readFile(ctx, file('libro.xlsx', new Uint8Array(await readDisk(path))));
    expect(result).toMatchObject({ ok: true, source: { kind: 'table', sheet: 'Junio', raw: { rows: [['01/06/2026', 'Pan', -50]] } } });
  });

  it('un estado de cuenta, en CSV y en OFX', async () => {
    const csv = 'Fecha,Descripción,Débito,Crédito,Balance\n01/06/2026,POS,100.00,,900.00\n02/06/2026,DEP,,50.00,950.00\n03/06/2026,POS,25.00,,925.00\n';
    expect(await readFile(ctx, file('banco.csv', csv))).toMatchObject({ ok: true, source: { statement: true } });
    const ofx = 'OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>DOP<BANKACCTFROM><ACCTID>1</BANKACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260601<TRNAMT>-100.00<FITID>1<NAME>POS SUPER</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>900.00<DTASOF>20260602</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';
    expect(await readFile(ctx, file('banco.ofx', ofx))).toMatchObject({ ok: true, source: { statement: true, raw: { rows: [['2026-06-01', 'POS SUPER', '-100.00', expect.anything()]] } } });
  });

  it('el Excel que sale de Movimientos se reconoce, aunque llegue sin extensión, y no repite nada', async () => {
    const { cuadra, accountId } = ctx;
    await cuadra.transactions.create({ accountId, kind: 'income', amountMinor: 125_050, date: '2026-06-01', description: 'Venta de hielo' });
    await cuadra.transactions.create({ accountId, kind: 'expense', amountMinor: 40_000, date: '2026-06-02', description: '=Compra' });
    const ws = (await cuadra.accounts.get(accountId)).workspaceId;
    const { reports } = cuadra;
    const accounts = await cuadra.accounts.list(ws);
    const movements = transactionsToSheet((await cuadra.queries.listTransactions(ws, { filter: {} })).items, [...ctx.fields], { accounts, currency: ctx.currency });
    const book = await sheetsToXlsxBlob([movements, ...reportToSheets(await reports.build(ws, reports.preset('summary', { preset: 'all' })))], (await import('write-excel-file/universal')).default as never);
    const result = await readFile(ctx, new File([book], 'compartido'));
    if (!result.ok || result.source.kind !== 'table') throw new Error('no se reconoció');
    expect(result.source).toMatchObject({ sheet: 'Movimientos', statement: false });
    expect(result.source.sheets.map((s) => s.sheet).slice(0, 3)).toEqual(['Movimientos', 'Resumen', 'Cuentas']);
    const { raw } = result.source;
    const p = await cuadra.importCsv.preview(ws, accountId, raw, cuadra.importCsv.suggestMapping(raw, [...ctx.fields]) as ColumnMapping);
    expect(p.rows.filter((r) => !r.skipByDefault && r.status !== 'ignored')).toEqual([]);
    expect(p.rows.map((r) => r.status)).toEqual(['duplicate', 'duplicate', 'ignored']);
  });

  it('un respaldo va a su sitio; una foto y un PDF se dicen', async () => {
    const { blob } = await h.cuadra.backup.export({ scope: 'all' });
    const saved = new File([blob], 'cuadra.zip');
    expect(await readFile(ctx, saved)).toEqual({ ok: false, book: saved, review: false });
    expect(await readFile(ctx, file('recibo.jpg', 'x', 'image/jpeg'))).toEqual({ ok: false, reason: 'image' });
    expect(await readFile(ctx, file('informe.pdf', '%PDF-1.7 …'))).toEqual({ ok: false, reason: 'unsupported' });
    expect(await readFile(ctx, file('viejo.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).toEqual({ ok: false, reason: 'xls' });
  });
});

it('con los montos escondidos, los del archivo también', () => {
  expect(['1,800.00', '-50', 'RD$ 300', '(1.200,50)', '02/05/2026', 'Flete 20'].map((c) => shownCell(c, '•••'))).toEqual(['•••', '•••', '•••', '•••', '02/05/2026', 'Flete 20']);
  expect(shownCell('50', null)).toBe('50');
});
