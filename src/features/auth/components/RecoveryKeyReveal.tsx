import { Copy, Download, Printer } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Button, Checkbox, FieldGroup, FieldNote } from '../../../ui';
import { buildRecoveryFile, formatRecoveryKey, localIsoDate, recoveryKeyGroups } from '../logic/recoveryFile';
import { saveTextFile } from '../../../app/data/download';

export interface RecoveryKeyRevealProps {
  recoveryKey: string;
  profileName: string | null;
  /** Se llama cuando la persona marcó «Ya la guardé» y pulsó Listo. Después la clave no se vuelve a ver. */
  onDone: () => void;
}

type Feedback = { key: string; tone: 'ok' | 'warn' } | null;

/**
 * La clave de recuperación se enseña UNA vez: copiar, guardar en archivo, imprimir y casilla «Ya la guardé».
 * Es un paso con su propio encabezado (recibe el foco al aparecer), no un toast ni un diálogo que se cierre solo.
 */
export function RecoveryKeyReveal({ recoveryKey, profileName, onDone }: RecoveryKeyRevealProps) {
  const t = useT();
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  const [missing, setMissing] = useState(false);
  const check = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const formatted = formatRecoveryKey(recoveryKey);
  const groups = recoveryKeyGroups(recoveryKey);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Al imprimir solo sale la hoja de la clave (ver @media print en auth.css).
  useEffect(() => {
    const done = () => document.documentElement.classList.remove('auth-printing');
    window.addEventListener('afterprint', done);
    return () => {
      window.removeEventListener('afterprint', done);
      done();
    };
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setFeedback({ key: 'auth.recovery.copied', tone: 'ok' });
    } catch {
      setFeedback({ key: 'auth.recovery.copyFailed', tone: 'warn' });
    }
  };

  const download = () => {
    const now = new Date();
    const iso = localIsoDate(now);
    const file = buildRecoveryFile({ recoveryKey, profileName, dateLabel: formatDate(iso), isoDate: iso, t });
    void saveTextFile(file.text, file.name).then(
      (outcome) => {
        if (outcome !== 'cancelled') setFeedback({ key: 'auth.recovery.downloaded', tone: 'ok' });
      },
      () => setFeedback({ key: 'auth.recovery.downloadFailed', tone: 'warn' }),
    );
  };

  const print = () => {
    document.documentElement.classList.add('auth-printing');
    window.print();
  };

  return (
    <section className="auth-key" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1} className="auth-key__title">
        {t('auth.recovery.title')}
      </h2>
      <p className="auth-key__body">{t('auth.recovery.body')}</p>

      <div className="auth-key__sheet">
        <p className="auth-key__print-head" aria-hidden="true">
          {t('auth.file.heading')}
          {profileName === null ? null : ` · ${profileName}`}
        </p>
        <p className="auth-key__value">
          {groups.map((g, i) => (
            <span key={i} className="auth-key__group" aria-hidden="true">
              {g}
            </span>
          ))}
          <span className="visually-hidden">{t('auth.recovery.keyAria', { key: groups.join(' ') })}</span>
        </p>
        <p className="auth-key__print-foot" aria-hidden="true">
          {t('auth.file.howTo')}
        </p>
      </div>

      <div className="auth-key__actions">
        <Button icon={Copy} onClick={() => void copy()}>
          {t('auth.recovery.copy')}
        </Button>
        <Button icon={Download} onClick={download}>
          {t('auth.recovery.download')}
        </Button>
        <Button icon={Printer} onClick={print}>
          {t('auth.recovery.print')}
        </Button>
      </div>
      <p className="auth-key__feedback" role="status" data-tone={feedback?.tone}>
        {feedback === null ? '' : t(feedback.key)}
      </p>

      <form
        className="auth-key__confirm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (saved) return onDone();
          setMissing(true);
          check.current?.focus();
        }}
      >
        <FieldGroup>
          <Checkbox
            ref={check}
            label={t('auth.recovery.confirm')}
            checked={saved}
            aria-invalid={missing || undefined}
            aria-describedby={missing ? noteId : undefined}
            onChange={(v) => {
              setSaved(v);
              setMissing(false);
            }}
          />
          {missing ? <FieldNote id={noteId}>{t('auth.recovery.mustConfirm')}</FieldNote> : null}
        </FieldGroup>
        <Button type="submit" variant="primary" size="lg">
          {t('auth.recovery.done2')}
        </Button>
      </form>
    </section>
  );
}
