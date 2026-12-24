// Un papel en PDF que pide contraseña: se escribe donde iría el papel. La pieza es la de «Anotar» y «Traer».
import { FileLock, X } from 'lucide-react';
import { PdfPassword } from '../../../app/record/PdfPassword';
import { useT } from '../../../i18n';
import { IconButton } from '../../../ui';

export interface Locked {
  file: File;
  /** La que se probó no era. */
  wrong: boolean;
  busy: boolean;
}

export function LockedPaper({ locked, onOpen, onRemove }: { locked: Locked; onOpen: (password: string) => void; onRemove: () => void }) {
  const t = useT('capture');
  return (
    <section id="bt-papel" className="bt-lock" aria-label={t('many.paper.name')}>
      <div className="bt-lock__head">
        <FileLock aria-hidden="true" />
        <span className="bt-lock__name">{locked.file.name}</span>
        <IconButton size="sm" icon={X} label={t('many.paper.remove')} onClick={onRemove} />
      </div>
      <PdfPassword wrong={locked.wrong} busy={locked.busy} onOpen={onOpen} />
    </section>
  );
}
