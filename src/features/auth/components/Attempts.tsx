// Contraseña, clave o PIN: todos gastan los mismos intentos y, si se acaban, esperan lo mismo.
import { useState } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAuth } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { attemptsLeft, classifyUnlockError, formatCountdown, laterRetryAt } from '../logic/lock';
import { useCountdown } from './useCountdown';

/** `wrongKey`: cómo se dice que no era. `handle` separa ese error, que va en el campo, de los demás. */
export function useAttempts(wrongKey: string) {
  const t = useT();
  const auth = useAuth();
  const [failureRetry, setFailureRetry] = useState<string | null>(null);
  const left = useCountdown(laterRetryAt(failureRetry, auth.status?.retryAt ?? null));
  const handle = (error: unknown): { current?: string; general?: string } => {
    const f = classifyUnlockError(error);
    if (f.kind === 'wrong') {
      setFailureRetry(f.retryAt);
      const more = attemptsLeft(f.failedAttempts);
      return { current: more > 0 && more <= 2 ? `${t(wrongKey)} ${t('auth.lock.attemptsLeft', { count: more })}` : t(wrongKey) };
    }
    if (f.kind === 'wait') {
      setFailureRetry(f.retryAt);
      return {};
    }
    return { general: errorMessage(error, t) };
  };
  return { waiting: left > 0, clock: formatCountdown(left), handle };
}

export function WaitLine({ clock }: { clock: string }) {
  const t = useT();
  return (
    <p className="auth-form__wait">
      <span role="status">{t('auth.lock.waitReason')}</span>{' '}
      <span role="timer" className="num">
        {t('auth.lock.waitShort', { time: clock })}
      </span>
    </p>
  );
}
