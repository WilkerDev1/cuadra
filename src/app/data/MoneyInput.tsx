import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from 'react';
import { Money, type Currency, type Minor } from '../../core';
import { getLocale, minorToDecimalString } from '../../i18n/format';
import { Input } from '../../ui';
import { parseAmountText } from '../../ui/domain/typedAmount';
import { useCurrency } from './hooks';

/** El monto como se escribe en un campo: sin símbolo ni miles, y sin los céntimos si son cero. */
export function moneyText(minor: Minor | null, minorDigits: number): string {
  if (minor === null) return '';
  return minorToDecimalString(minor, minorDigits).replace(/\.0+$/, '');
}

/** El mismo, para leerlo mientras no se está escribiendo: con sus miles. Lo vuelve a leer el mismo campo. */
export function groupedText(minor: Minor | null, currency: Currency): string {
  if (minor === null) return '';
  const text = Money.format(minor, { locale: getLocale(), currency, display: 'none' });
  return currency.minorDigits === 0 ? text : text.replace(new RegExp(`\\D0{${currency.minorDigits}}$`), '');
}

export interface MoneyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'prefix' | 'type'> {
  /** null: vacío. */
  value: Minor | null;
  /** `ok: false`: lo escrito no es un monto. `minus`: venía con un menos o entre paréntesis (solo con `signed`). */
  onChange: (minor: Minor | null, ok: boolean, minus: boolean) => void;
  /** El sentido se elige aparte: el menos que se teclee o se pegue se quita del campo y se avisa con `minus`. */
  signed?: boolean;
  ref?: Ref<HTMLInputElement>;
}

const MINUS = /^\s*(?:[-−–]\s*|\((.*)\)\s*$)/;

/** Campo de dinero con la moneda del espacio. Entiende cuentas («1500+250») y lo que se pega de una hoja de cálculo. */
export function MoneyInput({ value, onChange, signed = false, ref, onBlur, ...rest }: MoneyInputProps) {
  const currency = useCurrency();
  const [text, setText] = useState(() => groupedText(value, currency));
  const sent = useRef(value);
  // Si el valor cambia desde fuera (se eligió una sugerencia, «Todo»), el campo lo enseña.
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(groupedText(value, currency));
  }, [value, currency]);
  return (
    <Input
      {...rest}
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      prefix={currency.symbol ?? currency.code}
      value={text}
      onBlur={(e) => {
        // Lo tecleado de corrido se lee con sus miles al salir; una cuenta («1500+250») se queda como está.
        if (/^[\d.,\s]+$/.test(text) && sent.current !== null) setText(groupedText(sent.current, currency));
        onBlur?.(e);
      }}
      onChange={(e) => {
        const typed = e.currentTarget.value;
        const minus = signed && MINUS.test(typed);
        const next = minus ? typed.replace(MINUS, '$1') : typed;
        setText(next);
        const r = parseAmountText(next, getLocale(), currency.minorDigits);
        const minor = r.status === 'ok' ? r.minor : null;
        sent.current = minor;
        onChange(minor, r.status !== 'invalid', minus);
      }}
    />
  );
}
