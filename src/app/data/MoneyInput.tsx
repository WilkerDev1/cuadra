import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react';
import type { Minor } from '../../core';
import { getLocale, minorToDecimalString } from '../../i18n/format';
import { Input } from '../../ui';
import { parseAmountText } from '../../ui/domain/amountText';
import { useCurrency } from './hooks';

/** El monto como se escribe en un campo: sin símbolo ni miles, y sin los céntimos si son cero. */
export function moneyText(minor: Minor | null, minorDigits: number): string {
  if (minor === null) return '';
  return minorToDecimalString(minor, minorDigits).replace(/\.0+$/, '');
}

export interface MoneyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'prefix' | 'type'> {
  /** null: vacío. */
  value: Minor | null;
  /** `ok: false`: lo escrito no es un monto. */
  onChange: (minor: Minor | null, ok: boolean) => void;
  ref?: Ref<HTMLInputElement>;
}

/** Campo de dinero con la moneda del espacio. Entiende cuentas («1500+250») y lo que se pega de una hoja de cálculo. */
export function MoneyInput({ value, onChange, ref, ...rest }: MoneyInputProps) {
  const currency = useCurrency();
  const [text, setText] = useState(() => moneyText(value, currency.minorDigits));
  const sent = useRef(value);
  // Si el valor cambia desde fuera (se eligió una sugerencia, «Todo»), el campo lo enseña.
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(moneyText(value, currency.minorDigits));
  }, [value, currency.minorDigits]);
  return (
    <Input
      {...rest}
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      prefix={currency.symbol ?? currency.code}
      value={text}
      onChange={(e) => {
        const next = e.currentTarget.value;
        setText(next);
        const r = parseAmountText(next, getLocale(), currency.minorDigits);
        const minor = r.status === 'ok' ? r.minor : null;
        sent.current = minor;
        onChange(minor, r.status !== 'invalid');
      }}
    />
  );
}
