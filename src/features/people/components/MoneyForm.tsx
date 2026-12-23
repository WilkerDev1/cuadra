// Fiar, cobrar y pagar son el mismo gesto: el monto y listo. En el teléfono, con el teclado de montos; en ancho, un campo.
// Lo demás (fecha, nota, cuenta) está a un toque y ya trae puesto lo de siempre.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useCurrency } from '../../../app/data/hooks';
import { MoneyInput, moneyText } from '../../../app/data/MoneyInput';
import { useKeypadMode } from '../../../app/state/keypadMode';
import type { Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountKeypad, Button, Chip, Field, FieldGroup, SheetSave, type AmountKeypadHandle } from '../../../ui';

export interface Extra {
  id: string;
  /** Qué es: «Fecha». Rótulo del campo. */
  label: string;
  /** Lo puesto, para la ficha del teclado: «Hoy», «Caja». */
  value: string;
  icon: LucideIcon;
  /** El control, sin rótulo. */
  field: ReactNode;
  /** Media fila en ancho. De dos en dos. */
  half?: boolean;
}

export interface MoneyFormProps {
  /** Lo que se propone. Al teclear la primera cifra se empieza de cero. */
  propose?: Minor | null;
  submitLabel: string;
  busy: boolean;
  extras: readonly Extra[];
  /** Con quién y cuánto falta, sabiendo lo tecleado: `PersonLine`. */
  children: (minor: Minor | null) => ReactNode;
  /** Algo que decir junto al monto: el fallo al guardar. */
  error?: string | null;
  /** Lo que conviene saber de la cifra puesta, antes de guardarla. */
  hint?: (minor: Minor | null) => string | null;
  onDirty: () => void;
  onSubmit: (minor: Minor) => void;
}

export function MoneyForm({ propose = null, submitLabel, busy, extras, children, error = null, hint, onDirty, onSubmit }: MoneyFormProps) {
  const t = useT();
  const keypad = useKeypadMode();
  const { minorDigits } = useCurrency();
  const currency = useCurrency();
  const start = moneyText(propose, minorDigits);
  const [expr, setExpr] = useState(start);
  const [minor, setMinor] = useState<Minor | null>(propose);
  const [bad, setBad] = useState(false);
  const [panel, setPanel] = useState<string | null>(null);
  const [fresh, setFresh] = useState(start !== '');
  const pad = useRef<AmountKeypadHandle>(null);
  const field = useRef<HTMLInputElement>(null);

  // Cambió lo que falta (otra deuda, otra persona) y aún no se ha tocado: se propone lo nuevo.
  const proposed = useRef(propose);
  useEffect(() => {
    if (proposed.current === propose) return;
    proposed.current = propose;
    if (expr !== '' && !fresh) return;
    setFresh(start !== '');
    setExpr(start);
    setMinor(propose);
  }, [propose, start, expr, fresh]);
  useEffect(() => {
    if (keypad) return;
    field.current?.focus();
    field.current?.select();
  }, [keypad]);

  const said = hint?.(minor) ?? null;
  const submit = (value: Minor | null) => {
    if (value === null || value <= 0) {
      setBad(true);
      if (keypad) pad.current?.focus();
      else field.current?.focus();
      return;
    }
    onSubmit(value);
  };

  if (keypad) {
    const open = extras.find((x) => x.id === panel);
    return (
      <div className="ppl-money ppl-money--keypad">
        <FieldGroup>{children(minor)}</FieldGroup>
        <AmountKeypad
          ref={pad}
          currency={currency}
          expression={expr}
          showKindWord={false}
          submitLabel={submitLabel}
          busy={busy}
          {...(open === undefined ? {} : { hideKeys: 'collapse' as const })}
          proposed={fresh}
          onExpressionChange={(next, result) => {
            setFresh(false);
            setExpr(next);
            setMinor(result);
            setBad(false);
            onDirty();
          }}
          onSubmit={submit}
        >
          {bad || error !== null ? <p className="ppl-error" role="alert">{error ?? t('contacts.amount.missing')}</p> : null}
          {said === null ? null : <p className="ppl-hint" role="status">{said}</p>}
          <div className="ppl-chips" role="group" aria-label={t('contacts.more')}>
            {extras.map((x) => (
              <Chip key={x.id} icon={x.icon} aria-expanded={panel === x.id} aria-label={`${x.label}: ${x.value}`} onClick={() => setPanel(panel === x.id ? null : x.id)}>
                <span className="ppl-chip">
                  <span className="truncate">{x.value}</span>
                  <ChevronDown aria-hidden="true" />
                </span>
              </Chip>
            ))}
          </div>
          {open === undefined ? null : (
            <div className="ppl-panel">
              <Field label={open.label}>{open.field}</Field>
              <Button onClick={() => setPanel(null)}>{t('contacts.done')}</Button>
            </div>
          )}
        </AmountKeypad>
      </div>
    );
  }

  return (
    <form
      className="ppl-money"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit(minor);
      }}
    >
      <FieldGroup>
        {children(minor)}
        <Field lead label={t('contacts.amount')} {...(said === null ? {} : { help: said })} {...(bad || error !== null ? { error: error ?? t('contacts.amount.missing') } : {})}>
          <MoneyInput
            ref={field}
            value={minor}
            onChange={(next) => {
              setFresh(false);
              setExpr(next === null ? '' : moneyText(next, minorDigits));
              setMinor(next);
              setBad(false);
              onDirty();
            }}
          />
        </Field>
        {extras.map((x) => (
          <Field key={x.id} label={x.label} half={x.half === true}>
            {x.field}
          </Field>
        ))}
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
          {submitLabel}
        </Button>
      </SheetSave>
    </form>
  );
}
