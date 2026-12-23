// Al lado de la agenda: lo que falta, lo retenido y lo que no toca.
import { useId } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { FiscalMonth, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Disclosure, DoneMark, InOut, List, ListItem } from '../../../ui';
import { taxHref } from '../data';
import { byReason, fixesOf, toFile } from '../model';
import { issueKey, useTaxWords } from '../words';

export function ToFix({ m }: { m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  const fixes = fixesOf(m);
  if (fixes.length === 0) {
    // Presentado todo, ya lo dice la agenda.
    if (toFile(m).length === 0 || m.vat.sheet.boxes.every((b) => b.amountMinor === 0)) return null;
    return <p className="tx-ok"><DoneMark size="1.75rem" />{t('taxes.fix.none')}</p>;
  }
  return (
    <section className="tx-fixcard" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg"><TriangleAlert aria-hidden="true" />{t('taxes.fix.count', { n: fixes.length })}</h2>
      <ul>
        {byReason(fixes, issueKey).map(([key, n]) => (
          <li key={key}>
            <span>{t(key)}</span>
            {n > 1 ? <span className="num">{n}</span> : null}
          </li>
        ))}
      </ul>
      <Button variant="filled" size="lg" fullWidth onClick={() => go(taxHref(ws, 'arreglar', m.month))}>{t('taxes.fix.go')}</Button>
    </section>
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
  const parts = (s: { vatMinor: Minor; isrMinor: Minor }) => (s.vatMinor + s.isrMinor === 0 ? undefined : t(s.isrMinor === 0 ? 'taxes.withheld.vat' : s.vatMinor === 0 ? 'taxes.withheld.isr' : 'taxes.withheld.both'));
  const total = (s: { vatMinor: Minor; isrMinor: Minor }) => s.vatMinor + s.isrMinor;
  if (total(suffered) + total(made) === 0) return null;
  const open = (which: string) => () => go(taxHref(ws, `detras/${which}`, m.month));
  return (
    <section className="tx-part" aria-labelledby={id}>
      <h2 id={id} className="t-title-lg">{t('taxes.withheld')}</h2>
      <InOut
        className="tx-withheld"
        inLabel={t('taxes.withheld.suffered')}
        outLabel={t('taxes.withheld.made')}
        inMinor={total(suffered)}
        outMinor={total(made)}
        currency={currency}
        inMeta={parts(suffered)}
        outMeta={parts(made)}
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
