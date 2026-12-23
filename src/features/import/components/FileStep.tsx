import { Download, FolderOpen } from 'lucide-react';
import { useRef, type ClipboardEvent, type DragEvent } from 'react';
import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveFileOrWarn } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { sheetsToXlsxBlob } from '../../../app/data/sheets';
import type { DomainError, Id } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, cx, Field, FieldGroup, Textarea } from '../../../ui';
import { IMPORT_ACCEPT, type ReadFailure } from '../source';

/** Paso 1: un archivo o una lista pegada, en el mismo sitio. */
export function FileStep({ workspaceId, text, onText, onFile, reading, failure }: { workspaceId: Id; text: string; onText: (text: string) => void; onFile: (file: File) => void; reading: boolean; failure: ReadFailure | DomainError | null }) {
  const t = useT();
  const cuadra = useCuadra();
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (files: FileList | null | undefined) => {
    const file = files?.[0];
    // Soltar o pegar otro mientras se abre uno: se ignora, como el botón.
    if (file !== undefined && !reading) onFile(file);
  };
  const drop = (e: DragEvent) => {
    if (e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };
  // Copiar celdas en Excel deja también una foto de ellas: si hay texto, manda el texto.
  const paste = (e: ClipboardEvent) => {
    if (e.clipboardData.files.length === 0 || e.clipboardData.getData('text/plain') !== '') return;
    e.preventDefault();
    take(e.clipboardData.files);
  };
  const template = async () => {
    const headers = await cuadra.importCsv.template(workspaceId);
    const name = t('import.template.name');
    await saveFileOrWarn(await sheetsToXlsxBlob([{ name: t('import.template.sheet'), columns: headers.map((header) => ({ key: header, header, type: 'text' })), rows: [] }]), `${name}.xlsx`);
  };
  return (
    <div className="imp-file" onPaste={paste} onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={drop}>
      <div className={cx('imp-drop', over && 'is-over')} onDragEnter={() => setOver(true)} onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)}>
        <input ref={picker} type="file" hidden accept={IMPORT_ACCEPT} onChange={(e) => { take(e.currentTarget.files); e.currentTarget.value = ''; }} />
        <Button size="lg" icon={FolderOpen} loading={reading} onClick={() => picker.current?.click()}>
          {t('import.file.pick')}
        </Button>
        <span className="imp-drop__kinds">{t('import.file.kinds')}</span>
      </div>
      {failure === null ? null : <Banner tone="error">{typeof failure === 'string' ? t(`import.file.${failure}`) : errorMessage(failure, t)}</Banner>}
      <FieldGroup>
        <Field label={t('import.text.label')}>
          <Textarea rows={8} value={text} onChange={(e) => onText(e.currentTarget.value)} placeholder={t('import.text.example')} spellCheck={false} />
        </Field>
      </FieldGroup>
      <div>
        <Button variant="ghost" icon={Download} onClick={() => void template()}>
          {t('import.template')}
        </Button>
      </div>
    </div>
  );
}
