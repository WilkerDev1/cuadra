// La foto junto al formulario. Con sitio, al lado, para copiar mirando; estrecho, una miniatura que se amplía al tocarla. Con
// una factura electrónica dice además qué puso el QR y qué no trae. Un PDF sale como tal, con su nombre.
import { useState } from 'react';
import { CircleAlert, CircleDashed, FileText, QrCode, X } from 'lucide-react';
import { PendingViewer, usePhotoUrl } from '../../../app/record/Receipts';
import type { EcfWarning } from '../../../core';
import { useT } from '../../../i18n';
import { formatMoney } from '../../../i18n/format';
import { Chip, IconButton, LoadingIndicator, cx } from '../../../ui';
import { NO_MARKS, type InvoiceMarks, type PaperPart } from '../logic/invoice';
import type { PhotoInvoice } from './usePhotoInvoice';

/** De lo que avisa el núcleo, lo que cambia si conviene anotarla. El resto se ve en Impuestos. */
const WORTH_SAYING: readonly EcfWarning[] = ['test', 'buyer_other', 'date_future', 'issuer_digit'];

/** El rótulo de un campo dentro de una frase: «concepto», pero «ITBIS». */
const inline = (label: string): string => (/^\p{Lu}{2}/u.test(label) ? label : label.charAt(0).toLocaleLowerCase() + label.slice(1));

export interface PhotoBesideProps {
  invoice: PhotoInvoice;
  /** Si no hay foto, el PDF que va con esto. */
  doc: File | null;
  marks: InvoiceMarks;
  /** Al lado del formulario, o como miniatura encima. */
  wide: boolean;
  /** El nombre de cada parte, como lo dice el formulario. */
  nameOf: (part: PaperPart) => string;
  /** Lo del papel que no coincide con lo escrito. */
  paper: string;
  onUsePaper: () => void;
  onPart: (part: PaperPart) => void;
  onRemove: () => void;
}

export function PhotoBeside({ invoice, doc, marks, wide, nameOf, paper, onUsePaper, onPart, onRemove }: PhotoBesideProps) {
  const t = useT('capture');
  const tc = useT('common');
  const [open, setOpen] = useState(false);
  const { photo, reading, searching, problem } = invoice;
  const url = usePhotoUrl(photo);
  if (photo === null) {
    return doc === null ? null : (
      <section className="cap-photo" aria-label={tc('receipt.title')}>
        <span className="cap-photo__face">
          <FileText aria-hidden="true" />
        </span>
        <IconButton icon={X} className="cap-photo__remove" label={tc('receipt.removeOne', { name: doc.name })} onClick={onRemove} />
        <div className="cap-photo__text">
          <p className="cap-photo__title">{doc.name}</p>
        </div>
      </section>
    );
  }
  // De una ya anotada no entra nada (`NO_MARKS`): de ella habla el aviso de arriba.
  const warning = reading === null || marks === NO_MARKS ? undefined : WORTH_SAYING.find((w) => reading.draft.warnings.includes(w));
  const list = (parts: Iterable<PaperPart>) => [...parts].map((p) => inline(nameOf(p))).join(', ');
  const title = reading !== null ? t('invoice.title', { number: reading.draft.voucher }) : searching ? t('invoice.searching') : t('invoice.photo');
  // Estrecho, el contacto queda dentro de «Más campos»: su nombre es lo que mejor dice que se leyó la que era.
  const who = wide ? undefined : reading?.contact?.name;

  return (
    <section className="cap-photo" data-wide={wide || undefined} aria-label={t('invoice.photo')}>
      <button type="button" className="cap-photo__face" aria-label={t('invoice.enlarge')} onClick={() => setOpen(true)}>
        {url === null ? <LoadingIndicator label={tc('receipt.preparing')} /> : <img src={url} alt="" decoding="async" draggable={false} />}
      </button>
      <IconButton icon={X} className="cap-photo__remove" label={t('invoice.remove')} onClick={onRemove} />
      <div className="cap-photo__text">
        <div role="status">
          {who === undefined ? null : <p className="cap-photo__head cap-photo__title">{who}</p>}
          <p className={cx('cap-photo__head num', who === undefined && 'cap-photo__title', reading === null && !searching && 'cap-photo__plain')}>{title}</p>
          {/* Sin miniatura estrecha no hay fila de lo que falta: se dice aquí, una sola vez. */}
          {marks === NO_MARKS ? null : (
            <p className="visually-hidden">{marks.read.size === 0 ? '' : t('invoice.summary', { read: list(marks.read) })} {!wide || marks.missing.length === 0 ? '' : t('invoice.lacks', { list: list(marks.missing) })}</p>
          )}
          {warning === undefined ? null : <p className="cap-photo__warn"><CircleAlert aria-hidden="true" /><span>{t(`fiscal.ecf.${warning}`)}</span></p>}
          {marks.pesos === null ? null : <p className="cap-photo__note">{t('invoice.differs', { paper: formatMoney(marks.pesos, { currency: 'DOP' }) })}</p>}
          {problem === null ? null : <p className="cap-photo__note">{problem}</p>}
        </div>
        {marks.other.length === 0 ? null : (
          <p className="cap-photo__warn">
            <CircleAlert aria-hidden="true" />
            <span>
              {t('invoice.differs', { paper })}{' '}
              <button type="button" className="cap-photo__link" onClick={onUsePaper}>{t('invoice.use')}</button>
            </span>
          </p>
        )}
      </div>
      {/* De una en una: primero en qué no coincide, y resuelto eso, lo que falta. */}
      {wide || marks.other.length > 0 || marks.missing.length === 0 ? null : (
        <div className="cap-chips cap-chips--scroll cap-photo__lacks" role="group" aria-label={t('invoice.lacking')}>
          {marks.missing.map((part) => (
            <Chip key={part} icon={CircleDashed} onClick={() => onPart(part)}>
              {nameOf(part)}
            </Chip>
          ))}
        </div>
      )}
      <PendingViewer file={open ? photo : null} onClose={() => setOpen(false)} />
    </section>
  );
}

/** Lo que va a la derecha del rótulo de un campo: lo puso el QR, o el QR no lo trae y sigue vacío. */
export function PaperMark({ part, marks }: { part: PaperPart; marks: InvoiceMarks }) {
  const t = useT('capture');
  if (marks.read.has(part)) return <span className="cap-mark"><QrCode aria-hidden="true" />{t('invoice.fromQr')}</span>;
  if (marks.missing.includes(part)) return <span className="cap-mark" data-lacks><CircleDashed aria-hidden="true" />{t('invoice.lacking')}</span>;
  return null;
}
