// Las facturas en PDF de scripts/gen-facturas.ts, de los bytes a lo que se sabe de ellas: pdf.js saca su texto, se decide si
// pueden serlo y se lee lo que el QR no trae. Dibujarlas y leer su QR es cosa del navegador (e2e/papeles.spec.ts).
import { describe, expect, it } from 'vitest';
import { facturePdf, faxedPdf, linkOf, mixed, quotePdf, sample, sidewaysPdf, totalsOf, type Facture } from '../../../scripts/gen-facturas';
import { longPaper, makePdf, PAPERS } from '../../../scripts/gen-estados';
import { fiscalKit } from '../../test/fiscalKit';
import { isDomainError, mightBeEcf, NO_FACTS } from '../../core';
import { pdfText } from '../data/pdf';
import { ecfInLook } from './ecfPhoto';
import type { PdfLook } from './pdfPaper';

const TODAY = '2026-12-01';
const DATE = '05-11-2026';
const look = async (bytes: Uint8Array, codes: string[], password?: string): Promise<PdfLook> => ({ pages: await pdfText(bytes, password), codes, picture: null, qrMissing: false });
const readWith = async (bytes: Uint8Array, f: Facture, password?: string) => {
  const k = await fiscalKit();
  return (await ecfInLook(k.cuadra, k.ws, await look(bytes, [linkOf(f)], password), TODAY))!;
};

describe('una factura que llega en PDF', () => {
  it('el nombre, el ITBIS con su base y el total del QR', async () => {
    const f = sample(DATE);
    const bytes = await facturePdf(f);
    expect(mightBeEcf(await pdfText(bytes), TODAY)).toBe(true);
    const r = await readWith(bytes, f);
    expect(r.amountMinor).toBe(totalsOf(f).total);
    expect(r.draft).toMatchObject({ voucher: f.voucher, date: '2026-11-05', vatMinor: totalsOf(f).vat18 });
    expect(r.paper).toEqual({ name: 'Almacén Ficticio SRL', date: null, vat: [{ rateBp: 1800, baseMinor: totalsOf(f).taxed, amountMinor: totalsOf(f).vat18 }], tipMinor: null });
  });

  it('por partes: exento, dos tasas y propina', async () => {
    const f = mixed(DATE);
    const t = totalsOf(f);
    const r = await readWith(await facturePdf(f), f);
    expect(r.paper).toMatchObject({ vat: [{ rateBp: 1800, amountMinor: t.vat18 }, { rateBp: 1600, amountMinor: t.vat16 }], tipMinor: t.tip });
  });

  it('una de consumo toma la fecha del papel', async () => {
    const f = { ...sample(DATE, 'E320000000009'), consumo: true };
    expect((await readWith(await facturePdf(f), f)).draft.date).toBe('2026-11-05');
  });

  it('con dos cifras de ITBIS que no dicen lo mismo, ninguna', async () => {
    const f = { ...sample(DATE), doubtful: true };
    expect((await readWith(await facturePdf(f), f)).paper?.vat).toBeNull();
  });

  it('con contraseña y girada con su marca se lee igual', async () => {
    const f = sample(DATE);
    expect((await readWith(await facturePdf(f, { password: 'clave-de-ejemplo' }), f, 'clave-de-ejemplo')).paper?.name).toBe('Almacén Ficticio SRL');
    expect((await readWith(await facturePdf(f, { rotated: true }), f)).paper?.vat).toEqual([{ rateBp: 1800, baseMinor: totalsOf(f).taxed, amountMinor: totalsOf(f).vat18 }]);
  });

  it.each([
    ['escaneada', faxedPdf],
    ['de lado', sidewaysPdf],
  ] as const)('%s: hay que dibujarla y, sin texto, del papel no se toma nada', async (_, make) => {
    const f = sample(DATE);
    const bytes = await make(f);
    expect(mightBeEcf(await pdfText(bytes), TODAY)).toBe(true);
    expect((await readWith(bytes, f)).paper).toEqual(NO_FACTS);
  });

  it('dos facturas en un archivo se dicen y no se adivina', async () => {
    const [a, b] = [sample(DATE), mixed(DATE)];
    const k = await fiscalKit();
    const seen = await look(await facturePdf([a, b]), [linkOf(a), linkOf(b)]);
    await expect(ecfInLook(k.cuadra, k.ws, seen, TODAY)).rejects.toSatisfy((e: unknown) => isDomainError(e) && e.details?.['reason'] === 'several_pdf');
  });
});

describe('lo que no es una factura no se dibuja siquiera', () => {
  it('una cotización, un estado de cuenta y uno de sesenta páginas', async () => {
    // La cotización tiene letras de sobra y nada que la delate.
    expect(mightBeEcf(await pdfText(quotePdf()), TODAY)).toBe(false);
    for (const paper of PAPERS) expect([paper.name, mightBeEcf(await pdfText(makePdf(paper.pages)), TODAY)]).toEqual([paper.name, false]);
    const long = await pdfText(makePdf(longPaper(60).pages));
    const from = performance.now();
    expect(mightBeEcf(long, TODAY)).toBe(false);
    expect(performance.now() - from).toBeLessThan(50);
  });
});
