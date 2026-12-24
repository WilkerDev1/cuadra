import { CircleAlert, Download, Share2 } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useAuth, useSetting, useWorkspaces } from '../../../app/data/hooks';
import { ageText, backupAge } from '../../../app/data/backupAge';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { saveBackup } from '../../../app/data/backupFile';
import { canShareFile, shareFile } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { backupVerified, playMoment, useMoment } from '../../../app/moments';
import { useSettingsSpace } from '../../../app/settings';
import { useUiStore } from '../../../app/state/uiStore';
import { isCryptoAvailable, type BackupScope } from '../../../core';
import { formatDate, getLocale } from '../../../i18n/format';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, Card, Field, FieldGroup, InfoTip, Select, StampSlot, Switch } from '../../../ui';
import { formatBytes, localIsoDate } from '../logic';

interface ExportResult {
  name: string;
  bytes: number;
  encrypted: boolean;
  blob: Blob;
  /** El primero de este libro: hay que decir que se saque del equipo. */
  first: boolean;
}

/** Estado del último respaldo + descarga: la acción principal de la pantalla. */
export function ExportCard() {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const toast = useUiStore((s) => s.pushToast);
  const [lastAt] = useSetting('backup.lastVerifiedAt');
  const [reminder] = useSetting('backup.reminderDays');
  const workspaces = useWorkspaces();
  const current = useSettingsSpace();
  const ids = useId();

  const [scope, setScope] = useState<'all' | 'workspace'>('all');
  const [picked, setPicked] = useState('');
  // Con la contraseña activada, el respaldo sale cifrado con ella salvo que la persona lo apague a propósito.
  const [encrypt, setEncrypt] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  const stamp = useMoment('backup_verified', null);

  const list = workspaces.data ?? [];
  // Se propone el espacio en el que se está.
  const wsId = list.some((w) => w.id === picked) ? picked : ((list.find((w) => w.id === current?.id) ?? list[0])?.id ?? '');

  const canEncrypt = auth.enabled;
  const cryptoOk = useMemo(() => isCryptoAvailable(), []);
  const reminderDays = reminder ?? 30;
  const loadingLast = lastAt === undefined;
  const age = backupAge(lastAt ?? null, new Date(), reminderDays);
  const showWarn = age.overdue && !loadingLast;
  const lastDate = lastAt === null || lastAt === undefined ? null : localIsoDate(lastAt);

  const noSpaces = scope === 'workspace' && workspaces.data?.length === 0;
  const withPassword = encrypt && canEncrypt && cryptoOk;
  const plainOnPurpose = canEncrypt && cryptoOk && !encrypt;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || noSpaces) return;
    setBusy(true);
    setResult(null);
    try {
      // Si se guarda antes de que llegue la lista, se espera por ella.
      const target: BackupScope = scope === 'all' ? { scope: 'all' } : { scope: 'workspace', workspaceId: wsId || (await cuadra.workspaces.list())[0]!.id };
      // Se mira antes de guardar: después ya queda marcado.
      const first = (await cuadra.settings.get('backup.lastVerifiedAt')) === null;
      // El núcleo lo escribe, lo vuelve a leer entero y lo compara antes de entregarlo.
      const out = await saveBackup(cuadra, target, { encrypt: withPassword, ask: t('backup.export.download'), mark: true });
      if (out.outcome === 'cancelled') {
        toast({ message: 'backup.export.cancelled' });
        return;
      }
      setResult({ name: out.suggestedName, bytes: out.bytes, encrypted: out.encrypted, blob: out.blob, first });
      playMoment(backupVerified({ verified: out.verified, first }));
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const canShare = result !== null && canShareFile(result.name, result.blob.type);
  const share = async () => {
    if (result === null) return;
    try {
      await shareFile(result.blob, result.name, t('backup.nav'));
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    }
  };

  return (
    <Card as="section" aria-labelledby={`${ids}-h`} className="bk-card">
      <h2 id={`${ids}-h`} className="visually-hidden">
        {t('backup.export.download')}
      </h2>
      <div className="bk-status">
        <p className="bk-status__label">{t('backup.last.label')}</p>
        <p className={showWarn ? 'bk-age bk-age--warn' : 'bk-age'} data-testid="backup-age">
          {/* Cada cuánto se pidió está justo debajo, en «Recordar cada» */}
          {showWarn ? <CircleAlert role="img" aria-label={t('backup.last.overdueLabel')} /> : null}
          <span>{loadingLast ? '—' : ageText(age.days)}</span>
        </p>
        {lastDate === null && !loadingLast ? null : <p className="bk-status__meta">{lastDate === null ? '' : t('backup.last.on', { date: formatDate(lastDate, getLocale()) })}</p>}
      </div>

      <form className="bk-form" onSubmit={(e) => void onSubmit(e)} noValidate>
        <FieldGroup>
          <Field label={t('backup.export.scope')}>
            <ButtonGroup
              fullWidth
              label={t('backup.export.scope')}
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: t('backup.export.all') },
                { value: 'workspace', label: t('backup.export.one') },
              ]}
            />
          </Field>
          {scope === 'workspace' && list.length > 0 ? (
            <Field label={t('backup.export.space')}>
              <Select options={list.map((w) => ({ value: w.id, label: w.name }))} value={wsId} onChange={setPicked} />
            </Field>
          ) : null}
          {canEncrypt ? (
            <Switch
              label={t('backup.export.encrypt')}
              description={cryptoOk ? t('backup.export.encryptDesc') : t('backup.export.noCrypto')}
              checked={withPassword}
              disabled={!cryptoOk}
              onChange={setEncrypt}
            />
          ) : null}
        </FieldGroup>
        {plainOnPurpose ? (
          <p className="bk-plainwarn" data-testid="backup-plain-warn">
            <CircleAlert aria-hidden="true" />
            <span>{t('backup.export.plainWarn')}</span>
          </p>
        ) : null}

        <div className="bk-actions">
          <Button type="submit" variant="filled" icon={Download} loading={busy} disabled={noSpaces} disabledReason={t('backup.export.noSpaces')}>
            {busy ? t('backup.export.preparing') : plainOnPurpose ? t('backup.export.downloadPlain') : t('backup.export.download')}
          </Button>
          {canEncrypt ? null : <InfoTip label={t('backup.export.encrypt')}>{t('backup.export.plainTip')}</InfoTip>}
          {result !== null && canShare ? (
            <Button variant="secondary" icon={Share2} onClick={() => void share()}>
              {t('backup.share')}
            </Button>
          ) : null}
        </div>
        {/* Se dice una vez y por el momento: aquí no hay otra región viva. */}
        {busy || result !== null ? (
          <div className="bk-proof">
            <StampSlot state={result === null ? 'working' : stamp} />
            {result === null ? null : (
              <div className="bk-proof__text">
                <p className="bk-proof__title">{t('moments.backup_verified')}</p>
                <p className="bk-result">
                  {t('backup.export.result', { name: result.name, size: formatBytes(result.bytes, getLocale()).replace(' ', '\u00a0') })}
                  {'\u00a0· '}
                  {result.encrypted ? t('backup.export.encryptedTag') : t('backup.export.plainTag')}
                </p>
                {result.first ? <p className="bk-result">{t('backup.export.takeOut')}</p> : null}
              </div>
            )}
          </div>
        ) : null}
      </form>
    </Card>
  );
}
