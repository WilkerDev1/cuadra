// Por lo que se abre la pantalla: lo que sale del ITBIS y de dónde. Quien no lleva ITBIS abre por lo próximo que vence.
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { FiscalMonth, Obligation } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, DoneMark, HeroAmount } from '../../../ui';
import { obligationHref, taxHref } from '../data';
import { accountOf, isForm, toFile, type AccountLine } from '../model';
import { useTaxWords } from '../words';
import { ClosedNote, DateLeaf } from './bits';

/** Lo que hay detrás de cada línea. */
const BEHIND: Record<AccountLine, string> = { charged: 'it1-21', advanced: 'it1-25', withheld: 'it1-30', carried: 'saldo', made: 'it1-60' };

export function Hero({ m, running }: { m: FiscalMonth; /** El mes no ha terminado. */ running: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const words = useTaxWords();
  const account = accountOf(m);
  const it1 = m.obligations.find((o) => o.key === 'it1');
  const done = it1?.state === 'filed';
  // La cifra grande es la de hoy: si lo declarado fue otro, se dice debajo.
  const said = done ? it1.changes.filter((c) => c.figure === 'totalMinor' || c.figure === 'newCreditMinor') : [];
  const differs = said.find((c) => c.figure === (account.kind === 'credit' ? 'newCreditMinor' : 'totalMinor')) ?? said[0];
  const declared = differs === undefined ? '' : t(`taxes.declared.hero.${differs.figure === 'newCreditMinor' ? 'credit' : 'total'}`, { amount: words.money(differs.before) });
  // La flecha va pegada a la cifra: en la columna estrecha del escritorio se quedaba sola a un lado.
  const cut = declared.lastIndexOf(' ') + 1;
  // Antes del IT-1 suele vencer otra cosa: también cabe.
  const before = toFile(m).find((o) => it1 === undefined || (o.dueDate < it1.dueDate && o.dueDate >= words.today));
  const label = account.kind === 'credit' ? 'taxes.hero.credit' : done ? 'taxes.hero.filed' : running ? 'taxes.hero.running' : 'taxes.hero.pay';
  return (
    <HeroAmount
      className="tx-hero"
      label={t(label)}
      minor={account.minor}
      currency={currency}
      meta={
        <>
          {it1 === undefined ? null : done ? (
            <span className="tx-hero__done"><DoneMark size="1.25rem" />{t('taxes.filed.on', { date: words.date(it1.filing!.filedAt) })}</span>
          ) : (
            <span data-late={it1.state === 'overdue' || undefined}>{words.due(it1)}</span>
          )}
          {declared === '' ? null : (
            <Link className="tx-hero__differs" to={taxHref(ws, 'it1', m.month)} viewTransition>
              {declared.slice(0, cut)}
              <span className="tx-end">
                {declared.slice(cut)}
                <ChevronRight aria-hidden="true" />
              </span>
            </Link>
          )}
          <ClosedNote m={m} />
          {account.alsoCreditMinor > 0 ? <span>{t('taxes.hero.alsoCredit', { amount: words.money(account.alsoCreditMinor) })}</span> : null}
          {before === undefined || done ? null : <span>{t('taxes.hero.before', { name: words.name(before), date: before.confirmed ? words.date(before.dueDate) : words.month(before.dueDate.slice(0, 7)) })}</span>}
        </>
      }
    >
      <ul className="tx-sum" aria-label={t('taxes.hero.from')}>
        {account.lines.map((l) => (
          <li key={l.id}>
            <Link to={taxHref(ws, `detras/${BEHIND[l.id]}`, m.month)} viewTransition>
              <span>{t(l.id === 'carried' && !m.vat.carried.confirmed ? 'taxes.line.carriedBook' : `taxes.line.${l.id}`)}</span>
              <AmountText minor={l.minor} currency={currency} neutral onForest />
              <ChevronRight aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </HeroAmount>
  );
}

/** Sin ITBIS que declarar: qué toca ahora. */
export function NextHero({ next, month }: { next: Obligation | null; month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useTaxWords();
  if (next === null) return <section className="ui-hero ui-hero--forest tx-next"><p className="ui-hero__label">{t('taxes.next.none')}</p></section>;
  const late = next.confirmed && next.dueDate < today;
  return (
    <section className="ui-hero ui-hero--forest tx-next">
      <DateLeaf date={next.dueDate} confirmed={next.confirmed} late={late} />
      <div>
        <h2 className="ui-hero__label">{t('taxes.next')}</h2>
        <Link className="tx-next__name" to={obligationHref(ws, next, isForm(next.key) ? next.period : month)} viewTransition>{words.name(next)}</Link>
        <p className="ui-hero__meta">{words.due(next)}</p>
      </div>
    </section>
  );
}
