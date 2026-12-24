// La foto de lo que se anota, en la misma pieza que lo leído de un texto. Con sitio, grande al lado del formulario, para
// copiar mirando; estrecho, una miniatura que se amplía al tocarla. Con una factura electrónica dice además qué puso el
// QR, qué no trae, si ya estaba anotada y si cae en un mes cerrado. Un PDF sale como tal, con su nombre.
import { useId, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, CircleDashed, FileText, QrCode } from 'lucide-react';
import { PendingViewer, usePhotoUrl } from '../../../app/record/Receipts';
import type { EcfWarning } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate, formatMoney } from '../../../i18n/format';
import { Button, Chip, LoadingIndicator } from '../../../ui';
import { NO_MARKS, type InvoiceMarks, type PaperPart } from '../logic/invoice';
import { ReadFrom } from './ReadFrom';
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
  keypad: boolean;
  /** El nombre de cada parte, como lo dice el formulario. */
  nameOf: (part: PaperPart) => string;
  /** Lo del papel que no coincide con lo escrito. */
  paper: string;
  onUsePaper: () => void;
  onPart: (part: PaperPart) => void;
  onReplace: (file: File) => void;
  onRemove: () => void;
  /** La factura ya está anotada: de ella no entra nada hasta que se diga. */
  repeated: { onSee: (() => void) | null; onAgain: () => void } | null;
  /** Sube cada vez que se quiere anotar la repetida: la pieza lo acusa, como el monto cuando falta. */
  nudge: number;
  /** El día del papel, si cae en un mes cerrado. */
  closed: { date: string; keptToday: boolean; onSee: (() => void) | null } | null;
  /** En «Más datos» los campos están debajo, cada uno con su marca: los botones que llevan a ellos sobran. */
  fieldsBelow: boolean;
}

export function PhotoBeside({ invoice, doc, marks, keypad, nameOf, paper, onUsePaper, onPart, onReplace, onRemove, repeated, nudge, closed, fieldsBelow }: PhotoBesideProps) {
  const t = useT('capture');
  const tc = useT('common');
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const { photo, reading, searching, problem } = invoice;
  const url = usePhotoUrl(photo);
  const file = photo ?? doc;
  if (file === null) return null;

  // De una ya anotada no entra nada (`NO_MARKS`): de ella se dice solo que ya está.
  const warning = reading === null || marks === NO_MARKS ? undefined : WORTH_SAYING.find((w) => reading.draft.warnings.includes(w));
  const list = (parts: Iterable<PaperPart>) => [...parts].map((p) => inline(nameOf(p))).join(', ');
  const title = photo === null ? file.name : repeated !== null ? t('invoice.known') : reading !== null ? t('invoice.read') : searching ? t('invoice.searching') : t('invoice.photo');
  const detail = reading === null ? '' : [reading.draft.voucher, reading.contact?.name].filter(Boolean).join(' · ');
  // En el teléfono, el monto, el concepto y la fecha ya se ven en el papel: aquí va solo lo que no está a la vista.
  const lacks = keypad && !fieldsBelow && marks.other.length === 0 ? marks.missing.filter((part) => part === 'taxes' || part.startsWith('field:')) : [];
  const enlarge = () => setOpen(true);
  const picture = url === null ? <LoadingIndicator label={tc('receipt.preparing')} /> : <img src={url} alt="" decoding="async" draggable={false} />;

  return (
    <section className="cap-quick cap-photo" data-wide={(!keypad && photo !== null) || undefined} aria-label={photo === null ? tc('receipt.title') : t('invoice.photo')}>
      {/* Repetida, el aviso y sus dos salidas son una sola ficha, que se sacude entera. */}
      <div className="cap-photo__card" key={nudge} data-warn={repeated !== null || undefined} data-shake={(repeated !== null && nudge > 0) || undefined}>
        <ReadFrom
          keypad={keypad}
          warn={repeated !== null}
          changeLabel={t(photo === null ? 'invoice.changeFile' : 'invoice.change')}
          onChange={() => picker.current?.click()}
          removeLabel={photo === null ? tc('receipt.removeOne', { name: file.name }) : t('invoice.remove')}
          onRemove={onRemove}
          face={
            photo === null ? (
              <FileText aria-hidden="true" />
            ) : (
              <button type="button" className="cap-photo__face" aria-label={t('invoice.enlarge')} onClick={enlarge}>
                {picture}
              </button>
            )
          }
        >
          <p className="cap-read__title" id={titleId} role="status">
            {title}
          </p>
          {detail === '' ? null : <p className="cap-read__detail num">{detail}</p>}
        </ReadFrom>
        {repeated === null ? null : (
          <div className="cap-photo__again" data-part="repeated">
            {repeated.onSee === null ? null : (
              <Button variant="primary" size="sm" aria-describedby={titleId} onClick={repeated.onSee}>
                {t('invoice.see')}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={repeated.onAgain}>
              {t('invoice.again')}
            </Button>
          </div>
        )}
      </div>

      {marks === NO_MARKS ? null : (
        <p className="visually-hidden" role="status">
          {marks.read.size === 0 ? '' : t('invoice.summary', { read: list(marks.read) })} {marks.missing.length === 0 ? '' : t('invoice.lacks', { list: list(marks.missing) })}
        </p>
      )}
      {closed === null ? null : (
        <Note>
          {t('invoice.closed', { date: formatDate(closed.date) })} {closed.keptToday ? t('invoice.closedToday') : ''}{' '}
          {closed.onSee === null ? null : (
            <button type="button" className="cap-photo__link" onClick={closed.onSee}>
              {tGlobal('ledger.lock.open.closing')}
            </button>
          )}
        </Note>
      )}
      {warning === undefined ? null : <Note>{t(`fiscal.ecf.${warning}`)}</Note>}
      {marks.pesos === null ? null : <Note>{t('invoice.differs', { paper: formatMoney(marks.pesos, { currency: 'DOP' }) })}</Note>}
      {problem === null ? null : <Note>{problem}</Note>}
      {marks.other.length === 0 ? null : (
        <Note>
          {t('invoice.differs', { paper })}{' '}
          <button type="button" className="cap-photo__link" onClick={onUsePaper}>
            {t('invoice.use')}
          </button>
        </Note>
      )}
      {/* De una en una: primero en qué no coincide, y resuelto eso, lo que falta. */}
      {lacks.length === 0 ? null : (
        <div className="cap-chips cap-photo__lacks" role="group" aria-label={t('invoice.lacking')}>
          <span className="cap-photo__lead" aria-hidden="true">
            {t('invoice.missing')}
          </span>
          {lacks.map((part) => (
            <Chip key={part} icon={CircleDashed} onClick={() => onPart(part)}>
              {nameOf(part)}
            </Chip>
          ))}
        </div>
      )}
      {keypad || photo === null ? null : (
        <button type="button" className="cap-photo__large" aria-label={t('invoice.enlarge')} onClick={enlarge}>
          {picture}
        </button>
      )}
      <input
        ref={picker}
        type="file"
        accept={photo === null ? 'image/*,application/pdf' : 'image/*'}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-replace
        onChange={(e) => {
          const next = e.currentTarget.files?.[0];
          // El mismo archivo dos veces seguidas no avisa si no se vacía.
          e.currentTarget.value = '';
          if (next !== undefined) onReplace(next);
        }}
      />
      <PendingViewer file={open ? photo : null} onClose={() => setOpen(false)} />
    </section>
  );
}

/** Algo del papel que hay que mirar antes de anotar. */
function Note({ children }: { children: ReactNode }) {
  return (
    <p className="cap-photo__note" role="status">
      <CircleAlert aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Lo que va a la derecha del rótulo de un campo: lo puso el QR, o el QR no lo trae y sigue vacío. */
export function PaperMark({ part, marks }: { part: PaperPart; marks: InvoiceMarks }) {
  const t = useT('capture');
  if (marks.read.has(part))
    return (
      <span className="cap-mark">
        <QrCode aria-hidden="true" />
        {t('invoice.fromQr')}
      </span>
    );
  if (marks.missing.includes(part))
    return (
      <span className="cap-mark" data-lacks>
        <CircleDashed aria-hidden="true" />
        {t('invoice.lacking')}
      </span>
    );
  return null;
}
