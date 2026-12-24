// La contraseña de un PDF, igual en Traer, en Anotar y en el comprobante. Vive en el campo y se va con él: ni se guarda ni
// pasa por el estado de nadie. No es un `<form>`: el comprobante ya está dentro de uno.
import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Button, Field, Input } from '../../ui';
import './record.css';

export interface PdfPasswordProps {
  /** El nombre del archivo, para saber cuál la pide. Sin él, ya se está viendo cuál es. */
  name?: string;
  /** La que se probó no era. */
  wrong: boolean;
  busy: boolean;
  onOpen: (password: string) => void;
  /** Abrirlo es lo principal de la pantalla. En un formulario lo principal es guardar. */
  primary?: boolean;
}

export function PdfPassword({ name, wrong, busy, onOpen, primary = false }: PdfPasswordProps) {
  const t = useT('common');
  const field = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(false);
  // La que no era queda marcada: se escribe encima, o se mira con el ojo.
  useEffect(() => {
    if (!wrong || busy) return;
    field.current?.focus();
    field.current?.select();
  }, [wrong, busy]);
  const submit = () => {
    const password = field.current?.value ?? '';
    setEmpty(password === '');
    if (password === '') field.current?.focus();
    else if (!busy) onOpen(password);
  };
  return (
    <div className="rec-unlock" data-compact={!primary || undefined}>
      <Field label={t('pdf.password')} {...(name === undefined ? {} : { help: name })} error={empty ? <span role="alert">{t('pdf.missing')}</span> : wrong && !busy ? <span role="alert">{t('pdf.wrong')}</span> : undefined}>
        <Input
          ref={field}
          type="password"
          name="file-password"
          autoComplete="off"
          enterKeyHint="go"
          autoFocus
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // Enter abre el PDF y nada más: no guarda lo que haya alrededor.
            e.preventDefault();
            e.stopPropagation();
            submit();
          }}
        />
      </Field>
      <Button variant={primary ? 'primary' : 'secondary'} size={primary ? 'lg' : 'md'} icon={KeyRound} loading={busy} onClick={submit}>
        {t('pdf.open')}
      </Button>
    </div>
  );
}
