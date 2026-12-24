import { FolderOpen, KeyRound, Lock } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../../../app/data/hooks';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { BACKUP_ACCEPT, MAX_BACKUP_BYTES } from '../../../app/data/backupFile';
import { errorMessage } from '../../../app/data/errorMessage';
import { useGo } from '../../../app/registry/navigation';
import { takeFile } from '../../../app/state/openedFile';
import { useUiStore } from '../../../app/state/uiStore';
import { isCryptoAvailable, type BackupInspection, type BackupKey } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, getLocale } from '../../../i18n/format';
import { Banner, Button, Card, Dialog, DoneMark, Field, FieldGroup, InfoTip, PasswordInput } from '../../../ui';
import { lastVerifiedAfterRestore, localIsoDate } from '../logic';

type View =
  /** `discarded`: había un respaldo abierto y se cerró solo (bloqueo de la sesión). Se dice: volver en silencio al inicio parece un fallo. */
  | { kind: 'idle'; discarded?: true }
  | { kind: 'reading'; name: string }
  | { kind: 'locked'; name: string; triedSession: boolean; error: string | null }
  | { kind: 'ready'; name: string; encrypted: boolean; info: BackupInspection }
  | { kind: 'failed'; name: string; message: string }
  | { kind: 'restored'; workspaces: number; transactions: number };

interface Added {
  wsId: string;
  name: string;
}

/**
 * Lo que hace falta para restaurar, fuera del estado de React (no llega al DOM ni a las herramientas de React) y
 * borrado al terminar, al elegir otro archivo o al bloquearse la sesión. El archivo no se guarda abierto: se lee por
 * partes cada vez. `password` es la de la sesión o la que se escribió.
 */
interface Secret {
  file: File;
  password?: BackupKey;
}

const DISCARDED: View = { kind: 'idle', discarded: true };

/** Restaurar: elegir archivo, ver qué trae, y reemplazar todo o sumar un espacio. */
export function RestoreCard() {
  const t = useT();
  const cuadra = useCuadra();
  const go = useGo();
  const toast = useUiStore((s) => s.pushToast);
  const ids = useId();
  const picker = useRef<HTMLInputElement>(null);
  const auth = useAuth();
  const [view, setView] = useState<View>({ kind: 'idle' });
  const secret = useRef<Secret | null>(null);
  // Sube al elegir archivo y al bloquear: una lectura o un descifrado que termina después ya no vale, y su texto en
  // claro no debe quedarse en memoria con la sesión bloqueada.
  const attempt = useRef(0);
  // Una restauración o una suma en marcha no se detiene con el bloqueo: decir «no se cambió nada» sería falso.
  const working = useRef(false);
  // Campo no controlado: la contraseña no pasa por el estado de React ni queda en el atributo value.
  const pwInput = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState<'restore' | string | null>(null);
  const [added, setAdded] = useState<Record<string, Added>>({});

  const fail = (error: unknown) =>
    toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });

  const forget = () => {
    secret.current = null;
    if (pwInput.current !== null) pwInput.current.value = '';
    setMissing(false);
  };

  // Al bloquearse la sesión no queda nada del respaldo abierto: ni el texto descifrado ni la contraseña.
  useEffect(() => {
    if (!auth.locked) return;
    attempt.current += 1;
    forget();
    setConfirmOpen(false);
    if (working.current) return;
    setView((v) => (v.kind === 'reading' || v.kind === 'locked' || v.kind === 'ready' ? DISCARDED : v));
  }, [auth.locked]);

  const inspect = async (mine: number, next: Secret, session: boolean) => {
    const { name } = next.file;
    const info = await cuadra.backup.inspect(next.file, next.password === undefined ? undefined : { password: next.password });
    if (mine !== attempt.current) return;
    if (info.ok) {
      secret.current = next;
      if (pwInput.current !== null) pwInput.current.value = '';
      setView({ kind: 'ready', name, encrypted: info.encrypted, info });
      return;
    }
    const code = info.error ?? 'backup_invalid';
    if (code === 'password_required' || code === 'wrong_password') {
      secret.current = { file: next.file };
      setView((v) => ({
        kind: 'locked', name,
        triedSession: session || (v.kind === 'locked' && v.triedSession),
        error: session || next.password === undefined ? null : t(`errors.${code}`),
      }));
      return;
    }
    forget();
    setView({ kind: 'failed', name, message: t(`errors.${code}`) });
  };

  // El campo se vacía al abrir el selector, no al recibir el archivo: así se puede volver a elegir el mismo y el
  // navegador conserva el archivo mientras se lee.
  const pick = () => {
    const el = picker.current;
    if (el === null) return;
    el.value = '';
    el.click();
  };

  const open = async (file: File | undefined) => {
    attempt.current += 1;
    const mine = attempt.current;
    setAdded({});
    forget();
    if (file === undefined) {
      setView({ kind: 'failed', name: t('backup.restore.title'), message: t('backup.restore.noFile') });
      return;
    }
    if (file.size > MAX_BACKUP_BYTES) {
      setView({ kind: 'failed', name: file.name, message: t('errors.backup_invalid') });
      return;
    }
    setView({ kind: 'reading', name: file.name });
    try {
      // Con la contraseña activada se prueba primero la de la sesión: lo normal es que el respaldo sea de aquí.
      const session = auth.enabled && !auth.locked && isCryptoAvailable();
      await inspect(mine, session ? { file, password: cuadra.auth.fileKey } : { file }, session);
    } catch (error) {
      if (mine === attempt.current) setView({ kind: 'failed', name: file.name, message: errorMessage(error, t) });
    }
  };

  // El que se eligió en Traer datos, o se compartió con Cuadra, y resultó ser un respaldo.
  useEffect(() => {
    const file = takeFile();
    if (file !== null) void open(file);
  }, []);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    const password = pwInput.current?.value ?? '';
    if (view.kind !== 'locked' || secret.current === null || busy !== null) return;
    if (password === '') {
      setMissing(true);
      pwInput.current?.focus();
      return;
    }
    setBusy('unlock');
    try {
      await inspect(attempt.current, { file: secret.current.file, password }, false);
      // Si no era, se escribe otra encima.
      pwInput.current?.select();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  const restoreAll = async () => {
    const sec = secret.current;
    if (view.kind !== 'ready') return;
    if (sec === null) {
      setConfirmOpen(false);
      setView(DISCARDED);
      return;
    }
    working.current = true;
    setBusy('restore');
    try {
      const localBefore = await cuadra.settings.get('backup.lastVerifiedAt');
      const out = await cuadra.backup.restoreAll(sec.file, { confirm: true, ...(sec.password === undefined ? {} : { password: sec.password }) });
      // La marca «Último respaldo» viaja en el archivo y el núcleo la repone: se queda la más reciente.
      const keep = lastVerifiedAfterRestore(localBefore, view.info.createdAt);
      if (keep !== null) await cuadra.backup.markVerified(keep);
      forget();
      setConfirmOpen(false);
      setView({ kind: 'restored', workspaces: out.workspaces, transactions: out.transactions });
      toast({ message: 'backup.restore.done' });
    } catch (error) {
      setConfirmOpen(false);
      fail(error);
      if (secret.current === null) setView(DISCARDED); // se bloqueó mientras tanto: hay que volver a elegir el archivo
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  const addWorkspace = async (id: string, name: string) => {
    const sec = secret.current;
    if (view.kind !== 'ready') return;
    if (sec === null) {
      setView(DISCARDED);
      return;
    }
    working.current = true;
    setBusy(id);
    try {
      const out = await cuadra.backup.importWorkspace(sec.file, id, sec.password === undefined ? undefined : { password: sec.password });
      setAdded((a) => ({ ...a, [id]: { wsId: out.value.id, name: out.value.name } }));
      toast({ message: 'backup.restore.added', params: { name } });
    } catch (error) {
      fail(error);
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  const summary = (info: BackupInspection): string => {
    const date = localIsoDate(info.createdAt);
    return t('backup.restore.summary', {
      ws: info.workspaces.length,
      acc: info.counts.accounts ?? 0,
      tx: info.counts.transactions ?? 0,
      date: date === null ? '—' : formatDate(date, getLocale()),
    });
  };

  const ready = view.kind === 'ready' ? view : null;

  return (
    <Card as="section" aria-labelledby={`${ids}-h`} className="bk-card">
      <div className="bk-cardhead">
        <h2 id={`${ids}-h`} className="bk-h2">
          {t('backup.restore.title')}
        </h2>
        <InfoTip>{t('backup.restore.tip')}</InfoTip>
      </div>

      <input
        ref={picker}
        type="file"
        className="visually-hidden"
        accept={BACKUP_ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        data-testid="restore-file"
        onChange={(e: ChangeEvent<HTMLInputElement>) => void open(e.target.files?.[0])}
      />

      {view.kind === 'idle' ? (
        <>
          {view.discarded === true ? <Banner tone="info">{t('backup.restore.discarded')}</Banner> : null}
          <div>
            <PickButton onClick={pick} label={t('backup.restore.pick')} />
          </div>
        </>
      ) : null}

      {view.kind === 'reading' ? (
        <p className="bk-note" role="status">
          {t('backup.restore.reading')}
        </p>
      ) : null}

      {view.kind === 'failed' ? (
        <div className="bk-stack">
          <Banner tone="warn" title={view.name}>
            {view.message}
          </Banner>
          <div>
            <PickButton onClick={pick} label={t('backup.restore.pickAnother')} />
          </div>
        </div>
      ) : null}

      {view.kind === 'locked' ? (
        <form className="bk-stack" onSubmit={(e) => void unlock(e)} noValidate>
          <p className="bk-file">
            <Lock aria-hidden="true" /> <span className="bk-file__name">{view.name}</span>
          </p>
          <FieldGroup>
            <Field
              label={t('backup.restore.password')}
              error={missing ? t('auth.lock.passwordRequired') : (view.error ?? undefined)}
              help={missing || view.error !== null ? undefined : t(view.triedSession ? 'backup.restore.protectedOther' : 'backup.restore.protected')}
            >
              <PasswordInput
                ref={pwInput}
                name="restore-password"
                autoComplete="off"
                autoFocus
                enterKeyHint="go"
                defaultValue=""
                onInput={() => {
                  setMissing(false);
                  setView((v) => (v.kind === 'locked' && v.error !== null ? { ...v, error: null } : v));
                }}
              />
            </Field>
          </FieldGroup>
          <div className="bk-actions">
            <Button type="submit" variant="secondary" icon={KeyRound} loading={busy === 'unlock'}>
              {t('backup.restore.unlock')}
            </Button>
            <PickButton onClick={pick} label={t('backup.restore.pickAnother')} ghost />
          </div>
        </form>
      ) : null}

      {ready !== null ? (
        <div className="bk-stack">
          <p className="bk-file">
            <span className="bk-file__name">{ready.name}</span>
            {ready.encrypted ? (
              <span className="bk-tag">
                <Lock aria-hidden="true" /> {t('backup.restore.encryptedTag')}
              </span>
            ) : null}
          </p>
          <p className="bk-summary num" data-testid="restore-summary">
            {summary(ready.info)}
          </p>
          {ready.info.needsUpgrade ? <p className="bk-note">{t('backup.restore.upgrade')}</p> : null}

          <ul role="list" className="bk-spaces" aria-label={t('backup.restore.spaces')}>
            {ready.info.workspaces.map((w) => {
              const done = added[w.id];
              return (
                <li key={w.id} className="bk-space">
                  <span className="bk-space__name">{w.name}</span>
                  <span className="bk-space__meta num">
                    {t('backup.restore.spaceMeta', { acc: w.accounts, tx: w.transactions })}
                  </span>
                  <span className="bk-space__act">
                    {done === undefined ? (
                      <Button variant="secondary" loading={busy === w.id} aria-label={t('backup.restore.addLabel', { name: w.name })} onClick={() => void addWorkspace(w.id, w.name)}>
                        {t('backup.restore.add')}
                      </Button>
                    ) : (
                      <Button variant="ghost" onClick={() => go(`/e/${done.wsId}`)}>
                        {t('backup.restore.openSpace')}
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>

          <div className="bk-actions">
            {ready.info.scope === 'all' ? (
              <Button variant="danger" onClick={() => setConfirmOpen(true)}>
                {t('backup.restore.all')}
              </Button>
            ) : (
              <p className="bk-note">{t('backup.restore.single')}</p>
            )}
            <PickButton onClick={pick} label={t('backup.restore.pickAnother')} ghost />
          </div>

          <Dialog
            open={confirmOpen}
            onClose={() => setConfirmOpen(false)}
            variant="destructive"
            title={t('backup.restore.confirmTitle')}
            description={t('backup.restore.confirmBody', { summary: summary(ready.info) })}
            confirmLabel={t('backup.restore.confirmAction')}
            confirmLoading={busy === 'restore'}
            onConfirm={() => void restoreAll()}
          />
        </div>
      ) : null}

      {view.kind === 'restored' ? (
        <div className="bk-done" role="status">
          <DoneMark size="3.5rem" />
          <div className="bk-done__text">
            <p className="bk-done__title">{t('backup.restore.done')}</p>
            <p className="bk-note">{t('backup.restore.doneBody', { ws: view.workspaces, tx: view.transactions })}</p>
            <p className="bk-note">{t('backup.restore.doneCopy')}</p>
            <PickButton onClick={pick} label={t('backup.restore.pickAnother')} ghost />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function PickButton({ onClick, label, ghost = false }: { onClick: () => void; label: string; ghost?: boolean }) {
  return (
    <Button variant={ghost ? 'ghost' : 'secondary'} icon={FolderOpen} onClick={onClick}>
      {label}
    </Button>
  );
}
