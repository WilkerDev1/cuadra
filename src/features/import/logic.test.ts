import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import writeXlsx from 'write-excel-file/node';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile as readDisk, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sheetsToXlsxBlob } from '../../app/data/sheets';
import { entryTypes, reportToSheets, reviewedLayout, transactionsToSheet, type AccountWithBalance, type ColumnMapping, type Decision, type ImportPreview, type ImportPreviewRow } from '../../core';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import importTexts from '../../i18n/es/import';
import { seedAccount, seedWorkspace } from '../../core/services/movements.testkit';
import { issueKey } from './components/Rows';
import { feature } from './index';
import { assignTarget, byDay, decided, linkExpected, mappingFromTargets, optionsOf, readingOf, saidFor, shownCell, targetsFromMapping, taxedOf, undone, type Linked, type Reading, type Target } from './logic';
import { broken, makePdf, PAPERS } from '../../../scripts/gen-estados';
import { bring, MAX_IMPORT_ROWS, pickSheet, previewOf, readFile, readText, reread, type ReadContext, type Source } from './source';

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
      { mode: 'one_side', column: 1, side: 'out' },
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

  it('«Todos salen» y «Todos entran», elegidos sobre el monto, son literales; una columna Sale, no', () => {
    const amount = (targets: Target[], positive: 'in' | 'out' | null) => {
      const r = mappingFromTargets(targets, { ...optionsOf({}), positive });
      return r.ok ? r.mapping.amount : r.missing;
    };
    expect(amount(['date', 'amount', 'description'], 'out')).toEqual({ mode: 'one_side', column: 1, side: 'out' });
    expect(amount(['date', 'amount', 'description'], 'in')).toEqual({ mode: 'one_side', column: 1, side: 'in' });
    expect(amount(['date', 'out', 'description'], null)).toEqual({ mode: 'signed', column: 1, positive: 'out' });
  });

  it('dice lo que falta, y sin concepto vale la persona o la categoría', () => {
    expect(mappingFromTargets(['ignore', 'type'], optionsOf({}))).toEqual({ ok: false, missing: ['date', 'amount', 'description'] });
    expect(mappingFromTargets(['date', 'amount', 'type', 'description'], optionsOf({}))).toEqual({ ok: false, missing: ['type_values'] });
    // Un archivo solo de gastos no tiene entradas que marcar.
    expect(mappingFromTargets(['date', 'amount', 'type', 'description'], { ...optionsOf({}), inValues: [] })).toMatchObject({ ok: true, mapping: { amount: { inValues: [] } } });
    expect(mappingFromTargets(['date', 'amount', 'field:quien'], optionsOf({}))).toMatchObject({ ok: true, mapping: { description: { column: 2 } } });
  });

  it('la columna que da el concepto sigue siendo su dato', () => {
    const mapping: ColumnMapping = {
      date: { column: 0, format: 'auto' }, amount: { mode: 'signed', column: 1 }, amountLocale: 'auto', description: { column: 3 },
      fields: { ref: { column: 2 }, cat: { column: 3 } }, createMissingOptions: true,
    };
    const targets = targetsFromMapping(4, mapping);
    expect(targets).toEqual(['date', 'amount', 'field:ref', 'field:cat']);
    expect(mappingFromTargets(targets, optionsOf(mapping))).toEqual({ ok: true, mapping });
    // Al dejar de ser un dato, el concepto sale del que queda.
    expect(mappingFromTargets(assignTarget(targets, 3, 'ignore'), optionsOf(mapping))).toMatchObject({ ok: true, mapping: { description: { column: 2 }, fields: { ref: { column: 2 } } } });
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

  it('un «está bien» no vale si al releer la fila ya no es la que se miró', () => {
    const doubtful = rows.map((r) => ({ ...r, status: 'warning' as const, issues: ['unclear_kind' as const] }));
    const was = decided(readingOf(null, { ...read, base: { rows: doubtful } as unknown as ImportPreview }, []), [{ do: 'settle', rows: [0, 1], issues: ['unclear_kind'] }], []);
    const turned = doubtful.map((r) => (r.index === 0 ? { ...r, draft: { ...r.draft!, kind: 'income' as const } } : r));
    const again = readingOf(was, { ...read, accountId: 'tarjeta', base: { rows: turned } as unknown as ImportPreview }, []);
    expect(again.review.rows.map((r) => r.issues)).toEqual([['unclear_kind'], []]);
  });

  it('solo se cuentan con sus impuestos las que de verdad los van a guardar', () => {
    const taxed = (r: ImportPreviewRow, confidence: 'low' | 'medium') => ({ ...r, filled: { taxIds: { value: ['itbis'], confidence } } }) as unknown as ImportPreviewRow;
    const all = [taxed(rows[0]!, 'medium'), taxed(rows[1]!, 'low'), row(2, '2026-06-04')];
    expect(taxedOf({ rows: all, include: new Set([0, 1, 2]) }).map((r) => r.index)).toEqual([0]);
    expect(taxedOf({ rows: all, include: new Set([1]) })).toEqual([]);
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

it('cada motivo con frase propia sale con ella en su fila', () => {
  const codes = Object.keys(importTexts).flatMap((k) => (k.startsWith('import.issue.') && k !== 'import.issue.other' ? [k.slice('import.issue.'.length)] : []));
  expect(codes.filter((c) => issueKey(c) !== `import.issue.${c}`)).toEqual([]);
});

it('la pantalla pregunta por el módulo de impuestos', () => {
  expect(feature.uses).toContain('taxes');
});

describe('reconocer lo que llega', () => {
  const paperOf = (name: string) => PAPERS.find((p) => p.name === name)!;
  let h: TestCuadra;
  let ctx: ReadContext;
  let dir: string;
  let accounts: AccountWithBalance[];
  beforeEach(async () => {
    h = await createTestCuadra();
    dir = await mkdtemp(join(tmpdir(), 'cuadra-origen-'));
    const ws = (await h.cuadra.templates.apply('negocio', { name: 'Prueba' })).value;
    accounts = await h.cuadra.accounts.list(ws.id);
    ctx = { cuadra: h.cuadra, accountId: accounts[0]!.id, accounts, fields: await h.cuadra.fields.list(ws.id), currency: { code: 'DOP', minorDigits: 2 }, today: '2027-01-20' };
  });
  afterEach(async () => {
    await h.driver.close();
    await rm(dir, { recursive: true });
  });
  const file = (name: string, content: string | Uint8Array<ArrayBuffer>, type = '') => new File([content], name, { type });
  /** El estado de una cuenta dentro de un OFX: [monto, concepto] por línea. */
  const statement = (currency: string, id: string, lines: Array<[string, string]>, balance = '-100.00') =>
    `<STMTTRNRS><STMTRS><CURDEF>${currency}<BANKACCTFROM><ACCTID>${id}</BANKACCTFROM><BANKTRANLIST>${lines
      .map(([amount, name], i) => `<STMTTRN><DTPOSTED>2026060${i + 1}<TRNAMT>${amount}<FITID>${id}-${i}<NAME>${name}</STMTTRN>`)
      .join('')}</BANKTRANLIST><LEDGERBAL><BALAMT>${balance}<DTASOF>20260610</LEDGERBAL></STMTRS></STMTTRNRS>`;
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
    ['sin fecha en el archivo, vale la escrita', { throughDate: '2026-06-25', throughDeclared: false }, '2026-06-30', [5_000, '2026-06-30']],
    ['anterior a su última línea, se pregunta', { throughDate: '2026-06-25', throughDeclared: false }, '2026-06-20', [null, null]],
    ['la misma que dice el archivo', { throughDate: '2026-06-30', throughDeclared: true }, '2026-06-30', [5_000, null]],
    ['otra que la del archivo, se pregunta', { throughDate: '2026-06-30', throughDeclared: true }, '2026-06-15', [null, null]],
    ['sin escribir fecha', { throughDate: '2026-06-25', throughDeclared: false }, null, [5_000, null]],
  ] as const)('el saldo escrito al empezar: %s', (_, read, fecha, [closingMinor, throughDate]) => {
    expect(saidFor(read, { saldo: '5000', fecha })).toEqual({ closingMinor, throughDate });
    expect(saidFor(read, null)).toEqual({ closingMinor: null, throughDate: null });
  });

  describe('con las columnas corregidas, se concilia lo que se revisó', () => {
    const table = 'Uno;Dos;Tres;Cuatro\n03/04/2026;Ferretería;100.00;900.00\n05/04/2026;Luz;40.00;860.00\n';
    it.each<[string, Target[], Partial<Parameters<typeof mappingFromTargets>[1]>, Array<[string, string, number]>]>([
      ['mes primero y todo sale', ['date', 'description', 'amount', 'ignore'], { dateFormat: 'MM/dd/yyyy', positive: 'out' }, [['2026-03-04', 'Ferretería', -10_000], ['2026-05-04', 'Luz', -4_000]]],
      ['día primero y todo entra', ['date', 'description', 'amount', 'ignore'], { dateFormat: 'dd/MM/yyyy', positive: 'in' }, [['2026-04-03', 'Ferretería', 10_000], ['2026-04-05', 'Luz', 4_000]]],
      ['el monto es otra columna', ['date', 'description', 'ignore', 'amount'], { dateFormat: 'dd/MM/yyyy', positive: 'in' }, [['2026-04-03', 'Ferretería', 90_000], ['2026-04-05', 'Luz', 86_000]]],
      ['sale en una y entra en otra', ['date', 'description', 'out', 'ignore'], { dateFormat: 'dd/MM/yyyy' }, [['2026-04-03', 'Ferretería', -10_000], ['2026-04-05', 'Luz', -4_000]]],
    ])('%s', async (_, targets, options, lines) => {
      const source = await tableOf('banco.csv', table);
      const result = mappingFromTargets(targets, { ...optionsOf({}), ...options });
      if (!result.ok) throw new Error(result.missing.join());
      const base = await previewOf(ctx.cuadra, await workspaceId(), ctx.accountId, source, result.mapping);
      const signed = base.rows.map((r) => [r.draft!.date, r.draft!.description, r.draft!.kind === 'income' ? r.draft!.amountMinor : -r.draft!.amountMinor]);
      expect(signed).toEqual(lines);
      for (const accountId of accounts.map((a) => a.id)) {
        const read = await ctx.cuadra.reconciliation.preview({
          accountId, source: { kind: 'bytes', bytes: new TextEncoder().encode(table) }, layout: reviewedLayout(result.mapping, base, ctx.currency),
        });
        expect(read.lines.map((l) => [l.date, l.description, l.amountMinor])).toEqual(lines);
      }
    });
  });

  it('una columna Tipo sin ninguna entrada se lee sin preguntar', async () => {
    const source = await tableOf('gastos.csv', 'Fecha,Concepto,Tipo,Monto\n01/06/2026,Pan,Gasto,40\n02/06/2026,Luz,Gasto,60\n');
    expect(mappingOf(source).amount).toMatchObject({ mode: 'with_type', inValues: [] });
    expect([entryTypes(source.raw, 2), entryTypes(source.raw, 1)]).toEqual([[], null]);
  });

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

  it('la página web que un banco manda como «.xls» no se lee como lista', async () => {
    const page = '<html><body><table><tr><td>Fecha</td><td>Monto</td></tr><tr><td>01/06/2026</td><td>-1,500.00</td></tr></table></body></html>';
    expect(await readFile(ctx, file('estado.xls', page))).toEqual({ ok: false, reason: 'xls' });
    expect(await readFile(ctx, file('libro.xml', '<?xml version="1.0"?>\n<Workbook/>'))).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('del informe detallado exportado se lee la hoja de movimientos, no la de transferencias', async () => {
    const ws = await workspaceId();
    const [from, to] = accounts.map((a) => a.id);
    await ctx.cuadra.transactions.createTransfer({ fromAccountId: from!, toAccountId: to!, amountMinor: 5_000, date: '2026-06-03', description: 'A caja' });
    const doc = await ctx.cuadra.reports.build(ws, ctx.cuadra.reports.preset('detailed', { preset: 'all' }));
    const writer = ((data: never, options: never) => ({ toBlob: async () => new Blob([Uint8Array.from(await (await writeXlsx(data, options)).toBuffer())]) })) as never;
    const blob = await sheetsToXlsxBlob(reportToSheets(doc), writer);
    const result = await readFile(ctx, new File([blob], 'informe.xlsx'));
    expect(result).toMatchObject({ ok: true, source: { sheet: 'Movimientos' } });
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

  describe('cambiar de cuenta deja lo mismo que haberla elegido antes de abrir', () => {
    const account = (type: string) => accounts.find((a) => a.type === type)!.id;
    const read = async (content: string, accountId: string, accountMap?: Record<string, string>, name = 'banco.ofx') => {
      const result = await readFile({ ...ctx, accountId, accountMap }, file(name, content));
      if (!result.ok || result.source.kind !== 'table') throw new Error('no se leyó como tabla');
      const { source } = result;
      const mapping = mappingOf(source, accountMap);
      const base = await previewOf(ctx.cuadra, await workspaceId(), accountId, source, mapping);
      return readingOf(null, { source, mapping, accountId, base }, ctx.fields);
    };
    /** Lo que hace la pantalla al elegir otra. */
    const choose = async (was: Reading, accountId: string) => {
      const again = await reread({ ...ctx, accountId, accountMap: was.mapping!.accountMap }, was.source);
      if (!again.ok) throw new Error('no se volvió a leer');
      const base = await previewOf(ctx.cuadra, await workspaceId(), accountId, again.source, was.mapping);
      return readingOf(was, { source: again.source, mapping: was.mapping, accountId, base }, ctx.fields);
    };
    const view = (r: Reading) => r.review.rows.map((x) => [x.draft?.description ?? x.raw[1], x.draft?.kind, x.draft?.date, x.draft?.accountId, x.issues.join(), r.review.include.has(x.index)]);
    const kinds = (r: Reading) => r.review.rows.map((x) => x.draft?.kind);
    /** Un banco que escribe en positivo lo que se compra con la tarjeta, y en negativo lo que se le abona. */
    const card = () => ofx(statement('DOP', '9', [['100.00', 'SUPER'], ['50.00', 'FARMACIA'], ['-150.00', 'ABONO']], '150.00'));

    it.each([['bank', 'card', ['income', 'income', 'expense'], ['expense', 'expense', 'income']], ['card', 'bank', ['expense', 'expense', 'income'], ['income', 'income', 'expense']]] as const)(
      'de %s a %s se rehace el signo',
      async (from, to, before, after) => {
        const was = await read(card(), account(from));
        expect(kinds(was)).toEqual(before);
        const now = await choose(was, account(to));
        expect(kinds(now)).toEqual(after);
        expect(view(now)).toEqual(view(await read(card(), account(to))));
      },
    );

    it('con casi todo en negativo no se voltea solo porque el saldo venga en positivo', async () => {
      const content = ofx(statement('DOP', '9', [['-100.00', 'SUPER'], ['-50.00', 'GAS'], ['30.00', 'PAGO']], '120.00'));
      expect(kinds(await read(content, account('card')))).toEqual(['expense', 'expense', 'income']);
    });

    it('lo conciliado es lo de la cuenta elegida', async () => {
      await reconcile(ofx(statement('DOP', '1', [['-100.00', 'SUPER']])), -10_000);
      const content = ofx(statement('DOP', '1', [['-100.00', 'SUPER'], ['-10.00', 'PAN']]));
      const was = await read(content, ctx.accountId);
      expect(was.review.rows.map((r) => r.issues.join())).toEqual(['reconciled', '']);
      const now = await choose(was, account('bank'));
      expect(now.review.include.size).toBe(2);
      expect(view(now)).toEqual(view(await read(content, account('bank'))));
      expect(view(await choose(now, ctx.accountId))).toEqual(view(was));
    });

    it('lo corregido a mano sigue en su fila, salvo lo que ya no le vale', async () => {
      const category = ctx.fields.find((f) => f.role === 'category')!;
      const income = category.options.find((o) => o.active && o.appliesTo === 'in')!;
      let was = await read(card(), account('bank'));
      was = decided(
        was,
        [
          { do: 'change', rows: [0], change: { fieldId: category.id, value: { type: 'list', optionId: income.id } } },
          { do: 'include', rows: [1], on: false },
          { do: 'change', rows: [2], change: { date: '2026-06-09' } },
        ],
        ctx.fields,
      );
      const now = await choose(was, account('card'));
      // Una categoría de entradas no se le pone a lo que ahora es una salida.
      expect(now.review.rows[0]!.draft!.values?.[category.id]).toBeUndefined();
      expect([...now.review.include]).toEqual([0, 2]);
      expect(now.review.rows[2]!.draft).toMatchObject({ kind: 'income', date: '2026-06-09', accountId: account('card') });
      // Y al volver, vuelve.
      expect((await choose(now, account('bank'))).review.rows[0]!.draft!.values?.[category.id]).toEqual({ type: 'list', optionId: income.id });
    });

    it('una cuenta del archivo en otra moneda sigue fuera se elija la que se elija', async () => {
      const content = ofx(statement('DOP', '1', [['-100.00', 'SUPER']]), statement('USD', '2', [['-40.00', 'HOTEL MIAMI']]));
      const was = await read(content, ctx.accountId, { '1': ctx.accountId });
      const now = await choose(was, account('card'));
      expect(now.review.rows.map((r) => [r.draft?.kind, r.issues.join(), now.review.include.has(r.index)])).toEqual([['expense', '', true], [undefined, 'foreign_currency', false]]);
    });

    it('con varias cuentas en el archivo, cada una se lee como la cuenta que es, no como la elegida', async () => {
      const content = ofx(statement('DOP', '1', [['-100.00', 'SUPER']], '500.00'), statement('DOP', '2', [['-40.00', 'PAN']], '300.00'));
      const map = { '1': account('bank'), '2': ctx.accountId };
      expect(kinds(await read(content, account('card'), map))).toEqual(['expense', 'expense']);
    });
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

  const why = async (f: File, password?: string) => {
    const r = await readFile(ctx, f, password);
    return 'reason' in r ? (typeof r.reason === 'string' ? r.reason : r.reason.details?.['reason']) : r.ok;
  };
  const pdf = (bytes: Uint8Array, name = 'estado.pdf') => file(name, bytes as Uint8Array<ArrayBuffer>, 'application/pdf');
  const table = (r: Awaited<ReturnType<typeof readFile>>) => {
    if (!r.ok || r.source.kind !== 'table') throw new Error(JSON.stringify(r));
    return r.source;
  };

  it('un PDF del banco entra entero, se puede conciliar con sus filas y dice que cuadra', async () => {
    const paper = paperOf('debito-credito');
    const source = table(await readFile(ctx, pdf(makePdf(paper.pages))));
    expect(source).toMatchObject({ statement: true, paper: { checks: [{ account: null, check: { differenceMinor: 0, page: null } }] }, leftOut: [] });
    expect(source.raw.rows).toHaveLength(paper.truth[0]!.lines.length);
    expect(source.paper!.pages).toEqual(paper.truth[0]!.lines.map((l) => l.page));
    const mapping = mappingFromTargets(targetsFromMapping(source.raw.headers.length, source.suggested), optionsOf(source.suggested));
    const preview = await previewOf(h.cuadra, accounts[0]!.workspaceId, ctx.accountId, source, mapping.ok ? mapping.mapping : null);
    expect(preview.rows.map((r) => [r.draft?.date, r.draft?.kind === 'income' ? r.draft.amountMinor : -r.draft!.amountMinor])).toEqual(paper.truth[0]!.lines.map((l) => [l.date, l.amountMinor]));
    // Lo que «Conciliar» le pasa al núcleo: las mismas filas, sin abrir otra vez el PDF.
    const { value } = await h.cuadra.reconciliation.start({ accountId: ctx.accountId, fileName: source.name, source: { kind: 'rows', rows: source.sheets.find((s) => s.sheet === source.sheet)!.data } });
    expect(value.lines).toHaveLength(paper.truth[0]!.lines.length);
  });

  it('el de una tarjeta se reconoce, y el de una cuenta no', async () => {
    const paperIn = async (name: string) => table(await readFile(ctx, pdf(makePdf(paperOf(name).pages)))).paper!.card;
    expect(await paperIn('tarjeta')).toBe(true);
    expect(await paperIn('debito-credito')).toBe(false);
  });

  it('uno que no cuadra dice por cuánto y dónde', async () => {
    const paper = broken(paperOf('debito-credito'), 60, 100_00);
    const [first] = table(await readFile(ctx, pdf(makePdf(paper.pages)))).paper!.checks;
    expect(Math.abs(first!.check.differenceMinor)).toBe(100_00);
    expect(first!.check.page).toBe(paper.truth[0]!.lines[60]!.page);
  });

  it('con dos monedas entra la del libro y la otra se enseña fuera; solo en otra, se dice', async () => {
    const paper = paperOf('dos-monedas');
    const source = table(await readFile(ctx, pdf(makePdf(paper.pages))));
    expect(source.raw.headers).not.toContain('Cuenta');
    expect(source.raw.rows).toHaveLength(paper.truth[0]!.lines.length);
    expect(source.leftOut.map((l) => l.issue)).toEqual(paper.truth[1]!.lines.map(() => 'foreign_currency'));
    // Para enseñarlas como aquí se escribe una fecha y un monto.
    expect(source.leftOut.map((l) => l.money)).toEqual(paper.truth[1]!.lines.map((l) => ({ date: l.date, minor: l.amountMinor, currency: 'USD' })));
    ctx = { ...ctx, currency: { code: 'EUR', minorDigits: 2 } };
    expect(await why(pdf(makePdf(paper.pages)))).toBe('currency');
  });

  it('la contraseña se pide, se corrige y no hace falta otra vez al cambiar de cuenta', async () => {
    const locked = pdf(makePdf(paperOf('debito-credito').pages, { password: 'clave-de-ejemplo' }));
    expect(await why(locked)).toBe('password');
    expect(await why(locked, 'otra')).toBe('wrong_password');
    const opened = await readFile(ctx, locked, 'clave-de-ejemplo');
    const again = table(await reread({ ...ctx, accountId: accounts[1]!.id }, table(opened)));
    expect(again.raw.rows).toHaveLength(96);
    expect(JSON.stringify(opened)).not.toContain('clave-de-ejemplo');
  });

  it('un papel escaneado, una foto que se llama PDF y un PDF que se llama foto', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(await why(pdf(makePdf([[]], { scanned: true })))).toBe('scanned');
    expect(await why(pdf(png))).toBe('fakePdf');
    // La foto sigue con el nombre y el tipo de lo que es, para anotarla con ella.
    const fake = await readFile(ctx, pdf(png));
    expect('photo' in fake ? [fake.photo?.name, fake.photo?.type] : null).toEqual(['estado.png', 'image/png']);
    expect(await why(pdf(Uint8Array.from([1, 2, 3])))).toBe('broken');
    expect(await why(file('foto.png', makePdf(paperOf('un-monto').pages) as Uint8Array<ArrayBuffer>, 'image/png'))).toBe(true);
  });

  it('un respaldo va a su sitio; una foto y un PDF se dicen', async () => {
    const { blob } = await h.cuadra.backup.export({ scope: 'all' });
    const saved = new File([blob], 'cuadra.zip');
    expect(await readFile(ctx, saved)).toEqual({ ok: false, book: saved, review: false });
    expect(await readFile(ctx, file('recibo.jpg', 'x', 'image/jpeg'))).toEqual({ ok: false, reason: 'image' });
    expect(await readFile(ctx, file('fotos.zip', new Uint8Array([0x50, 0x4b, 3, 4, ...new Array<number>(40).fill(0)])))).toEqual({ ok: false, reason: 'unsupported' });
    expect(await why(file('informe.pdf', '%PDF-1.7 …'))).toBe('broken');
    expect(await readFile(ctx, file('viejo.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).toEqual({ ok: false, reason: 'xls' });
  });
});

it('con los montos escondidos, los del archivo también', () => {
  expect(['1,800.00', '-50', 'RD$ 300', '(1.200,50)', '02/05/2026', 'Flete 20'].map((c) => shownCell(c, '•••'))).toEqual(['•••', '•••', '•••', '•••', '02/05/2026', 'Flete 20']);
  expect(shownCell('50', null)).toBe('50');
});

it('enlazar lo esperado: uno que no se puede no frena a los demás, se reintenta solo lo que falta y todo se puede soltar', async () => {
  const h = await createTestCuadra(); // hoy: 2026-06-15
  const { schedules, debts, transactions } = h.cuadra;
  const ws = await seedWorkspace(h);
  const accountId = await seedAccount(h, ws, { name: 'Caja' });
  const fixed = async (description: string) => (await schedules.create({ workspaceId: ws, kind: 'expense', accountId, amountMinor: 5_000, description, rule: { freq: 'month', startDate: '2026-06-05' } })).value.id;
  const paid = async (kind: 'income' | 'expense') => (await transactions.create({ accountId, kind, amountMinor: 5_000, date: '2026-06-05', description: 'Pago' })).value.id;
  const [light, water] = [await fixed('Luz'), await fixed('Agua')];
  const debt = (await debts.create({ workspaceId: ws, side: 'owe', name: 'Horno', initial: { amountMinor: 20_000, date: '2026-05-01' } })).value.id;
  const schedule = (scheduleId: string) => ({ as: 'schedule', scheduleId, dueDate: '2026-06-05' }) as never;
  const expected = [
    { transactionId: await paid('expense'), match: schedule(light) },
    { transactionId: await paid('income'), match: schedule(water) }, // al revisar se dijo que entró
    { transactionId: await paid('expense'), match: { as: 'debt', debtId: debt } as never },
  ];
  const linked: Linked = new Map();
  expect(await linkExpected(h.cuadra, expected, linked)).toMatchObject([{ code: 'link_mismatch' }]);
  expect([...linked.keys()]).toEqual([expected[0]!.transactionId, expected[2]!.transactionId]);
  const action = linked.get(expected[0]!.transactionId);
  expect(await linkExpected(h.cuadra, expected, linked)).toHaveLength(1);
  expect(linked.get(expected[0]!.transactionId)).toBe(action);
  expect((await debts.get(debt)).balanceMinor).toBe(15_000); // un solo abono
  await schedules.undo(action!);
  expect((await schedules.get(light)).occurrences.filter((o) => o.status === 'posted')).toEqual([]);
  await h.driver.close();
});
