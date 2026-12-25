// Devolver el aparato: con el PIN, con la contraseña si la hay o, si se olvidó, un día después de decirlo.
import { useRef, useState, type FormEvent } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useAuth, usePushToast } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { Button, Dialog, FieldGroup } from '../../../ui';
import { notedSince } from '../logic/loan';
import { useAttempts, WaitLine } from './Attempts';
import { PasswordField } from './PasswordField';
import { PinField } from './PinField';

export function ReturnDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  const { lent, enabled } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [by, setBy] = useState<'pin' | 'password'>('pin');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<{ current?: string; general?: string }>({});
  const [pending, setPending] = useState(false);
  const { waiting, clock, handle } = useAttempts(by === 'pin' ? 'errors.wrong_pin' : 'auth.lock.wrong');
  if (lent === null) return null;
  const { workspaceId, since, releaseAt } = lent;
  const released = releaseAt !== null && Date.parse(releaseAt) <= Date.now();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (pending || (waiting && !released)) return;
    if (!released && secret === '') {
      setErrors({ current: t(by === 'pin' ? 'auth.lent.pinRequired' : 'auth.lock.passwordRequired') });
      input.current?.focus();
      return;
    }
    setPending(true);
    try {
      await cuadra.auth.takeBack(released ? null : by === 'pin' ? { pin: secret } : { password: secret });
      const { count } = await notedSince(cuadra, workspaceId, since);
      pushToast({
        message: 'auth.lent.returned',
        params: { n: count },
        ...(count === 0 ? {} : { action: { label: 'auth.lent.see', run: () => (window.location.hash = `/e/${workspaceId}/historial`) } }),
      });
    } catch (error) {
      setErrors(handle(error));
      setSecret('');
      input.current?.focus();
      setPending(false);
    }
  };
  const swap = (next: typeof by) => {
    setBy(next);
    setSecret('');
    setErrors({});
  };
  const field = { ref: input, value: secret, error: errors.current, autoFocus: true, onChange: (v: string) => {
    setSecret(v);
    setErrors({});
  } };

  return (
    <Dialog open onClose={onClose} title={t('auth.lent.return')} confirmLabel={t('auth.lent.return')} onConfirm={() => void submit()} confirmLoading={pending}>
      {released ? null : (
        <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
          <FieldGroup>
            {by === 'pin' ? <PinField key="pin" label={t('auth.lend.pin')} {...field} /> : <PasswordField key="password" id="current-password" label={t('auth.lock.passwordLabel')} autoComplete="current-password" enterKeyHint="go" {...field} />}
          </FieldGroup>
          {errors.general === undefined ? null : (
            <p className="auth-form__error" role="alert">
              {errors.general}
            </p>
          )}
          {waiting ? <WaitLine clock={clock} /> : null}
          {enabled ? (
            <Button variant="ghost" size="sm" className="auth-lent__other" onClick={() => swap(by === 'pin' ? 'password' : 'pin')}>
              {t(by === 'pin' ? 'auth.lent.usePassword' : 'auth.lent.usePin')}
            </Button>
          ) : releaseAt === null ? (
            <Button variant="ghost" size="sm" className="auth-lent__other" onClick={() => void cuadra.auth.forgotPin()}>
              {t('auth.lent.forgot')}
            </Button>
          ) : (
            <p className="auth-form__note" role="status">
              {t('auth.lent.releaseAt', { when: new Intl.DateTimeFormat(getLocale(), { weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(releaseAt)) })}
            </p>
          )}
        </form>
      )}
    </Dialog>
  );
}
