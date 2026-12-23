// Lo que se presenta, por el día en que vence. Lo presentado, recogido debajo.
import { useId } from 'react';
import { Check, CircleAlert, FileText } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { FiscalMonth, MonthObligation } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Disclosure, DoneMark, List, ListItem } from '../../../ui';
import { obligationHref } from '../data';
import { dueGroups, filed, toFile, type DueGroup } from '../model';
import { useTaxWords } from '../words';
import { DateLeaf } from './bits';

export function Agenda({ m }: { m: FiscalMonth }) {
  const t = useT();
  const words = useTaxWords();
  const id = useId();
  const pending = dueGroups(toFile(m));
  const done = filed(m);
  if (pending.length + done.length === 0) return null;
  return (
    <section className="tx-part tx-agenda" aria-labelledby={id}>
      {pending.length === 0 ? (
        <div className="tx-alldone">
          <DoneMark size="3.5rem" />
          <h2 id={id} className="t-title-lg">{t('taxes.agenda.done', { month: words.month(m.month) })}</h2>
        </div>
      ) : (
        <>
          <h2 id={id} className="t-title-lg">{t('taxes.agenda')}</h2>
          <ol className="tx-dues">
            {pending.map((g) => <Due key={g.key} group={g} month={m.month} />)}
          </ol>
        </>
      )}
      {done.length === 0 ? null : (
        <Disclosure label={t('taxes.agenda.filed')} aside={done.length} open={pending.length === 0}>
          <List label={t('taxes.agenda.filed')}>
            {done.map((o) => <Filed key={`${o.key}:${o.period}`} o={o} month={m.month} />)}
          </List>
        </Disclosure>
      )}
    </section>
  );
}

function Due({ group, month }: { group: DueGroup; month: string }) {
  const words = useTaxWords();
  const late = group.confirmed && group.date < words.today;
  return (
    <li className="tx-due" data-late={late || undefined}>
      <DateLeaf date={group.date} confirmed={group.confirmed} late={late} />
      <div className="tx-due__what">
        <p className="tx-due__when">{words.due({ dueDate: group.date, confirmed: group.confirmed })}</p>
        <List label={words.due({ dueDate: group.date, confirmed: group.confirmed })}>
          {group.items.map((o) => <Pending key={`${o.key}:${o.period}:${o.installment?.number ?? ''}`} o={o} month={month} />)}
        </List>
      </div>
    </li>
  );
}

function Pending({ o, month }: { o: MonthObligation; month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const words = useTaxWords();
  const to = obligationHref(ws, o, month);
  const pays = words.pays(o);
  const changed = o.state === 'changed';
  const meta = changed ? (words.changed(o)[0] ?? t('taxes.changed.other')) : (words.carries(o) ?? (o.note === null || o.note === 'extended' ? undefined : t(`taxes.note.${o.note}`)));
  return (
    <ListItem
      className="tx-row"
      icon={changed ? CircleAlert : FileText}
      title={words.name(o)}
      wrap
      {...(meta === undefined ? {} : { meta: changed ? <span className="tx-warn">{t('taxes.changed')} {meta}</span> : meta })}
      {...(pays === null || pays === 0 ? {} : { trailing: <AmountText minor={pays} currency={currency} neutral /> })}
      chevron
      href={hrefOf(to)}
      onOpen={() => go(to)}
    />
  );
}

function Filed({ o, month }: { o: MonthObligation; month: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const to = obligationHref(ws, o, month);
  const f = o.filing!;
  const what = f.status === 'not_applicable' ? t('taxes.filed.skipped') : t(f.status === 'filed_zero' ? 'taxes.filed.zeroOn' : 'taxes.filed.on', { date: words.date(f.filedAt) });
  return <ListItem className="tx-row" icon={Check} title={words.name(o)} wrap meta={f.reference === '' ? what : `${what} · ${t('taxes.filed.reference', { reference: f.reference })}`} chevron href={hrefOf(to)} onOpen={() => go(to)} />;
}
