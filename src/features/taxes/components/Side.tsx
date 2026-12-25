// Al lado de la agenda: lo que falta, lo retenido y lo que no toca.
import { useId } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { CategoryType, FiscalMonth, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Disclosure, DoneMark, InOut, List, ListItem } from '../../../ui';
import { taxDefs, taxHref, useTax } from '../data';
import { dots, firstFixes, fixesOf, fixKey, subjectOf, toFile, withheldLabel, type Fix } from '../model';
import { issueKey, useTaxWords } from '../words';
import { useFocusWhenLost } from './bits';

export function ToFix({ m }: { m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  const fixes = fixesOf(m);
  // El tipo de gasto se pregunta por categoría: lo que se nombra es ella, no la primera de sus compras.
  const categories = useTax(taxDefs.categories(ws), fixes.some((f) => 'data' in f && f.fix.do === 'set_type')).data;
  // Arreglado lo último, el botón que abrió la hoja ya no está.
  const done = useFocusWhenLost<HTMLParagraphElement>(fixes.length === 0);
  if (fixes.length === 0) {
    // Presentado todo, ya lo dice la agenda.
    if (toFile(m).length === 0 || m.vat.sheet.boxes.every((b) => b.amountMinor === 0)) return null;
    return <p ref={done} tabIndex={-1} className="tx-ok"><DoneMark size="1.75rem" />{t('taxes.fix.none')}</p>;
  }
  const { shown, more } = firstFixes(fixes);
  return (
    <section className="tx-fixcard" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg"><TriangleAlert aria-hidden="true" />{t('taxes.fix.count', { n: fixes.length })}</h2>
      <List label={t('taxes.fix.count', { n: fixes.length })}>
        {shown.map((f) => <FixRow key={fixKey(f)} f={f} categories={categories} open={() => go(taxHref(ws, 'arreglar', m.month, { cual: fixKey(f) }))} to={taxHref(ws, 'arreglar', m.month, { cual: fixKey(f) })} />)}
      </List>
      {more === 0 ? null : <p className="tx-fixcard__more">{t('taxes.fix.more', { n: more })}</p>}
      <Button variant="filled" size="lg" fullWidth onClick={() => go(taxHref(ws, 'arreglar', m.month))}>{t('taxes.fix.go')}</Button>
    </section>
  );
}

/** Qué falta y en cuál, con su monto. Abre ese arreglo y no el primero. */
function FixRow({ f, categories, to, open }: { f: Fix; categories: readonly CategoryType[] | undefined; to: string; open: () => void }) {
  const t = useT();
  const currency = useCurrency();
  const words = useTaxWords();
  const what = t(issueKey(f));
  const { name, who, totalMinor } = subjectOf(f);
  let title = name ?? what;
  let facts = name === null ? [] : [what, who, 'data' in f && f.code !== 'own_gap' ? words.date(f.date) : null];
  if ('data' in f && f.fix.do === 'set_type') {
    const { optionId } = f.fix;
    title = categories?.find((c) => c.optionId === optionId)?.label ?? title;
    facts = [what, t('taxes.fix.purchases', { n: Number(f.data['count'] ?? 1) })];
  }
  const meta = dots(facts);
  return (
    <ListItem
      className="tx-row"
      title={title}
      wrap
      {...(meta === '' ? {} : { meta })}
      {...(totalMinor === null ? {} : { trailing: <AmountText minor={totalMinor} currency={currency} neutral /> })}
      chevron
      href={hrefOf(to)}
      onOpen={open}
    />
  );
}

/** Con un «no sé», lo que depende de ello no va seguro: se dice y se completa. */
export function Unsure({ m }: { m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  if ((m.profile?.unknown ?? []).length === 0) return null;
  return (
    <section className="tx-unsure">
      <p>{t('taxes.unsure')}</p>
      <Button onClick={() => go(resolveTo('workspace', 'ajustes/impuestos', ws))}>{t('taxes.unsure.go')}</Button>
    </section>
  );
}

export function Withheld({ m }: { m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const id = useId();
  const { suffered, made } = m.withheld;
  const total = (s: { vatMinor: Minor; isrMinor: Minor }) => s.vatMinor + s.isrMinor;
  if (total(suffered) + total(made) === 0) return null;
  const open = (which: string) => () => go(taxHref(ws, `detras/${which}`, m.month));
  return (
    <section className="tx-part" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{t('taxes.withheld')}</h2>
      <InOut
        className="tx-withheld"
        inLabel={t(withheldLabel('suffered', suffered))}
        outLabel={t(withheldLabel('made', made))}
        inMinor={total(suffered)}
        outMinor={total(made)}
        currency={currency}
        {...(total(suffered) === 0 ? {} : { onOpenIn: open('te-retuvieron') })}
        {...(total(made) === 0 ? {} : { onOpenOut: open('retuviste') })}
      />
    </section>
  );
}

export function NotYours({ m }: { m: FiscalMonth }) {
  const t = useT();
  const words = useTaxWords();
  if (m.exemptions.length === 0) return null;
  return (
    <Disclosure label={t('taxes.exempt')} aside={m.exemptions.length}>
      <List label={t('taxes.exempt')}>
        {m.exemptions.map((e) => <ListItem key={e.key} title={words.name(e)} wrap meta={t(`taxes.exempt.${e.reason}`)} />)}
      </List>
      {m.exemptions.every((e) => e.confirmed) ? null : <p className="tx-note">{t('taxes.exempt.unsure')}</p>}
    </Disclosure>
  );
}
