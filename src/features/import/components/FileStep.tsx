import { Download, FolderOpen, KeyRound, SquarePen } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveFileOrWarn } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { sheetsToXlsxBlob } from '../../../app/data/sheets';
import type { DomainError, Id } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, cx, Field, FieldGroup, Input, Textarea } from '../../../ui';
import { IMPORT_ACCEPT, type ReadFailure } from '../source';

export interface FileStepProps {
  workspaceId: Id;
  text: string;
  onText: (text: string) => void;
  onFile: (file: File) => void;
  reading: boolean;
  failure: ReadFailure | DomainError | null;
  /** Un PDF que pide contraseña. */
  locked: { file: File; wrong: boolean } | null;
  onUnlock: (password: string) => void;
  /** Lo que se eligió es un papel sin lista: anotarlo a mano con él adjunto. */
  onNote: (() => void) | null;
}

/** Paso 1: un archivo o una lista pegada, en el mismo sitio. */
export function FileStep({ workspaceId, text, onText, onFile, reading, failure, locked, onUnlock, onNote }: FileStepProps) {
  const t = useT();
  const cuadra = useCuadra();
  const picker = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState(false);
  // Mientras se abre, el botón se apaga y el foco se cae: si no se pudo, va a lo que se puede hacer.
  useEffect(() => {
    if (failure !== null && !reading && document.activeElement === document.body) (note.current ?? pick.current)?.focus();
  }, [failure, reading]);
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
        <Button ref={pick} size="lg" icon={FolderOpen} loading={reading && locked === null} onClick={() => picker.current?.click()}>
          {t('import.file.pick')}
        </Button>
        <span className="imp-drop__kinds">{t('import.file.kinds')}</span>
      </div>
      {locked === null ? null : <Unlock key={locked.file.name} name={locked.file.name} wrong={locked.wrong} reading={reading} onUnlock={onUnlock} />}
      {failure === null ? null : <Banner tone="error" {...(onNote === null ? {} : { action: <Button ref={note} icon={SquarePen} onClick={onNote}>{t('import.file.note')}</Button> })}>{typeof failure === 'string' ? t(`import.file.${failure}`) : errorMessage(failure, t)}</Banner>}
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

/** La contraseña de un PDF. Vive en el campo y se va con él: ni se guarda ni pasa por el estado. */
function Unlock({ name, wrong, reading, onUnlock }: { name: string; wrong: boolean; reading: boolean; onUnlock: (password: string) => void }) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(false);
  // La que no era queda marcada: se escribe encima, o se mira con el ojo.
  useEffect(() => {
    if (!wrong || reading) return;
    field.current?.focus();
    field.current?.select();
  }, [wrong, reading]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const password = field.current?.value ?? '';
    setEmpty(password === '');
    if (password === '') field.current?.focus();
    else if (!reading) onUnlock(password);
  };
  return (
    <form className="imp-unlock" onSubmit={submit}>
      <Field label={t('import.unlock.label')} help={name} error={empty ? <span role="alert">{t('import.unlock.missing')}</span> : wrong && !reading ? <span role="alert">{t('import.unlock.wrong')}</span> : undefined}>
        <Input ref={field} type="password" name="file-password" autoComplete="off" autoFocus />
      </Field>
      <Button type="submit" variant="primary" size="lg" icon={KeyRound} loading={reading}>
        {t('import.unlock')}
      </Button>
    </form>
  );
}
