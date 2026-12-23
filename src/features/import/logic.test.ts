import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import writeXlsx from 'write-excel-file/node';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile as readDisk, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sheetsToXlsxBlob } from '../../app/data/sheets';
import { reportToSheets, transactionsToSheet, type ColumnMapping, type Decision, type ImportPreview, type ImportPreviewRow } from '../../core';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { feature } from './index';
import { assignTarget, byDay, decided, mappingFromTargets, optionsOf, readingOf, shownCell, targetsFromMapping, undone, type Target } from './logic';
import { bring, MAX_IMPORT_ROWS, pickSheet, previewOf, readFile, readText, type ReadContext, type Source } from './source';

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

describe('lo que se está revisando', () => {
  const rows = [row(0, '2026-06-01'), row(1, '2026-06-03')];
  const base = { rows } as unknown as ImportPreview;
  const source: Source = { kind: 'text', name: 'Lista', text: 'x' };
  const read = { source, mapping: null, accountId: 'banco', base };
  const change: Decision = { do: 'change', rows: [0, 1], change: { kind: 'income' } };
  const out: Decision = { do: 'include', rows: [0], on: false };
  const state = (r: ReturnType<typeof readingOf>) => ({ kinds: r.review.rows.map((x) => x.draft?.kind), include: [...r.review.include] });

  it('deshacer un aviso deshace ese, aunque después se decidiera otra cosa', () => {
    const r = decided(decided(readingOf(null, read, []), [change], []), [out], []);
    expect(state(undone(r, [change], []))).toEqual({ kinds: ['expense', 'expense'], include: [1] });
  });

  it.each([
    ['otra cuenta u otras columnas del mismo archivo conservan lo corregido', source, { kinds: ['income', 'income'], include: [1] }],
    ['otro archivo u otra hoja empiezan de cero', { ...source }, { kinds: ['expense', 'expense'], include: [0, 1] }],
  ])('%s', (_, next, expected) => {
    const was = decided(readingOf(null, read, []), [change, out], []);
    const again = readingOf(was, { ...read, source: next, accountId: 'caja' }, []);
    expect(again.accountId).toBe('caja');
    expect(state(again)).toEqual(expected);
  });
});

it('lo que se queda fuera no se atenúa: el texto quedaría por debajo del contraste', () => {
  expect(readFileSync('src/features/import/import.css', 'utf8')).not.toMatch(/opacity\s*:/);
});

it('la pantalla pregunta por el módulo de impuestos', () => {
  expect(feature.uses).toContain('taxes');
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
  /** El estado de una cuenta dentro de un OFX: [monto, concepto] por línea. */
  const statement = (currency: string, id: string, lines: Array<[string, string]>) =>
    `<STMTTRNRS><STMTRS><CURDEF>${currency}<BANKACCTFROM><ACCTID>${id}</BANKACCTFROM><BANKTRANLIST>${lines
      .map(([amount, name], i) => `<STMTTRN><DTPOSTED>2026060${i + 1}<TRNAMT>${amount}<FITID>${id}-${i}<NAME>${name}</STMTTRN>`)
      .join('')}</BANKTRANLIST><LEDGERBAL><BALAMT>-100.00<DTASOF>20260610</LEDGERBAL></STMTRS></STMTTRNRS>`;
  const ofx = (...parts: string[]) => `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1>${parts.join('')}</BANKMSGSRSV1></OFX>`;
  const tableOf = async (name: string, content: string) => {
    const result = await readFile(ctx, file(name, content));
    if (!result.ok || result.source.kind !== 'table') throw new Error('no se leyó como tabla');
    return result.source;
  };
  /** Las columnas como las pone la pantalla al abrir. */
  const mappingOf = (source: Awaited<ReturnType<typeof tableOf>>, accountMap?: Record<string, string>): ColumnMapping => {
    const result = mappingFromTargets(targetsFromMapping(source.raw.headers.length, source.suggested), optionsOf(source.suggested));
    if (!result.ok) throw new Error(`faltan columnas: ${result.missing.join()}`);
    return accountMap === undefined ? result.mapping : { ...result.mapping, accountMap };
  };
  const workspaceId = async () => (await ctx.cuadra.accounts.get(ctx.accountId)).workspaceId;
  const inBook = async () => (await ctx.cuadra.queries.listTransactions(await workspaceId(), { filter: {} })).items.map((t) => [t.accountId, t.description]).sort();

  it.each([
    ['con contraseña', 'cuentas.xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'password'],
    ['antiguo', 'viejo.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'xls'],
    ['vacío', 'nada.csv', '', 'empty'],
  ])('un archivo %s se dice como lo que es', async (_, name, content, reason) => {
    expect(await readFile(ctx, file(name, content))).toEqual({ ok: false, reason });
  });

  it.each([
    ['demasiado grande', () => `OFXHEADER:100\n<OFX>${' '.repeat(12_100_000)}</OFX>`, 'too_large'],
    ['de inversiones', () => '!Type:Invst\nD01/06/2026\nT-10\n^\n', 'investment'],
    ['sin movimientos', () => ofx(), 'no_lines'],
  ])('un archivo del banco %s dice por qué no se puede leer', async (_, content, reason) => {
    expect(await readFile(ctx, file('banco.ofx', content()))).toMatchObject({ ok: false, reason: { code: 'statement_file_invalid', details: { reason } } });
  });

  /** Lo que se vería al abrirlo en esa cuenta: fila, motivo y si entra. */
  const open = async (content: string, accountId = ctx.accountId) => {
    const result = await readFile({ ...ctx, accountId }, file('banco.ofx', content));
    if (!result.ok || result.source.kind !== 'table') throw new Error('no se leyó como tabla');
    const { source } = result;
    const mapping = mappingOf(source);
    const base = await previewOf(ctx.cuadra, await workspaceId(), accountId, source, mapping);
    const reading = readingOf(null, { source, mapping, accountId, base }, ctx.fields);
    const rows = reading.review.rows.map((r) => [r.draft?.description ?? r.raw[1], r.issues.join(), reading.review.include.has(r.index)]);
    return { source, mapping, reading, rows };
  };
  /** Deja conciliadas, y terminada, las líneas de ese archivo en la cuenta. */
  const reconcile = async (content: string, closingMinor: number) => {
    const { reconciliation } = ctx.cuadra;
    const { value } = await reconciliation.start({ accountId: ctx.accountId, source: { kind: 'bytes', bytes: new TextEncoder().encode(content) } });
    await reconciliation.record(value.statement.id, value.lines.map((l) => ({ lineId: l.id })));
    await reconciliation.update(value.statement.id, { openingMinor: 0, closingMinor });
    await reconciliation.finish(value.statement.id);
  };

  it('lo ya conciliado se cuenta y se queda fuera fila a fila; lo demás entra', async () => {
    const done: Array<[string, string]> = [['-100.00', 'SUPER'], ['-50.00', 'PAN']];
    await reconcile(ofx(statement('DOP', '1', done)), -15_000);
    const { reading, rows, source } = await open(ofx(statement('DOP', '1', [...done, ['-10.00', 'NUEVO']])));
    expect(rows).toEqual([['SUPER', 'reconciled', false], ['PAN', 'reconciled', false], ['NUEVO', '', true]]);
    expect(source).toMatchObject({ statement: true });
    const { value } = await bring(ctx.cuadra, await workspaceId(), reading, { taxes: false });
    expect(value).toMatchObject({ imported: 1, skipped: 0, check: { matches: true } });
    expect((await inBook()).map(([, name]) => name)).toEqual(['NUEVO', 'Pan', 'Super']);
  });

  it('un extracto ya conciliado entero lo dice en sus filas y no ofrece conciliarlo otra vez', async () => {
    const content = ofx(statement('DOP', '1', [['-100.00', 'SUPER']]));
    await reconcile(content, -10_000);
    const { rows, source } = await open(content);
    expect(rows).toEqual([['SUPER', 'reconciled', false]]);
    expect(source).toMatchObject({ statement: false });
  });

  it('una cuenta del archivo ya conciliada no echa abajo las demás', async () => {
    await reconcile(ofx(statement('DOP', '1', [['-100.00', 'SUPER']])), -10_000);
    const { rows } = await open(ofx(statement('DOP', '1', [['-100.00', 'SUPER']]), statement('DOP', '2', [['-40.00', 'HOTEL']])));
    expect(rows.map(([name, issues]) => [name, issues])).toEqual([['SUPER', 'reconciled'], ['HOTEL', 'unknown_account']]);
  });

  it('un extracto en otra moneda no entra con las mismas cifras', async () => {
    expect(await readFile(ctx, file('usd.ofx', ofx(statement('USD', '1', [['-100.00', 'HOTEL MIAMI']]))))).toMatchObject({
      ok: false, reason: { details: { reason: 'currency', currency: 'USD', expected: 'DOP' } },
    });
  });

  it('de varias cuentas, las líneas en otra moneda y las ilegibles se enseñan fuera y no se traen', async () => {
    const source = await tableOf('banco.ofx', ofx(statement('DOP', '1', [['-100.00', 'SUPER'], ['abc', 'RARO']]), statement('USD', '2', [['-40.00', 'HOTEL MIAMI']])));
    const mapping = mappingOf(source, { '1': ctx.accountId });
    const ws = await workspaceId();
    const base = await previewOf(ctx.cuadra, ws, ctx.accountId, source, mapping);
    expect(base.rows.map((r) => [r.index, r.status, r.issues[0] ?? '', r.draft?.description ?? r.raw[1]])).toEqual([
      [0, 'ok', '', 'SUPER'],
      [1, 'error', 'not_a_number', '20260602 abc RARO'],
      [2, 'error', 'foreign_currency', 'HOTEL MIAMI'],
    ]);
    const reading = readingOf(null, { source, mapping, accountId: ctx.accountId, base }, ctx.fields);
    const { value } = await bring(ctx.cuadra, ws, reading, { taxes: false });
    expect(value).toMatchObject({ imported: 1, skipped: 2 });
    expect(await inBook()).toEqual([[ctx.accountId, 'SUPER']]);
  });

  const camt = (currency: string, id: string, name: string) =>
    `<Stmt><Acct><Id><Othr><Id>${id}</Id></Othr></Id><Ccy>${currency}</Ccy></Acct><Ntry><Amt Ccy="${currency}">100.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-06-01</Dt></BookgDt><AddtlNtryInf>${name}</AddtlNtryInf></Ntry></Stmt>`;

  it.each([
    ['un OFX de dos cuentas', 'banco.ofx', ofx(statement('DOP', '1', [['-100.00', 'SUPER']]), statement('USD', '2', [['-40.00', 'HOTEL MIAMI']]))],
    ['un CAMT de dos cuentas', 'banco.xml', `<?xml version="1.0"?><Document><BkToCstmrStmt>${camt('DOP', '1', 'SUPER')}${camt('USD', '2', 'HOTEL MIAMI')}</BkToCstmrStmt></Document>`],
    ['un CSV con columna Moneda', 'banco.csv', 'Fecha,Concepto,Monto,Moneda\n01/06/2026,SUPER,-100,DOP\n02/06/2026,HOTEL MIAMI,-40,USD\n'],
  ])('en %s, lo de otra moneda se queda fuera igual', async (_, name, content) => {
    const source = await tableOf(name, content);
    const mapping = mappingOf(source, { '1': ctx.accountId });
    const base = await previewOf(ctx.cuadra, await workspaceId(), ctx.accountId, source, mapping);
    expect(base.rows.map((r) => [r.status, r.issues, r.draft?.description ?? r.raw[1]])).toEqual([['ok', [], 'SUPER'], ['error', ['foreign_currency'], 'HOTEL MIAMI']]);
    const { value } = await bring(ctx.cuadra, await workspaceId(), readingOf(null, { source, mapping, accountId: ctx.accountId, base }, ctx.fields), { taxes: false });
    expect(value).toMatchObject({ imported: 1, skipped: 1 });
    expect(await inBook()).toEqual([[ctx.accountId, 'SUPER']]);
  });

  it('con la segunda cuenta recordada, cada cuenta del archivo entra una vez', async () => {
    const content = ofx(statement('DOP', '1', [['-100.00', 'SUPER']]), statement('DOP', '2', [['-40.00', 'PAN']]));
    const { reconciliation } = ctx.cuadra;
    const { value } = await reconciliation.start({ accountId: ctx.accountId, index: 1, source: { kind: 'bytes', bytes: new TextEncoder().encode(content) } });
    await reconciliation.discard(value.statement.id);
    expect((await tableOf('banco.ofx', content)).raw.rows.map((r) => r[1])).toEqual(['SUPER', 'PAN']);
  });

  it('se guarda en la cuenta con la que se leyó y con sus columnas', async () => {
    const source = await tableOf('gastos.csv', 'Fecha,Concepto,Monto\n01/06/2026,Gasolina,-500\n02/06/2026,Luz,-900\n');
    const [, other] = await ctx.cuadra.accounts.list(await workspaceId());
    const mapping = mappingOf(source);
    const ws = await workspaceId();
    const base = await previewOf(ctx.cuadra, ws, other!.id, source, mapping);
    await bring(ctx.cuadra, ws, readingOf(null, { source, mapping, accountId: other!.id, base }, ctx.fields), { taxes: false });
    expect(await inBook()).toEqual([[other!.id, 'Gasolina'], [other!.id, 'Luz']]);
  });

  it('una portada sin filas ni se abre ni se ofrece, aunque ninguna hoja se entienda entera', () => {
    const sheets = [{ sheet: 'Portada', data: [['Gastos 2026']] }, { sheet: 'Datos', data: [['Concepto', 'Monto'], ['Pan', -50], ['Luz', -90]] }, { sheet: 'Resumen', data: [['Total del año']] }];
    for (const wanted of [undefined, 'Resumen']) {
      expect(pickSheet(ctx, sheets, null, 'libro', wanted)).toMatchObject({ ok: true, source: { sheet: 'Datos', sheets: [{ sheet: 'Datos' }] } });
    }
  });

  const huge = () => `Fecha,Concepto,Monto\n${'01/06/2026,Pan,-50\n'.repeat(MAX_IMPORT_ROWS + 100)}`;

  it.each([
    ['un CSV', () => readFile(ctx, file('todo.csv', huge()))],
    ['un texto pegado', async () => readText(ctx, huge(), 'Lista')],
    ['un Excel', async () => pickSheet(ctx, [{ sheet: 'Todo', data: Array.from({ length: MAX_IMPORT_ROWS + 100 }, () => ['Pan']) }], null, 'libro')],
  ])('%s enorme se rechaza sin analizarlo', async (_, run) => {
    const { importCsv } = ctx.cuadra;
    const spies = (['parse', 'pastedTable', 'fromRows', 'suggestMapping'] as const).map((name) => vi.spyOn(importCsv, name));
    expect(await run()).toEqual({ ok: false, reason: 'tooMany' });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('el tope es de filas: justo en él entra y una más no', async () => {
    const csv = (n: number) => `Fecha,Concepto,Monto\n${'01/06/2026,Pan,-50\n'.repeat(n)}`;
    expect(await readFile(ctx, file('a.csv', csv(MAX_IMPORT_ROWS)))).toMatchObject({ ok: true });
    expect(await readFile(ctx, file('b.csv', csv(MAX_IMPORT_ROWS + 1)))).toEqual({ ok: false, reason: 'tooMany' });
  });

  it('un CSV se analiza una sola vez', async () => {
    const { importCsv } = ctx.cuadra;
    const [parse, pasted, suggest] = [vi.spyOn(importCsv, 'parse'), vi.spyOn(importCsv, 'pastedTable'), vi.spyOn(importCsv, 'suggestMapping')];
    await tableOf('gastos.csv', 'Fecha,Concepto,Monto\n01/06/2026,Pan,-50\n');
    expect([parse.mock.calls.length, pasted.mock.calls.length, suggest.mock.calls.length]).toEqual([1, 0, 1]);
  });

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
