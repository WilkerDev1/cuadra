// La foto de la fila, en pequeño, donde las demás llevan su categoría: es lo que la distingue mientras no se escribe.
import { usePhotoUrl } from '../../../app/record/Receipts';

export function ReceiptMark({ file, small = false }: { file: File | null | undefined; small?: boolean }) {
  const url = usePhotoUrl(file ?? null);
  return <span className="bt-receipt" data-small={small || undefined} aria-hidden="true">{url === null ? null : <img src={url} alt="" decoding="async" draggable={false} />}</span>;
}
