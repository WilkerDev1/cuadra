import { forwardRef, type ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Field, Input } from '../../../ui';
import { measurePassword } from '../logic/password';

export interface PasswordFieldProps {
  /** Estable entre cargas: los gestores de contraseñas lo usan para recordar el campo. */
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  error?: string | undefined;
  help?: ReactNode;
  /** Medidor honesto de longitud bajo el campo (solo contraseñas nuevas). */
  meter?: boolean;
  autoFocus?: boolean;
  enterKeyHint?: 'next' | 'done' | 'go';
  disabled?: boolean;
}

/** Campo de contraseña para un gestor de contraseñas y, si se pide, el medidor de longitud. El ojo lo trae `Input`. */
export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(function PasswordField(
  { id, label, value, onChange, autoComplete, error, help, meter = false, autoFocus, enterKeyHint, disabled },
  ref,
) {
  return (
    <Field
      id={id}
      label={label}
      error={error}
      // Con un error, el medidor diría lo mismo dos veces; vuelve en cuanto se escribe.
      help={meter ? (error === undefined ? <PasswordMeter password={value} /> : undefined) : help}
    >
      <Input
        ref={ref}
        name={id}
        type="password"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        autoComplete={autoComplete}
        required
        autoFocus={autoFocus}
        enterKeyHint={enterKeyHint}
        disabled={disabled}
      />
    </Field>
  );
});

/** Cuatro tramos por longitud y una frase. No promete «fuerza»: solo cuenta caracteres. */
export function PasswordMeter({ password }: { password: string }) {
  const t = useT();
  const m = measurePassword(password);
  const text =
    m.level === 'empty'
      ? t('auth.meter.empty')
      : m.level === 'short'
        ? t('auth.meter.short', { count: m.missing })
        : t(`auth.meter.${m.level}`, { count: m.length });
  return (
    <span className="auth-meter" data-level={m.level}>
      <span className="auth-meter__bar" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className="auth-meter__seg" data-on={i <= m.filled || undefined} />
        ))}
      </span>
      <span className="auth-meter__text">{text}</span>
      {/* Solo cambia 4 veces (por tramo): anunciar cada tecla sería ruido. */}
      <span className="visually-hidden" aria-live="polite">
        {m.level === 'empty' ? '' : t(`auth.meter.level.${m.level}`)}
      </span>
    </span>
  );
}
