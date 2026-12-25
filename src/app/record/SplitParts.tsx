// Las líneas de un reparto: categoría y monto. Las usan «Dividir», desde la ficha, y Nuevo, al anotar.
import { useEffect, useRef, useState } from 'react';
import type { Field as FieldDef, FieldOption, Minor } from '../../core';
import { useT } from '../../i18n';
import { AmountText, EditableRows, Field, Input } from '../../ui';
import { useCurrency, useMoneyFormat, useMoneyParse } from '../data/hooks';
import { OptionPicker } from '../data/pickers';
import { restOf, type PartLine } from './split';
import './record.css';

export interface SplitPartsProps {
  totalMinor: Minor;
  lines: readonly PartLine[];
  onChange: (lines: PartLine[]) => void;
  /** El campo de la categoría. Sin él se reparte solo el monto. */
  category: (FieldDef & { options: readonly FieldOption[] }) | undefined;
  kind: 'income' | 'expense';
  /** Ya se intentó guardar: las líneas sin monto se señalan. */
  tried?: boolean;
  /** El total se está escribiendo ahora: «Esconder montos» no lo tapa. */
  reveal?: boolean;
}

export function SplitParts({ totalMinor, lines, onChange, category, kind, tried = false, reveal = false }: SplitPartsProps) {
  const t = useT('common');
  const money = useMoneyFormat({ reveal });
  const parse = useMoneyParse();
  const currency = useCurrency();
  /** Lo tecleado, mientras se teclea: «12.» no es todavía un monto. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const next = useRef(lines.length);
  const rest = restOf(totalMinor, lines);
  const nameOf = (l: PartLine, i: number) => category?.options.find((o) => o.id === l.optionId)?.label ?? t('split.part', { n: i + 1 });
  const write = (l: PartLine, text: string) => {
    setTyped({ ...typed, [l.key]: text });
    const amount = parse(text);
    put({ ...l, minor: amount.ok ? amount.value : null });
  };
  // Se dice al parar de escribir, no en cada tecla.
  const now = rest < 0 ? t('split.over', { amount: money(-rest) }) : t('split.restIn', { amount: money(rest), name: nameOf(lines[0]!, 0) });
  const [spoken, setSpoken] = useState('');
  useEffect(() => {
    if (Object.keys(typed).length === 0) return undefined;
    const timer = setTimeout(() => setSpoken(now), 700);
    return () => clearTimeout(timer);
  }, [now, typed]);
  const plain = (minor: Minor | null) => (minor === null || minor === 0 ? '' : (minor / 10 ** currency.minorDigits).toFixed(minor % 10 ** currency.minorDigits === 0 ? 0 : currency.minorDigits));

  // El renglón en blanco sale cuando el último ya tiene monto: hasta entonces, ese es el que está por llenar.
  const filled = lines.length < 2 || (lines.at(-1)!.minor ?? 0) > 0;
  const rowOf = (l: PartLine, i: number) => ({ id: l.key, name: nameOf(l, i), line: l });
  const rows = lines.map(rowOf);
  const blank = filled ? rowOf({ key: `new-${next.current + 1}`, optionId: null, minor: null }, lines.length) : undefined;
  /** Cambia una línea; si era la del blanco, pasa a ser una más. */
  const put = (line: PartLine) => {
    if (lines.some((x) => x.key === line.key)) return onChange(lines.map((x) => (x.key === line.key ? line : x)));
    next.current += 1;
    onChange([...lines, line]);
  };

  return (
    <div className="rec-split">
      <EditableRows
        label={t('split.parts')}
        rows={rows}
        {...(blank === undefined ? {} : { blank })}
        sortable={false}
        keep={(row) => row.id === lines[0]!.key}
        onChange={(now) => onChange(now.map((r) => r.line))}
      >
        {({ line: l, name }, i) => (
          <div className="rec-split__line" role="group" aria-label={name}>
            {category === undefined ? (
              <span className="rec-split__name">{t('split.part', { n: i + 1 })}</span>
            ) : (
              <Field label={category.label}>
                <OptionPicker field={category} kinds={[kind]} label={t('split.categoryOf', { n: i + 1 })} value={l.optionId} onChange={(optionId) => put({ ...l, optionId })} />
              </Field>
            )}
            {i === 0 ? (
              <p className="rec-split__rest" data-over={rest < 0 || undefined}>
                <span>{t(rest < 0 ? 'split.overShort' : 'split.rest')}</span>
                <AmountText minor={Math.abs(rest)} currency={currency} size="row" neutral animate reveal={reveal} />
              </p>
            ) : (
              <Field label={t('split.amount')}>
                <Input
                  aria-label={t('split.amountOf', { name })}
                  aria-invalid={(tried && lines.includes(l) && (l.minor === null || l.minor <= 0)) || undefined}
                  inputMode="decimal"
                  autoComplete="off"
                  prefix={currency.symbol ?? currency.code}
                  value={typed[l.key] ?? plain(l.minor)}
                  onChange={(e) => write(l, e.target.value)}
                />
              </Field>
            )}
          </div>
        )}
      </EditableRows>
      <p role="status" className="visually-hidden">
        {spoken}
      </p>
    </div>
  );
}
