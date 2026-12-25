import { forwardRef, type ReactNode } from 'react';
import { Field, Input } from '../../../ui';

export interface PinFieldProps {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  /** Al elegirlo se ve; al escribirlo delante de otro, no. */
  visible?: boolean;
  help?: ReactNode;
  error?: string | undefined;
  autoFocus?: boolean;
}

const MAX = 8;

/** Solo cifras, con el teclado de números. */
export const PinField = forwardRef<HTMLInputElement, PinFieldProps>(function PinField({ label, value, onChange, visible = false, help, error, autoFocus }, ref) {
  return (
    <Field label={label} help={help} error={error}>
      <Input
        ref={ref}
        className="auth-pin"
        type={visible ? 'text' : 'password'}
        reveal={false}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        maxLength={MAX}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.currentTarget.value.replace(/\D/g, '').slice(0, MAX))}
      />
    </Field>
  );
});
