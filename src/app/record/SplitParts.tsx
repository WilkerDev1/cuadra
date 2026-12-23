// Las líneas de un reparto: categoría y monto. Las usan «Dividir», desde la ficha, y Nuevo, al anotar.
import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Field as FieldDef, FieldOption, Minor } from '../../core';
import { useT } from '../../i18n';
import { AmountText, Button, IconButton, Input } from '../../ui';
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
  const list = useRef<HTMLOListElement>(null);
  const rest = restOf(totalMinor, lines);
  const nameOf = (l: PartLine, i: number) => category?.options.find((o) => o.id === l.optionId)?.label ?? t('split.part', { n: i + 1 });
  const write = (i: number, text: string) => {
    const l = lines[i]!;
    setTyped({ ...typed, [l.key]: text });
    const amount = parse(text);
    onChange(lines.map((x, j) => (j === i ? { ...x, minor: amount.ok ? amount.value : null } : x)));
  };
  // Se dice al parar de escribir, no en cada tecla.
  const now = rest < 0 ? t('split.over', { amount: money(-rest) }) : t('split.restIn', { amount: money(rest), name: nameOf(lines[0]!, 0) });
  const [spoken, setSpoken] = useState('');
  useEffect(() => {
    if (Object.keys(typed).length === 0) return undefined;
    const timer = setTimeout(() => setSpoken(now), 700);
    return () => clearTimeout(timer);
  }, [now, typed]);
  const add = () => {
    next.current += 1;
    onChange([...lines, { key: `new-${next.current}`, optionId: null, minor: null }]);
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>('li:last-child input')?.focus());
  };
  const plain = (minor: Minor | null) => (minor === null || minor === 0 ? '' : (minor / 10 ** currency.minorDigits).toFixed(minor % 10 ** currency.minorDigits === 0 ? 0 : currency.minorDigits));

  return (
    <div className="rec-split">
      <ol ref={list} tabIndex={-1} className="rec-split__list" aria-label={t('split.parts')}>
        {lines.map((l, i) => (
          <li key={l.key} className="rec-split__line" data-over={(i === 0 && rest < 0) || undefined}>
            {category === undefined ? (
              <span className="rec-split__name">{t('split.part', { n: i + 1 })}</span>
            ) : (
              <OptionPicker
                field={category}
                kinds={[kind]}
                label={t('split.categoryOf', { n: i + 1 })}
                placeholder={category.label}
                value={l.optionId}
                onChange={(optionId) => onChange(lines.map((x) => (x.key === l.key ? { ...x, optionId } : x)))}
                onClear={() => onChange(lines.map((x) => (x.key === l.key ? { ...x, optionId: null } : x)))}
              />
            )}
            {i === 0 ? (
              <p className="rec-split__rest">
                <span>{t(rest < 0 ? 'split.overShort' : 'split.rest')}</span>
                <AmountText minor={Math.abs(rest)} currency={currency} size="row" neutral animate reveal={reveal} />
              </p>
            ) : (
              <>
                <Input
                  aria-label={t('split.amountOf', { name: nameOf(l, i) })}
                  aria-invalid={(tried && (l.minor === null || l.minor <= 0)) || undefined}
                  inputMode="decimal"
                  autoComplete="off"
                  prefix={currency.symbol ?? currency.code}
                  value={typed[l.key] ?? plain(l.minor)}
                  onChange={(e) => write(i, e.target.value)}
                />
                <IconButton
                  icon={X}
                  label={t('split.remove', { name: nameOf(l, i) })}
                  onClick={() => {
                    onChange(lines.filter((x) => x.key !== l.key));
                    list.current?.focus();
                  }}
                />
              </>
            )}
          </li>
        ))}
      </ol>
      <p role="status" className="visually-hidden">
        {spoken}
      </p>
      <Button variant="ghost" icon={Plus} className="rec-split__add" onClick={add}>
        {t('split.add')}
      </Button>
    </div>
  );
}
