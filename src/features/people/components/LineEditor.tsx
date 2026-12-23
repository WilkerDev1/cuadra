// Las líneas de una factura. En ancho, una tabla que se escribe; en estrecho, cada línea es su bloque.
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useCurrency, useMoneyParse } from '../../../app/data/hooks';
import { MoneyInput, moneyText } from '../../../app/data/MoneyInput';
import type { Id, LineSuggestion, Tax } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, cx, Field, IconButton, Input, normalizeForSearch, Select } from '../../../ui';
import { compute, isBlank, lineFrom, newLine, parsePercent, type DraftLine, type LineProblem } from '../logic/invoiceDraft';

export interface LineEditorProps {
  lines: readonly DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  taxes: ReadonlyMap<Id, Tax>;
  /** Los que se ofrecen. Vacío: el espacio no lleva impuestos y la columna no sale. */
  offered: readonly Tax[];
  taxIncluded: boolean;
  /** El de una línea nueva. */
  usualTax: Id | null;
  suggestions: readonly LineSuggestion[];
  /** Lo que falta en cada línea, por su clave. Solo tras intentar emitir. */
  problems: ReadonlyMap<string, LineProblem>;
}

export const lineFieldId = (key: string, part: LineProblem): string => `${key}-${part}`;

export function LineEditor({ lines, onChange, taxes, offered, taxIncluded, usualTax, suggestions, problems }: LineEditorProps) {
  const t = useT();
  const currency = useCurrency();
  const [discounts, setDiscounts] = useState(() => lines.some((l) => l.discount.bp !== null || l.discount.minor !== null));
  const patch = (key: string, next: Partial<DraftLine>) =>
    onChange(
      lines.map((l) => {
        if (l.key !== key) return l;
        // El impuesto guardado vale mientras no se toque la línea; al cambiar un número se calcula otra vez.
        const { taxMinor: _stale, ...rest } = l;
        return { ...(Object.keys(next).every((k) => k === 'description') ? l : rest), ...next };
      }),
    );
  const add = () => {
    const line = newLine(usualTax);
    onChange([...lines, line]);
    requestAnimationFrame(() => document.getElementById(lineFieldId(line.key, 'description'))?.focus());
  };
  /** Al quitar una, el foco va a la que ocupa su sitio. */
  const drop = (i: number) => {
    const rest = lines.filter((_, n) => n !== i);
    onChange(rest);
    requestAnimationFrame(() => document.getElementById(lineFieldId(rest[Math.min(i, rest.length - 1)]!.key, 'description'))?.focus());
  };
  const describe = (l: DraftLine, description: string) => {
    const known = l.priceMinor === null ? suggestions.find((s) => normalizeForSearch(s.description) === normalizeForSearch(description)) : undefined;
    if (known !== undefined) onChange(lines.map((x) => (x.key === l.key ? lineFrom(known, l) : x)));
    else patch(l.key, { description });
  };
  return (
    <section className="ppl-lines" aria-label={t('invoices.lines')} data-taxes={offered.length > 0 || undefined} data-discounts={discounts || undefined}>
      <datalist id="ppl-known">
        {suggestions.map((s) => <option key={s.description} value={s.description} />)}
      </datalist>
      <ol>
        {lines.map((l, i) => {
          const r = isBlank(l) ? null : compute(l, taxIncluded, taxes);
          const wrong = problems.get(l.key);
          const err = (part: LineProblem) => (wrong === part ? { error: t(`invoices.line.${part}.bad`) } : {});
          const last = i === lines.length - 1;
          return (
            <li key={l.key} className={cx('ppl-lineform', i > 0 && 'is-next')} aria-label={t('invoices.line.n', { n: i + 1 })}>
              <Field className="ppl-lineform__what" label={t('invoices.paper.description')} id={lineFieldId(l.key, 'description')} {...err('description')}>
                <Input value={l.description} list="ppl-known" maxLength={300} autoComplete="off" onChange={(e) => describe(l, e.currentTarget.value)} />
              </Field>
              <Field label={t('invoices.paper.quantity')} id={lineFieldId(l.key, 'quantity')} {...err('quantity')}>
                <Input className="num" value={l.quantity} inputMode="decimal" autoComplete="off" maxLength={12} onChange={(e) => patch(l.key, { quantity: e.currentTarget.value })} />
              </Field>
              <Field label={t('invoices.paper.price')} id={lineFieldId(l.key, 'price')} {...err('price')}>
                <MoneyInput
                  value={l.priceMinor}
                  onChange={(priceMinor) => patch(l.key, { priceMinor })}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || !last || isBlank(l)) return; // ime-safe-enter-submit
                    e.preventDefault();
                    add();
                  }}
                />
              </Field>
              {discounts ? (
                <Field label={t('invoices.paper.discount')} id={lineFieldId(l.key, 'discount')} {...err('discount')}>
                  <DiscountInput value={l.discount} onChange={(discount) => patch(l.key, { discount })} />
                </Field>
              ) : null}
              {offered.length === 0 ? null : (
                <Field label={t('invoices.paper.tax')}>
                  <Select value={l.taxId ?? ''} onChange={(v) => patch(l.key, { taxId: v === '' ? null : v })} options={[{ value: '', label: t('invoices.line.noTax') }, ...offered.map((x) => ({ value: x.id, label: x.name })), ...(l.taxId === null || offered.some((x) => x.id === l.taxId) ? [] : [{ value: l.taxId, label: taxes.get(l.taxId)?.name ?? '' }])]} />
                </Field>
              )}
              <p className="ppl-lineform__sum">
                <span className="visually-hidden">{t('invoices.paper.amount')}</span>
                {r?.ok === true ? <AmountText minor={r.line.totalMinor} currency={currency} neutral size="table" /> : null}
              </p>
              {lines.length === 1 ? null : <IconButton className="ppl-lineform__drop" icon={Trash2} label={t('invoices.line.drop', { n: i + 1 })} onClick={() => drop(i)} />}
            </li>
          );
        })}
      </ol>
      <div className="ppl-lines__do">
        <Button icon={Plus} onClick={add}>{t('invoices.line.add')}</Button>
        {discounts ? null : <Button variant="ghost" onClick={() => setDiscounts(true)}>{t('invoices.line.discount')}</Button>}
      </div>
    </section>
  );
}

/** «10 %» o «150». Lo que no se entiende se queda escrito y marcado. */
function DiscountInput({ value, onChange, ...rest }: { value: DraftLine['discount']; onChange: (d: DraftLine['discount']) => void; id?: string }) {
  const { minorDigits } = useCurrency();
  const parse = useMoneyParse();
  const [text, setText] = useState(() => (value.bp !== null ? `${String(value.bp / 100)} %` : moneyText(value.minor, minorDigits)));
  const read = (typed: string): DraftLine['discount'] | null => {
    if (typed.trim() === '') return { minor: null, bp: null };
    const bp = parsePercent(typed);
    if (bp !== null) return { minor: null, bp };
    const m = parse(typed);
    return m.ok && m.value >= 0 ? { minor: m.value, bp: null } : null;
  };
  return (
    <Input
      {...rest}
      className="num" value={text} autoComplete="off" maxLength={16} placeholder="0 %"
      {...(read(text) === null ? { 'aria-invalid': true } : {})}
      onChange={(e) => {
        setText(e.currentTarget.value);
        onChange(read(e.currentTarget.value) ?? { minor: null, bp: null });
      }}
    />
  );
}
