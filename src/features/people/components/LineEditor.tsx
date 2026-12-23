// Los conceptos de una factura, escritos en su hoja: una fila cada uno y un renglón en blanco al final. En ancho, las
// columnas del papel; en estrecho, el concepto arriba y sus números debajo.
import { useRef, useState, type CSSProperties } from 'react';
import { Percent } from 'lucide-react';
import { useCurrency, useMoneyParse } from '../../../app/data/hooks';
import { MoneyInput, moneyText } from '../../../app/data/MoneyInput';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import type { Id, LineSuggestion, Tax } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Combobox, EditableRows, Field, Input, Select, type ComboOption, type SortItem } from '../../../ui';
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
/** Ya, si el campo está: quien escribe seguido no espera a que se pinte, y la letra siguiente caería en el de antes. */
const focusOn = (key: string, part: LineProblem) => {
  const go = () => document.getElementById(lineFieldId(key, part));
  const el = go();
  if (el !== null) el.focus();
  else requestAnimationFrame(() => go()?.focus());
};

/** Renglones que enseña la hoja en ancho aunque no estén escritos, como la de un talonario. */
const SHEET_ROWS = 5;

interface Row extends SortItem {
  line: DraftLine;
}

export function LineEditor({ lines, onChange, taxes, offered, taxIncluded, usualTax, suggestions, problems }: LineEditorProps) {
  const t = useT();
  const currency = useCurrency();
  const wide = atLeast(useBreakpoint(), 'medium');
  const [discounts, setDiscounts] = useState(() => lines.some((l) => l.discount.bp !== null || l.discount.minor !== null));
  // El renglón en blanco: la última línea si no tiene nada o, si ya se escribió en ella, otra nueva.
  const spare = useRef<DraftLine | null>(null);
  if (spare.current === null || lines.some((l) => l.key === spare.current?.key)) spare.current = newLine(usualTax);
  const last = lines.at(-1);
  const trailing = last !== undefined && isBlank(last);
  const blank = trailing ? last : { ...spare.current, taxId: usualTax };
  const written = trailing ? lines.slice(0, -1) : lines;
  const row = (line: DraftLine, i: number): Row => ({ id: line.key, name: line.description.trim() || t('invoices.line.n', { n: i + 1 }), line });

  const put = (line: DraftLine) => onChange(lines.some((l) => l.key === line.key) ? lines.map((l) => (l.key === line.key ? line : l)) : [...lines, line]);
  const patch = (line: DraftLine, next: Partial<DraftLine>) => {
    // El impuesto guardado vale mientras no se toque la línea; al cambiar un número se calcula otra vez.
    const { taxMinor: _stale, ...rest } = line;
    put({ ...(Object.keys(next).every((k) => k === 'description') ? line : rest), ...next });
  };
  const known: ComboOption[] = suggestions.map((s, i) => ({ value: s.description, label: s.description, uses: suggestions.length - i, detail: <AmountText minor={s.unitPriceMinor} currency={currency} neutral /> }));

  const fields = ({ line: l }: Row, i: number) => {
    const next = l.key === blank.key;
    // El primero se enseña entero: es la factura. Los siguientes, un renglón hasta que se escriba en él.
    const folded = next && written.length > 0;
    const r = isBlank(l) ? null : compute(l, taxIncluded, taxes);
    const wrong = problems.get(l.key);
    const err = (part: LineProblem) => (wrong === part ? { error: t(`invoices.line.${part}.bad`) } : {});
    return (
      <div className="ppl-line" role="group" aria-label={t('invoices.line.n', { n: i + 1 })} data-folded={folded || undefined}>
        <Field className="ppl-line__what" label={t(folded ? 'invoices.line.next' : 'invoices.paper.description')} id={lineFieldId(l.key, 'description')} {...err('description')}>
          <Combobox
            options={known} value={null} text={l.description} maxLength={300}
            onText={(description) => patch(l, { description })}
            onChange={(description) => {
              const s = suggestions.find((x) => x.description === description);
              if (s === undefined) return;
              put(l.priceMinor === null ? lineFrom(s, l) : { ...l, description });
              focusOn(l.key, 'quantity');
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || l.description.trim() === '') return;
              e.preventDefault();
              focusOn(l.key, 'price');
            }}
          />
        </Field>
        {folded ? (
          discounts ? null : <Button size="sm" variant="ghost" icon={Percent} className="ppl-line__discount" onClick={() => setDiscounts(true)}>{t('invoices.line.discount')}</Button>
        ) : (
          <>
            <Field className="ppl-line__qty" label={t('invoices.paper.quantity')} id={lineFieldId(l.key, 'quantity')} {...err('quantity')}>
              <Input className="num" value={l.quantity} inputMode="decimal" autoComplete="off" maxLength={12} onFocus={(e) => e.currentTarget.select()} onChange={(e) => patch(l, { quantity: e.currentTarget.value })} />
            </Field>
            <Field className="ppl-line__price" label={t('invoices.paper.price')} id={lineFieldId(l.key, 'price')} {...err('price')}>
              <MoneyInput
                value={l.priceMinor}
                onChange={(priceMinor) => patch(l, { priceMinor })}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || isBlank(l)) return; // ime-safe-enter-submit
                  e.preventDefault();
                  focusOn(written[i + 1]?.key ?? blank.key, 'description');
                }}
              />
            </Field>
            {discounts ? (
              <Field className="ppl-line__off" label={t('invoices.paper.discount')} id={lineFieldId(l.key, 'discount')} {...err('discount')}>
                <DiscountInput value={l.discount} onChange={(discount) => patch(l, { discount })} />
              </Field>
            ) : null}
            {offered.length === 0 ? null : (
              <Field className="ppl-line__tax" label={t('invoices.paper.tax')}>
                <Select value={l.taxId ?? ''} onChange={(v) => patch(l, { taxId: v === '' ? null : v })} options={[{ value: '', label: t('invoices.line.noTax') }, ...offered.map((x) => ({ value: x.id, label: x.name })), ...(l.taxId === null || offered.some((x) => x.id === l.taxId) ? [] : [{ value: l.taxId, label: taxes.get(l.taxId)?.name ?? '' }])]} />
              </Field>
            )}
            <p className="ppl-line__sum">
              <span className="ui-field__label">{t('invoices.paper.amount')}</span>
              {r?.ok === true ? <AmountText minor={r.line.totalMinor} currency={currency} neutral symbol={false} /> : null}
            </p>
          </>
        )}
      </div>
    );
  };
  return (
    <section className="ppl-lines" aria-label={t('invoices.lines')} data-taxes={offered.length > 0 || undefined} data-discounts={discounts || undefined} data-one={written.length < 2 || undefined}>
      {/* Los rótulos, una vez arriba, como en el papel. En cada fila los sigue leyendo el lector. */}
      <div className="ui-rowedit ppl-lines__head" aria-hidden="true">
        <span className="ui-rowedit__grip" data-off="" />
        <div className="ui-rowedit__body">
          <div className="ppl-line">
            <span className="ppl-line__what">{t('invoices.paper.description')}</span>
            <span className="ppl-line__qty">{t('invoices.paper.quantity')}</span>
            <span className="ppl-line__price">{t('invoices.paper.price')}</span>
            {discounts ? <span className="ppl-line__off">{t('invoices.paper.discount')}</span> : null}
            {offered.length === 0 ? null : <span className="ppl-line__tax">{t('invoices.paper.tax')}</span>}
            <span className="ppl-line__sum">{t('invoices.paper.amount')}</span>
          </div>
        </div>
      </div>
      <EditableRows label={t('invoices.lines')} rows={written.map(row)} blank={row(blank, written.length)} sortable={wide} onChange={(rows) => onChange([...rows.map((x) => x.line), ...(trailing ? [blank] : [])])}>
        {fields}
      </EditableRows>
      {/* El resto de la hoja, rayada: tocarla es seguir en el renglón en blanco. */}
      <div className="ppl-lines__rest" aria-hidden="true" style={{ '--left': Math.max(0, SHEET_ROWS - written.length) } as CSSProperties} onClick={() => focusOn(blank.key, 'description')} />
    </section>
  );
}

/** «10 %» o «150». Lo que no se entiende se queda escrito y marcado. */
function DiscountInput({ value, onChange }: { value: DraftLine['discount']; onChange: (d: DraftLine['discount']) => void }) {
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
      className="num" value={text} autoComplete="off" maxLength={16} placeholder="0 %"
      {...(read(text) === null ? { invalid: true } : {})}
      onChange={(e) => {
        setText(e.currentTarget.value);
        onChange(read(e.currentTarget.value) ?? { minor: null, bp: null });
      }}
    />
  );
}
