// /seguridad: esconder montos, prestar el aparato y la contraseña con lo suyo. Cada cosa se abre en su fila.
import { KeyRound, LifeBuoy, Lock, LockOpen, ShieldCheck, Smartphone } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useAuth, usePushToast, useWorkspaces } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { ControlRow, FoldRow, SettingGroup, SettingRow, SettingsPage, useSettingsSpace } from '../../../app/settings';
import { isCryptoAvailable, type AuthStatus } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, ListItem, Select, Skeleton } from '../../../ui';
import { LendForm } from '../components/LendForm';
import { RecoveryKeyReveal } from '../components/RecoveryKeyReveal';
import { ChangePasswordForm, DisableForm, RegenerateForm, SetupForm, type Reveal } from '../components/SecurityForms';
import { autoLockOptions } from '../logic/lock';
import { localIsoDate } from '../logic/recoveryFile';
import '../auth.css';

type Fold = 'lend' | 'setup' | 'change' | 'recovery' | 'disable';

export function Component() {
  const t = useT();
  const auth = useAuth();
  const pushToast = usePushToast();
  const asked = (useLocation().state as { setting?: string } | null)?.setting;
  const [loadError, setLoadError] = useState(false);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [open, setOpen] = useState<Fold | null>(asked === 'security.lend' ? 'lend' : asked === 'security.password' ? (auth.enabled ? 'change' : 'setup') : null);
  const spaces = useWorkspaces().data;
  const current = useSettingsSpace();
  const { status } = auth;

  const load = () => {
    setLoadError(false);
    auth.refresh().catch(() => setLoadError(true));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Si se bloquea con la clave a la vista, se olvida: tras desbloquear no vuelve a aparecer.
  useEffect(() => {
    if (auth.locked) setReveal(null);
  }, [auth.locked]);

  const fold = (id: Fold, icon: ReactNode, title: string, hint: string | undefined, body: ReactNode) => (
    <FoldRow lead={icon} title={title} {...(hint === undefined ? {} : { hint })} open={open === id} onOpen={(on) => setOpen(on ? id : null)}>
      {body}
    </FoldRow>
  );

  if (reveal !== null) {
    return (
      <SettingsPage section="security">
        <RecoveryKeyReveal
          recoveryKey={reveal.recoveryKey}
          profileName={reveal.profileName}
          onDone={() => {
            pushToast({ message: reveal.doneToast });
            setReveal(null);
            setOpen(null);
          }}
        />
      </SettingsPage>
    );
  }
  return (
    <SettingsPage section="security">
      <SettingGroup title={t('auth.sec.others')}>
        <SettingRow id="security.hideAmounts" />
        <Lend fold={(body) => fold('lend', <Smartphone aria-hidden="true" className="ajfold__icon" />, t('auth.lend.title'), t('auth.lend.hint'), body)} />
      </SettingGroup>
      {loadError && status === null ? (
        <Banner tone="warn" action={<Button onClick={load}>{t('auth.settings.retry')}</Button>}>
          {t('auth.settings.error')}
        </Banner>
      ) : status === null ? (
        <Skeleton label={t('auth.settings.loading')} rows={4} />
      ) : (
        <SettingGroup title={t('auth.password')} note={t('auth.notice.scope')}>
          {!status.enabled && !isCryptoAvailable() ? (
            <ListItem icon={ShieldCheck} title={t('auth.setup.title')} meta={t('auth.notice.cryptoUnavailable')} muted />
          ) : !status.enabled ? (
            fold('setup', <ShieldCheck aria-hidden="true" className="ajfold__icon" />, t('auth.setup.title'), undefined, <SetupForm space={current ?? spaces?.[0]} onReveal={setReveal} />)
          ) : (
            <>
              <ListItem icon={Lock} title={t('auth.lock.lockNow')} onOpen={auth.lock} />
              <AutoLock current={status.autoLockMinutes} />
              {fold('change', <KeyRound aria-hidden="true" className="ajfold__icon" />, t('auth.settings.change'), changedAt(t, status), <ChangePasswordForm status={status} onDone={() => setOpen(null)} />)}
              {fold(
                'recovery',
                <LifeBuoy aria-hidden="true" className="ajfold__icon" />,
                t('auth.recovery.regenerate'),
                t(status.hasRecoveryKey ? 'auth.settings.recoveryOk' : 'auth.settings.recoveryMissing'),
                <RegenerateForm status={status} onReveal={setReveal} />,
              )}
              {fold('disable', <LockOpen aria-hidden="true" className="ajfold__icon" />, t('auth.settings.disable'), undefined, <DisableForm status={status} onDone={() => setOpen(null)} />)}
            </>
          )}
        </SettingGroup>
      )}
    </SettingsPage>
  );
}

const changedAt = (t: ReturnType<typeof useT>, { passwordChangedAt }: AuthStatus) =>
  passwordChangedAt === null ? undefined : t('auth.settings.passwordChangedAt', { date: formatDate(localIsoDate(new Date(passwordChangedAt))) });

/** Sin ningún espacio no hay nada que prestar. */
function Lend({ fold }: { fold: (body: ReactNode) => ReactNode }) {
  const spaces = useWorkspaces().data;
  const current = useSettingsSpace();
  const first = spaces?.find((w) => w.id === current?.id) ?? spaces?.[0];
  return spaces === undefined || first === undefined ? null : fold(<LendForm spaces={spaces} current={first.id} />);
}

function AutoLock({ current }: { current: number }) {
  const t = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const name = (m: number) => (m === 0 ? t('auth.settings.autoLockNever') : m >= 60 && m % 60 === 0 ? t('auth.settings.autoLockHours', { count: m / 60 }) : t('auth.settings.autoLockMinutes', { count: m }));
  return (
    <ControlRow title={t('auth.settings.autoLockLabel')} anchor="security.lock">
      <Select
        aria-label={t('auth.settings.autoLockLabel')}
        value={String(current)}
        options={autoLockOptions(current).map((m) => ({ value: String(m), label: name(m) }))}
        onChange={(m) =>
          void reversible(async () => {
            await cuadra.auth.setAutoLock(Number(m));
            return () => cuadra.auth.setAutoLock(current);
          })
        }
      />
    </ControlRow>
  );
}
