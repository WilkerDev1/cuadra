// La foto junto al formulario. Ancho: al lado, para copiar mirando. Teléfono: una miniatura que se amplía al tocarla. Con
// una factura electrónica dice además qué puso el QR y qué no trae.
import { useState } from 'react';
import { CircleAlert, CircleDashed, QrCode, X } from 'lucide-react';
import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { knownPath } from '../../../app/record/ecfPhoto';
import { PendingViewer, usePhotoUrl } from '../../../app/record/Receipts';
import type { EcfWarning } from '../../../core';
import { useT } from '../../../i18n';
import { formatMoney } from '../../../i18n/format';
import { IconButton, LoadingIndicator } from '../../../ui';
import type { InvoiceMarks, PaperPart } from '../logic/invoice';
import type { PhotoInvoice } from './usePhotoInvoice';

/** De lo que avisa el núcleo, lo que cambia si conviene anotarla. El resto se ve en Impuestos. */
const WORTH_SAYING: readonly EcfWarning[] = ['test', 'buyer_other', 'date_future', 'issuer_digit'];

/** El rótulo de un campo dentro de una frase: «concepto», pero «ITBIS». */
const inline = (label: string): string => (/^\p{Lu}{2}/u.test(label) ? label : label.charAt(0).toLocaleLowerCase() + label.slice(1));

export interface PhotoBesideProps {
  invoice: PhotoInvoice;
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
  /** Con el aparato prestado no se abre lo que ya hay. */
  canOpen: boolean;
}

export function PhotoBeside({ invoice, marks, wide, nameOf, paper, onUsePaper, onPart, onRemove, canOpen }: PhotoBesideProps) {
  const t = useT('capture');
  const tc = useT('common');
  const ws = useWorkspaceId();
  const [open, setOpen] = useState(false);
  const { photo, reading, searching, problem } = invoice;
  const url = usePhotoUrl(photo);
  if (photo === null) return null;
  const known = reading?.known ?? null;
  const path = known === null || !canOpen ? null : knownPath(ws, known);
  const warning = reading === null || known !== null ? undefined : WORTH_SAYING.find((w) => reading.draft.warnings.includes(w));
  const list = (parts: Iterable<PaperPart>) => [...parts].map((p) => inline(nameOf(p))).join(', ');
  const title = reading !== null ? t('invoice.title', { number: reading.draft.voucher }) : searching ? t('invoice.searching') : wide ? null : t('invoice.photo');

  return (
    <section className="cap-photo" data-wide={wide || undefined} aria-label={t('invoice.photo')}>
      <button type="button" className="cap-photo__face" aria-label={t('invoice.enlarge')} onClick={() => setOpen(true)}>
        {url === null ? <LoadingIndicator label={tc('receipt.preparing')} /> : <img src={url} alt="" decoding="async" draggable={false} />}
      </button>
      <IconButton icon={X} className="cap-photo__remove" label={t('invoice.remove')} onClick={onRemove} />
      <div className="cap-photo__text">
        <div role="status">
          {title === null ? null : <p className="cap-photo__title num">{title}</p>}
          {reading === null || known !== null ? null : (
            <p className="visually-hidden">{t('invoice.summary', { read: list(marks.read) })} {marks.missing.length === 0 ? '' : t('invoice.lacks', { list: list(marks.missing) })}</p>
          )}
          {known === null ? null : (
            <p className="cap-photo__warn">
              <CircleAlert aria-hidden="true" />
              <span>
                {t('invoice.known')} {path === null ? null : <Link to={path} viewTransition>{t('invoice.see')}</Link>}
              </span>
            </p>
          )}
          {warning === undefined ? null : <p className="cap-photo__warn"><CircleAlert aria-hidden="true" /><span>{t(`fiscal.ecf.${warning}`)}</span></p>}
          {known !== null || marks.pesos === null ? null : <p className="cap-photo__note">{t('invoice.differs', { paper: formatMoney(marks.pesos, { currency: 'DOP' }) })}</p>}
          {problem === null ? null : <p className="cap-photo__note">{problem}</p>}
        </div>
        {known !== null || marks.other.length === 0 ? null : (
          <p className="cap-photo__warn">
            <CircleAlert aria-hidden="true" />
            <span>
              {t('invoice.differs', { paper })}{' '}
              <button type="button" className="cap-photo__link" onClick={onUsePaper}>{t('invoice.use')}</button>
            </span>
          </p>
        )}
        {/* De una en una: primero en qué no coincide, y resuelto eso, lo que falta. */}
        {wide || known !== null || marks.other.length > 0 || marks.missing.length === 0 ? null : (
          <p className="cap-photo__lacks">
            <CircleDashed aria-hidden="true" />
            <span>
              {t('invoice.notInQr')}{' '}
              {marks.missing.map((part, i) => (
                <span key={part}>
                  <button type="button" className="cap-photo__link" onClick={() => onPart(part)}>{inline(nameOf(part))}</button>
                  {i < marks.missing.length - 1 ? ', ' : ''}
                </span>
              ))}
            </span>
          </p>
        )}
      </div>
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
