// Formas de empezar con algo hecho. Solo con la hoja vacía.
import { Camera, ChevronRight, ClipboardPaste, FileSpreadsheet, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../../i18n';
import { Button, Sheet } from '../../../ui';

export function Ways({ onPaste, onPhotos, onFile, title }: { onPaste: () => void; onPhotos: () => void; onFile: () => void; title: boolean }) {
  const t = useT('capture');
  const way = (id: string, Icon: LucideIcon, run: () => void) => (
    <li key={id}>
      <button type="button" className="bt-way ui-state" onClick={run}>
        <span className="bt-way__icon"><Icon aria-hidden="true" /></span>
        <span className="bt-way__text">
          <b>{t(`many.way.${id}`)}</b>
          <small>{t(`many.way.${id}Hint`)}</small>
        </span>
        <ChevronRight aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <section className="bt-ways" aria-label={t('many.ways')}>
      {title ? <h2>{t('many.ways')}</h2> : null}
      <ul>
        {way('paste', ClipboardPaste, onPaste)}
        {way('photos', Camera, onPhotos)}
        {way('file', FileSpreadsheet, onFile)}
      </ul>
    </section>
  );
}

/** Pegar una lista: si el navegador deja leer el portapapeles, ya sale puesta. */
export function PasteSheet({ open, onClose, onRead }: { open: boolean; onClose: () => void; onRead: (text: string) => void }) {
  const t = useT('capture');
  return (
    <Sheet open={open} onClose={onClose} title={t('many.way.paste')} height="tall">
      {open ? <PasteBody onRead={onRead} /> : null}
    </Sheet>
  );
}
function PasteBody({ onRead }: { onRead: (text: string) => void }) {
  const t = useT('capture');
  const [text, setText] = useState('');
  return (
    <form
      className="bt-paste"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() !== '') onRead(text);
      }}
    >
      <textarea autoFocus aria-label={t('many.way.paste')} placeholder={t('many.pastePlace')} value={text} onChange={(e) => setText(e.currentTarget.value)} />
      <Button type="submit" variant="filled" size="lg" fullWidth disabled={text.trim() === ''}>{t('many.pasteRead')}</Button>
    </form>
  );
}
