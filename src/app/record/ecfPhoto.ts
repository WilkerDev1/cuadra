// Del papel de un gasto a su comprobante electrónico: el QR de la foto o del PDF se lee en el aparato (data/qr.ts) y lo
// entiende el núcleo (`fiscal.readEcf`); de un PDF se toma además lo que su texto dice sin duda. Lo usan Nuevo, la ficha de
// un movimiento y las preguntas del contador.
import { DomainError, isDomainError, readPaperFacts, withPaper, type Cuadra, type EcfReading, type FieldValue, type Id, type IsoDate, type PaperReading, type Voucher } from '../../core';
import { t } from '../../i18n';
import { readQr } from '../data/qr';
import { entityPath } from '../registry/entities';
import { isPhoto } from '../state/sharedText';
import { isPdf, lookAtPdf, type PdfLook } from './pdfPaper';

/**
 * Lo que dice la factura electrónica que haya entre esos textos. Los otros QR (un menú, un pago) no son asunto nuestro; con
 * dos facturas distintas no se adivina cuál es la de este gasto.
 */
export async function ecfAmong(cuadra: Pick<Cuadra, 'fiscal'>, ws: Id, texts: readonly string[]): Promise<EcfReading | null> {
  const found = new Map<string, EcfReading>();
  let broken: unknown = null;
  for (const text of texts) {
    try {
      const reading = await cuadra.fiscal.readEcf(ws, text);
      found.set(`${reading.document.issuer.value} ${reading.draft.voucher}`, reading);
    } catch (error) {
      if (!isDomainError(error) || error.code !== 'ecf_invalid') throw error;
      if (error.details?.['reason'] !== 'no_link') broken ??= error;
    }
  }
  if (found.size > 1) throw new DomainError('ecf_invalid', { reason: 'several' });
  const [first] = found.values();
  if (first !== undefined) return first;
  if (broken !== null) throw broken;
  return null;
}

/** La factura de un PDF ya mirado, con lo que añade su texto. */
export async function ecfInLook(cuadra: Pick<Cuadra, 'fiscal'>, ws: Id, look: PdfLook, today: IsoDate): Promise<PaperReading | null> {
  const reading = await ecfAmong(cuadra, ws, look.codes).catch((error: unknown) => {
    if (isDomainError(error) && error.details?.['reason'] === 'several') throw new DomainError('ecf_invalid', { reason: 'several_pdf' });
    throw error;
  });
  return reading === null ? null : withPaper(reading, readPaperFacts(look.pages, reading, today));
}

/**
 * `null`: en ese papel no hay ninguna factura electrónica. Falla si el lector no cargó, si el enlace viene roto o si el PDF
 * pide contraseña y no se dio.
 */
export async function ecfInPaper(cuadra: Pick<Cuadra, 'fiscal'>, ws: Id, file: File, today: IsoDate): Promise<PaperReading | null> {
  if (isPhoto(file)) return ecfAmong(cuadra, ws, await readQr(file));
  if (!isPdf(file)) return null;
  const look = await lookAtPdf(file, today);
  if (look.qrMissing) throw new Error('el lector de QR no cargó');
  return ecfInLook(cuadra, ws, look, today);
}

/** Dónde está lo que esa factura ya respalda. */
export function knownPath(ws: Id, { ref }: NonNullable<EcfReading['known']>): string | null {
  if (ref === null) return null;
  return ref.type === 'movement' ? entityPath(ws, 'transaction', ref.id) : ref.type === 'invoice' || ref.type === 'debt' ? entityPath(ws, ref.type, ref.id) : null;
}

export interface BackWith {
  /** De quién es, si el movimiento lo dice. */
  contactId: Id | null;
  /** El ITBIS que lleva lo puso la costumbre, y el QR no lo confirma. */
  vatIsGuess?: boolean;
}

/**
 * Pone la factura leída como comprobante de un movimiento. No añade ITBIS: el QR no lo trae. El RNC sí, y si la ficha de esa
 * persona no lo tenía ni lo tiene otra, se queda con él.
 */
type Books = Pick<Cuadra, 'vouchers' | 'contacts' | 'transactions'>;

export async function backWithEcf(cuadra: Books, transactionId: Id, reading: PaperReading, { contactId, vatIsGuess = false }: BackWith): Promise<{ voucher: Voucher; undo: (on?: Books) => Promise<unknown> }> {
  const { draft } = reading;
  // El número se escribe en su campo: deshacer deja lo que hubiera.
  const before = (await cuadra.transactions.get(transactionId)).values;
  const { value: voucher } = await cuadra.vouchers.attach({ transactionId }, {
    number: draft.voucher,
    source: 'qr',
    ...(draft.date === null ? {} : { docDate: draft.date }),
    ...(contactId === null ? {} : { contactId }),
    // La propina solo la dice el PDF, y solo entra si sus cuentas dan el total del QR.
    ...(reading.paper?.tipMinor == null ? {} : { tipMinor: reading.paper.tipMinor }),
    extra: { issuerTaxId: reading.document.issuer.value, ...(vatIsGuess ? { estimated: ['vat'] } : {}) },
  });
  const taxId = draft.counterparty.taxId;
  let named = false;
  if (reading.contact === null && contactId !== null && taxId !== null && (await cuadra.contacts.get(contactId)).taxId === null) {
    // El último dígito puede no cuadrar y ser así de verdad: es lo que dice el papel.
    await cuadra.contacts.update(contactId, { taxId }, { acceptTaxId: true });
    named = true;
  }
  return {
    voucher,
    // `on`: con qué deshacerlo, si se puso dentro de `compose` y aquellos servicios ya no valen.
    undo: async (on = cuadra) => {
      if (named) await on.contacts.update(contactId!, { taxId: null });
      const { values } = await on.transactions.get(transactionId);
      const written = ([id, v]: [Id, FieldValue]) => {
        const had = before[id];
        return v.type === 'text' && v.value === draft.voucher && !(had?.type === 'text' && had.value === draft.voucher);
      };
      const field = Object.entries(values).find(written)?.[0];
      if (field === undefined) await on.vouchers.void(voucher.id, { reason: t('common.ecf.undoReason') });
      else await on.transactions.update(transactionId, { values: { [field]: before[field] ?? null } });
    },
  };
}
