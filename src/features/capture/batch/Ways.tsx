// Formas de empezar con algo hecho. Solo con la hoja vacía.
import { Camera, ChevronRight, ClipboardPaste, FileSpreadsheet, Repeat, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { Id, RecurringBatch } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Button, Sheet } from '../../../ui';
import { repeatName } from '../logic/repeat';

export interface WaysProps {
  onPaste: () => void;
  onPhotos: () => void;
  onFile: () => void;
  title: boolean;
  /** Los lotes del libro que se repiten por su nombre. */
  repeats: readonly RecurringBatch[];
  today: string;
  onRepeat: (batchId: Id) => void;
}

export function Ways({ onPaste, onPhotos, onFile, title, repeats, today, onRepeat }: WaysProps) {
  const t = useT('capture');
  const item = (id: string, Icon: LucideIcon, name: string, hint: string, run: () => void) => (
    <li key={id}>
      <button type="button" className="bt-way ui-state" onClick={run}>
        <span className="bt-way__icon"><Icon aria-hidden="true" /></span>
        <span className="bt-way__text">
          <b>{name}</b>
          <small>{hint}</small>
        </span>
        <ChevronRight aria-hidden="true" />
      </button>
    </li>
  );
  const way = (id: string, Icon: LucideIcon, run: () => void) => item(id, Icon, t(`many.way.${id}`), t(`many.way.${id}Hint`), run);
  return (
    <section className="bt-ways" aria-label={t('many.ways')}>
      {title ? <h2>{t('many.ways')}</h2> : null}
      <ul>
        {repeats.map((b) => item(b.lastBatchId, Repeat, t('many.way.repeat', { name: repeatName(b.name) }), t('many.way.repeatHint', { date: formatShortDate(b.lastDate, today), n: b.rows }), () => onRepeat(b.lastBatchId)))}
        {way('paste', ClipboardPaste, onPaste)}
        {way('photos', Camera, onPhotos)}
        {way('file', FileSpreadsheet, onFile)}
      </ul>
    </section>
  );
}

/** Pegar un texto: la lista de la que salen las filas o lo que dice el papel. */
export function PasteSheet({ open, title, onClose, onRead }: { open: boolean; title: string; onClose: () => void; onRead: (text: string) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={title} height="tall">
      {open ? <PasteBody title={title} onRead={onRead} /> : null}
    </Sheet>
  );
}
function PasteBody({ title, onRead }: { title: string; onRead: (text: string) => void }) {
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
      <textarea autoFocus aria-label={title} placeholder={t('many.pastePlace')} value={text} onChange={(e) => setText(e.currentTarget.value)} />
      <Button type="submit" variant="filled" size="lg" fullWidth disabled={text.trim() === ''}>{t('many.pasteRead')}</Button>
    </form>
  );
}
