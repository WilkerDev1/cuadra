// Los PDF inventados de scripts/gen-estados.ts, de los bytes a las líneas: pdf.js, las columnas y el lector de tablas.
import { describe, expect, it } from 'vitest';
import { broken, FLOWS, makePdf, PAPERS, type Paper } from '../../../scripts/gen-estados';
import { isDomainError, pdfTables, type Currency } from '../../core';
import { readStatement } from '../../core/statements/read';
import { readPdf } from './pdf';
import { statementSource } from './workbook';

const TODAY = '2027-01-20';
const DOP: Currency = { code: 'DOP', minorDigits: 2, symbol: 'RD$' };

async function read(bytes: Uint8Array, password?: string) {
  return pdfTables(await readPdf(bytes, password), TODAY).map((t) => ({ currency: t.currency, statement: readStatement({ kind: 'rows', rows: t.rows, pages: t.pages }, { currency: DOP, today: TODAY })[0]! }));
}
const reasonOf = (error: unknown): unknown => (isDomainError(error) ? error.details?.['reason'] : error);

const expected = (p: Paper, n: number) =>
  p.truth[n]!.lines.map((l) => ({ date: l.date, amountMinor: p.card === true ? -l.amountMinor : l.amountMinor, description: l.description, reference: l.reference, page: l.page, ...(p.running ? { balanceMinor: l.balanceMinor } : {}) }));

describe.each(PAPERS.map((p) => [p.name, p] as const))('%s', (_, paper) => {
  it.each(Object.entries(FLOWS))('por %s: todas las líneas, y cuadra', async (_flow, pages) => {
    const found = await read(makePdf(pages(paper)));
    expect(found.map((f) => f.currency)).toEqual(paper.truth.map((t) => t.currency));
    found.forEach(({ statement }, n) => {
      const truth = paper.truth[n]!;
      const side = paper.card === true ? -1 : 1;
      expect(statement.lines.map(({ bankId: _b, balanceMinor, ...l }) => ({ ...l, ...(paper.running ? { balanceMinor } : {}) }))).toEqual(expected(paper, n));
      expect({ opening: statement.openingMinor, closing: statement.closingMinor }).toEqual({ opening: side * truth.openingMinor, closing: side * truth.closingMinor });
      expect(statement.check).toEqual({ differenceMinor: 0, page: null, broken: 0, at: null, unchecked: 0 });
      expect(statement.skipped).toEqual([]);
    });
  });
});

describe('cuando el papel no cuadra', () => {
  it('dice por cuánto y en qué página, con saldo en cada línea', async () => {
    const paper = broken(PAPERS[0]!, 60, 100_00);
    const line = paper.truth[0]!.lines[60]!;
    const [found] = await read(makePdf(paper.pages));
    expect(found!.statement.check).toEqual({ differenceMinor: line.amountMinor < 0 ? 100_00 : -100_00, page: line.page, broken: 1, at: 60, unchecked: 0 });
    expect(line.page).toBeGreaterThan(1);
  });

  it('sin saldo por línea dice por cuánto, y no inventa la página', async () => {
    const paper = broken(PAPERS[1]!, 5, 25_00);
    const [found] = await read(makePdf(paper.pages));
    expect(found!.statement.check).toMatchObject({ page: paper.pages.length === 1 ? 1 : null });
    expect(Math.abs(found!.statement.check!.differenceMinor)).toBe(25_00);
  });
});

it('Conciliar lo pide con statementSource: una tabla por moneda, y con su contraseña', async () => {
  const paper = PAPERS.find((p) => p.name === 'dos-monedas')!;
  const file = new File([makePdf(paper.pages, { password: 'clave-de-ejemplo' }) as Uint8Array<ArrayBuffer>], 'estado.pdf');
  expect(reasonOf(await statementSource(file).catch((e: unknown) => e))).toBe('password');
  for (const [i, code] of (['DOP', 'USD'] as const).entries()) {
    const { source, sheets } = await statementSource(file, code, { password: 'clave-de-ejemplo', today: TODAY });
    expect(sheets).toEqual(['DOP', 'USD']);
    expect(readStatement(source, { currency: DOP, today: TODAY })[0]!.lines.map((l) => l.amountMinor)).toEqual(paper.truth[i]!.lines.map((l) => l.amountMinor));
  }
});

describe('lo que no se puede leer lo dice', () => {
  const pages = PAPERS[0]!.pages;
  it.each(['rc4', 'aes'] as const)('con contraseña (%s): la pide, avisa si no es esa y con ella se lee', async (cipher) => {
    const bytes = makePdf(pages, { password: 'clave-de-ejemplo', cipher });
    expect(reasonOf(await read(bytes).catch((e: unknown) => e))).toBe('password');
    expect(reasonOf(await read(bytes, 'otra').catch((e: unknown) => e))).toBe('wrong_password');
    expect((await read(bytes, 'clave-de-ejemplo'))[0]!.statement.lines).toHaveLength(PAPERS[0]!.truth[0]!.lines.length);
  });

  it('un papel escaneado', async () => {
    expect(reasonOf(await read(makePdf([[], []], { scanned: true })).catch((e: unknown) => e))).toBe('scanned');
  });

  it('un PDF roto, y uno cortado a la mitad', async () => {
    const good = makePdf(pages);
    expect(reasonOf(await read(new TextEncoder().encode('%PDF-1.7\nesto no es un pdf')).catch((e: unknown) => e))).toBe('broken');
    // pdf.js rehace el índice de un archivo cortado: o se lee algo, o se dice que está dañado.
    const cut = await read(good.slice(0, 600)).catch((e: unknown) => e);
    expect(Array.isArray(cut) ? 'leído' : reasonOf(cut)).toMatch(/broken|scanned/);
  });
});
