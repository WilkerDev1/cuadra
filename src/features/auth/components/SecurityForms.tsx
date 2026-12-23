// Los formularios de Seguridad. Cada uno se abre en su fila; el título lo pone la fila.
import { useRef, useState, type FormEvent } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast } from '../../../app/data/hooks';
import type { AuthStatus } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, FieldGroup, Input } from '../../../ui';
import { firstErrorField, MAX_PROFILE_NAME_LENGTH, validateNewPassword, validateSetup, type SetupErrors } from '../logic/password';
import { PasswordField } from './PasswordField';
import { useAttempts, WaitLine } from './Attempts';

export type Reveal = { recoveryKey: string; profileName: string | null; doneToast: string };

type SetupField = 'profileName' | 'password' | 'confirm';

export function SetupForm({ onReveal }: { onReveal: (r: Reveal) => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const refs = {
    profileName: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };
  const [profileName, setProfileName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<SetupErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const next = validateSetup({ profileName, password, confirm });
    setErrors(next);
    setServerError(null);
    const first = firstErrorField<SetupField>(next, ['profileName', 'password', 'confirm']);
    if (first !== null) {
      refs[first].current?.focus();
      return;
    }
    setPending(true);
    try {
      const { recoveryKey } = await cuadra.auth.setup({ profileName, password });
      onReveal({ recoveryKey, profileName: profileName.trim(), doneToast: 'auth.setup.done' });
    } catch (error) {
      setServerError(errorMessage(error, t));
    } finally {
      setPending(false);
    }
  };

  const err = (k: keyof SetupErrors) => (errors[k] === undefined ? undefined : t(errors[k]));

  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
      <FieldGroup>
        <Field id="profile-name" label={t('auth.setup.profileNameLabel')} help={t('auth.setup.profileNameHint')} error={err('profileName')}>
          <Input
            ref={refs.profileName}
            name="username"
            value={profileName}
            onChange={(e) => setProfileName(e.currentTarget.value)}
            autoComplete="username"
            spellCheck={false}
            autoCorrect="off"
            enterKeyHint="next"
            maxLength={MAX_PROFILE_NAME_LENGTH + 20}
            required
          />
        </Field>
        <PasswordField
          ref={refs.password}
          id="new-password"
          label={t('auth.setup.passwordLabel')}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          meter
          enterKeyHint="next"
          error={err('password')}
        />
        <PasswordField
          ref={refs.confirm}
          id="confirm-password"
          label={t('auth.setup.confirmLabel')}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          enterKeyHint="done"
          error={err('confirm')}
        />
      </FieldGroup>
      {serverError === null ? null : (
        <p className="auth-form__error" role="alert">
          {serverError}
        </p>
      )}
      <p className="auth-form__note">{t('auth.notice.noRecovery')}</p>
      <div className="auth-form__actions">
        <Button type="submit" variant="filled" loading={pending}>
          {t('auth.setup.submit')}
        </Button>
      </div>
    </form>
  );
}

export function ChangePasswordForm({ status, onDone }: { status: AuthStatus; onDone: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  const refs = {
    current: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ current?: string; password?: string; confirm?: string; general?: string }>({});
  const [pending, setPending] = useState(false);
  const { waiting, clock, handle } = useAttempts('auth.form.wrongCurrent');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || waiting) return;
    const v = validateNewPassword({ password, confirm });
    const next = {
      ...(current.length === 0 ? { current: t('auth.settings.changePasswordFirst') } : {}),
      ...(v.password === undefined ? {} : { password: t(v.password) }),
      ...(v.confirm === undefined ? {} : { confirm: t(v.confirm) }),
    };
    setErrors(next);
    const first = firstErrorField<'current' | 'password' | 'confirm'>(next, ['current', 'password', 'confirm']);
    if (first !== null) {
      refs[first].current?.focus();
      return;
    }
    setPending(true);
    try {
      await cuadra.auth.changePassword(current, password);
      setCurrent('');
      setPassword('');
      setConfirm('');
      pushToast({ message: 'auth.settings.changeDone' });
      onDone();
    } catch (error) {
      const r = handle(error);
      setErrors(r);
      if (r.current !== undefined) {
        refs.current.current?.focus();
        refs.current.current?.select();
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
      <input type="text" name="username" autoComplete="username" value={status.profileName ?? ''} readOnly hidden />
      <FieldGroup>
        <PasswordField
          ref={refs.current}
          id="change-current-password"
          label={t('auth.settings.currentPasswordLabel')}
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          enterKeyHint="next"
          error={errors.current}
        />
        <PasswordField
          ref={refs.password}
          id="change-new-password"
          label={t('auth.settings.newPasswordLabel')}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          meter
          enterKeyHint="next"
          error={errors.password}
        />
        <PasswordField
          ref={refs.confirm}
          id="change-confirm-password"
          label={t('auth.setup.confirmLabel')}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          enterKeyHint="done"
          error={errors.confirm}
        />
      </FieldGroup>
      {errors.general === undefined ? null : (
        <p className="auth-form__error" role="alert">
          {errors.general}
        </p>
      )}
      <p className="auth-form__note">{t('auth.notice.oldBackups')}</p>
      {waiting ? <WaitLine clock={clock} /> : null}
      <div className="auth-form__actions">
        <Button type="submit" loading={pending} disabled={waiting} disabledReason={t('auth.lock.waitReason')}>
          {t('auth.settings.changeSubmit')}
        </Button>
      </div>
    </form>
  );
}

function SinglePasswordForm({
  status,
  id,
  note,
  submitLabel,
  danger,
  onSubmit,
}: {
  status: AuthStatus;
  id: string;
  note: string;
  submitLabel: string;
  danger?: boolean;
  onSubmit: (password: string) => Promise<void>;
}) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ current?: string; general?: string }>({});
  const [pending, setPending] = useState(false);
  const { waiting, clock, handle } = useAttempts('auth.form.wrongCurrent');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || waiting) return;
    if (password.length === 0) {
      setErrors({ current: t('auth.settings.changePasswordFirst') });
      ref.current?.focus();
      return;
    }
    setPending(true);
    try {
      await onSubmit(password);
    } catch (error) {
      const r = handle(error);
      setErrors(r);
      ref.current?.focus();
      ref.current?.select();
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
      <p className="auth-form__note">{note}</p>
      <input type="text" name="username" autoComplete="username" value={status.profileName ?? ''} readOnly hidden />
      <FieldGroup>
        <PasswordField
          ref={ref}
          id={id}
          label={t('auth.settings.currentPasswordLabel')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          enterKeyHint="done"
          error={errors.current}
        />
      </FieldGroup>
      {errors.general === undefined ? null : (
        <p className="auth-form__error" role="alert">
          {errors.general}
        </p>
      )}
      {waiting ? <WaitLine clock={clock} /> : null}
      <div className="auth-form__actions">
        <Button type="submit" variant={danger === true ? 'danger' : 'secondary'} loading={pending} disabled={waiting} disabledReason={t('auth.lock.waitReason')}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function RegenerateForm({ status, onReveal }: { status: AuthStatus; onReveal: (r: Reveal) => void }) {
  const t = useT();
  const cuadra = useCuadra();
  return (
    <SinglePasswordForm
      status={status}
      id="regen-current-password"
      note={t('auth.recovery.regenerateBody')}
      submitLabel={t('auth.settings.regenerateSubmit')}
      onSubmit={async (password) => {
        const { recoveryKey } = await cuadra.auth.regenerateRecoveryKey(password);
        onReveal({ recoveryKey, profileName: status.profileName, doneToast: 'auth.recovery.created' });
      }}
    />
  );
}

export function DisableForm({ status, onDone }: { status: AuthStatus; onDone: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  return (
    <SinglePasswordForm
      status={status}
      id="disable-current-password"
      note={t('auth.settings.disableBody')}
      submitLabel={t('auth.settings.disableSubmit')}
      danger
      onSubmit={async (password) => {
        await cuadra.auth.disable(password);
        pushToast({ message: 'auth.settings.disableDone' });
        onDone();
      }}
    />
  );
}
