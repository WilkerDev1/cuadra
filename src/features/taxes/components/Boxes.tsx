// IT-1 e IR-17: no llevan archivo. Las casillas con su número, para copiarlas en la Oficina Virtual.
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { FiscalMonth, SheetBox } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Disclosure, Skeleton } from '../../../ui';
import { taxDefs, taxHref, useTax } from '../data';
import { boxText, it1Parts, type SheetPart } from '../model';
import { useBoxName, useTaxWords } from '../words';
import { CopyButton, Failed } from './bits';

export function Boxes({ form, m }: { form: 'it1' | 'ir17'; m: FiscalMonth }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const go = useGo();
  const [all, setAll] = useState(false);
  const q = useTax(taxDefs.ir17(ws, m.month), form === 'ir17');
  if (form === 'ir17' && q.isError) return <Failed retry={() => void q.refetch()} />;
  if (form === 'ir17' && q.data === undefined) return <Skeleton rows={5} />;
  if (form === 'ir17' && q.data === null) return <p className="tx-doc__none">{t('taxes.ir17.unknown')}</p>;
  const sheet = q.data;
  const ir17Boxes = sheet?.boxes ?? [];
  const parts: Array<{ id: SheetPart['id'] | 'ir17'; rows: readonly SheetBox[] }> = form === 'it1' ? it1Parts(m.vat.sheet, all) : [{ id: 'ir17' as const, rows: all ? ir17Boxes : ir17Boxes.filter((b) => b.amountMinor !== 0) }].filter((p) => p.rows.length > 0);
  const differs = (sheet?.checks ?? []).flatMap((c) => (c.code === 'withheld_differs' ? [c] : []));
  const card = form === 'it1' && (m.vat.sheet.annex.find((b) => b.box === 'A14')?.amountMinor ?? 0) > 0;
  return (
    <>
      {differs.map((c) => <Banner key={c.box} tone="warn">{t('taxes.ir17.differs', { box: c.box, tax: words.money(c.taxMinor), withheld: words.money(c.withheldMinor) })}</Banner>)}
      {form === 'it1' ? <Checks m={m} /> : null}
      {parts.length === 0 ? <p className="tx-doc__none">{t('taxes.none.ir17', { month: words.month(m.month) })}</p> : null}
      {parts.map((p) => <Part key={p.id} form={form} id={p.id} rows={p.rows} all={form === 'it1' ? [...m.vat.sheet.annex, ...m.vat.sheet.boxes] : ir17Boxes} month={m.month} />)}
      {card ? <Button variant="ghost" className="tx-all" onClick={() => go(taxHref(ws, 'tarjeta', m.month))}>{t('taxes.card.go')}</Button> : null}
      <Button variant="ghost" className="tx-all" onClick={() => setAll(!all)}>{t(all ? 'taxes.boxes.some' : 'taxes.boxes.all')}</Button>
    </>
  );
}

function Part({ form, id, rows, all, month }: { form: 'it1' | 'ir17'; id: SheetPart['id'] | 'ir17'; rows: readonly SheetBox[]; all: readonly SheetBox[]; month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const nameOf = useBoxName();
  return (
    <section className="tx-boxpart">
      {id === 'ir17' ? null : <h3>{t(`taxes.part.${id}`)}</h3>}
      <ul className="tx-boxes">
        {rows.map((b) => {
          const name = nameOf(form, b, all);
          return (
            <li key={b.box} data-total={(form === 'it1' && b.box === '68') || undefined}>
              <span className="tx-box__n num">{b.box}</span>
              {b.amountMinor === 0 ? (
                <span className="tx-box__name">{name}</span>
              ) : (
                <Link className="tx-box__name" to={taxHref(ws, `detras/${form === 'it1' && b.box === '29' ? 'saldo' : `${form}-${b.box}`}`, month)} viewTransition>
                  {name}
                  <ChevronRight aria-hidden="true" />
                </Link>
              )}
              <AmountText minor={b.amountMinor} currency={currency} neutral />
              <CopyButton text={boxText(b.amountMinor)} name={name} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Lo que la hoja no ve claro, cada cosa una vez. Los centavos sumados solo se cuentan: no hay nada que hacer. */
function Checks({ m }: { m: FiscalMonth }) {
  const t = useT();
  const words = useTaxWords();
  const seen = new Map(m.vat.sheet.checks.map((c) => [c.code, c]));
  // Sin casilla para una retención, la 60 no cuadra por eso: se dice solo la causa.
  if (seen.has('withholding_box_missing')) seen.delete('withheld_differs');
  return [...seen.values()].map((c) =>
    c.code === 'withheld_rounded' ? (
      <p key={c.code} className="tx-note">{t('fiscal.check.withheld_rounded', { amount: words.money(c.addedMinor), box: c.box })}</p>
    ) : (
      <Banner key={c.code} tone="warn">{t(`fiscal.check.${c.code}`)}</Banner>
    ),
  );
}

/** Por qué el ITBIS de aquí no es el que dicen los libros por fecha. */
export function Bridge({ m }: { m: FiscalMonth }) {
  const t = useT();
  const currency = useCurrency();
  const { bridge, byDateMinor, bySheetMinor } = m.vat;
  if (bridge.length === 0) return null;
  return (
    <section className="tx-doc tx-doc--more">
      <Disclosure label={t('taxes.bridge')}>
        <ul className="tx-boxes">
          <li><span className="tx-box__name">{t('taxes.bridge.book')}</span><AmountText minor={byDateMinor} currency={currency} neutral /></li>
          {bridge.map((s) => <li key={s.reason}><span className="tx-box__name">{t(`fiscal.bridge.${s.reason}`)}</span><AmountText minor={s.effectMinor} currency={currency} neutral notation="sign" /></li>)}
          <li data-total=""><span className="tx-box__name">{t('taxes.bridge.sheet')}</span><AmountText minor={bySheetMinor} currency={currency} neutral /></li>
        </ul>
      </Disclosure>
    </section>
  );
}
