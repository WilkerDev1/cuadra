// Prestar el aparato: en qué espacio y con qué PIN. Al hacerlo, el marco cambia a `LentShell` y aquí ya no se vuelve.
import { useRef, useState, type FormEvent } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { AUTH_PIN_PATTERN, type WorkspaceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, FieldGroup, Select } from '../../../ui';
import { PinField } from './PinField';

export function LendForm({ spaces, current }: { spaces: readonly WorkspaceSummary[]; current: string }) {
  const t = useT();
  const cuadra = useCuadra();
  const input = useRef<HTMLInputElement>(null);
  const [workspaceId, setWorkspaceId] = useState(current);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!AUTH_PIN_PATTERN.test(pin)) {
      setError(t('errors.invalid_pin'));
      input.current?.focus();
      return;
    }
    setPending(true);
    try {
      await cuadra.auth.lend({ workspaceId, pin });
    } catch (err) {
      setError(errorMessage(err, t));
      setPending(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
      <FieldGroup>
        {spaces.length < 2 ? null : (
          <Field label={t('auth.lend.space')}>
            <Select value={workspaceId} onChange={setWorkspaceId} options={spaces.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
        )}
        <PinField
          ref={input}
          visible
          label={t('auth.lend.pin')}
          help={error === null ? t('auth.lend.pinHelp') : undefined}
          value={pin}
          onChange={(v) => {
            setPin(v);
            setError(null);
          }}
          error={error ?? undefined}
        />
      </FieldGroup>
      <div className="auth-form__actions">
        <Button type="submit" variant="filled" loading={pending}>
          {t('auth.lend.submit')}
        </Button>
      </div>
    </form>
  );
}
