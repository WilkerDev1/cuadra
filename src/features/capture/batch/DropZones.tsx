// Al arrastrar archivos encima: son el papel que se mira o un recibo por fila. Se decide al soltar, sin preguntar después.
import { Images, Receipt, type LucideIcon } from 'lucide-react';
import { useFileDrop } from '../../../app/record/Receipts';
import { useT } from '../../../i18n';

export function DropZones({ onPaper, onRows }: { onPaper: (files: File[]) => void; onRows: (files: File[]) => void }) {
  const t = useT('capture');
  return (
    <div className="bt-drops">
      <Zone icon={Images} label={t('many.drop.rows')} onFiles={onRows} />
      <Zone icon={Receipt} label={t('many.drop.paper')} onFiles={onPaper} />
    </div>
  );
}
function Zone({ icon: Icon, label, onFiles }: { icon: LucideIcon; label: string; onFiles: (files: File[]) => void }) {
  const { over, drop } = useFileDrop(onFiles);
  return (
    <div className="bt-drop" data-over={over || undefined} {...drop}>
      <Icon aria-hidden="true" />
      <b>{label}</b>
    </div>
  );
}
