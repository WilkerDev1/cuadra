// El panel cuando no hay nadie elegido: a quién toca cobrarle o pagarle primero, con lo que se llevó, y lo que viene después.
import { BellRing, Wallet } from 'lucide-react';
import { useCurrency, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { RestPanel } from '../../../app/registry/inspector';
import type { ContactSummary, PeopleOutlook } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, LeafRows, tap } from '../../../ui';
import { agendaOf, type AgendaItem } from '../logic/agenda';
import { dueText, remindedText, statementLabel } from '../logic/people';
import { sideWord, usePlace, useRemind } from '../use';
import { WhoMark } from './WhoMark';

const LINES = 4;
const NEXT = 6;

export function TodayPanel({ outlook, items }: { outlook: PeopleOutlook; items: readonly ContactSummary[] }) {
  const t = useT();
  const agenda = agendaOf(outlook);
  const first = agenda.find((a) => a.when === 'overdue' || a.when === 'soon');
  const next = agenda.filter((a) => a !== first).slice(0, NEXT);
  return (
    <RestPanel title={t('contacts.today')}>
      <div className="ppl-today">
        {first === undefined ? <p className="ppl-today__none">{t('contacts.today.none')}</p> : <First item={first} contact={items.find((c) => c.id === first.part.contactId)} today={outlook.date} />}
        {next.length === 0 ? null : (
          <section aria-labelledby="ppl-next">
            <h3 id="ppl-next">{t('contacts.today.next')}</h3>
            <ol className="ppl-agenda">{next.map((a) => <Next key={`${a.side}${a.part.when}${a.part.who}`} item={a} today={outlook.date} />)}</ol>
          </section>
        )}
      </div>
    </RestPanel>
  );
}

const pathOf = ({ part }: AgendaItem): string => (part.contactId === null ? `deudas/${part.debtId}` : `personas/${part.contactId}`);

function First({ item, contact, today }: { item: AgendaItem; contact: ContactSummary | undefined; today: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const remind = useRemind();
  const { go, open } = usePlace();
  const [reminded] = useWorkspaceSetting('contacts.reminded');
  const { part, side } = item;
  const { href, onOpen } = open(pathOf(item));
  const account = useCuadraQuery({ ...queryDefs.contactStatement(ws, part.contactId ?? '', { side }), enabled: part.contactId !== null }).data;
  const asked = side === 'owed' ? remindedText(reminded?.[part.who], today, t) : null;
  return (
    <div className="ppl-first">
      <WhoMark contactId={part.contactId} name={part.name} />
      <a className="ppl-first__name" href={href} onClick={tap(onOpen)}>{part.name}</a>
      <p className="ppl-first__when" data-late={item.when === 'overdue' || undefined}>{[sideWord(side), dueText(item.date, today, t), asked].filter((x) => x !== null).join(' · ')}</p>
      <div className="ppl-first__sum"><AmountText minor={item.minor} currency={currency} size="l" neutral animate /></div>
      {account === undefined || account.lines.length === 0 ? null : (
        <LeafRows
          label={t('contacts.account')}
          rows={account.lines.slice(-LINES).toReversed().map((l, i) => ({
            id: `${l.date}-${i}`,
            title: statementLabel(l, t),
            meta: formatShortDate(l.date, today),
            amount: <AmountText minor={l.chargeMinor === 0 ? -l.paymentMinor : l.chargeMinor} currency={currency} neutral />,
          }))}
        />
      )}
      {/* Cobrar ya está en su fila: aquí va lo que se hace antes. */}
      {side === 'owe' ? (
        <Button variant="filled" icon={Wallet} onClick={() => go(part.contactId === null ? `personas/cobrar?deuda=${part.debtId}` : `personas/cobrar?persona=${part.contactId}&lado=owe`)}>{t('contacts.payTo', { name: part.name })}</Button>
      ) : contact === undefined ? null : (
        <Button variant="filled" icon={BellRing} onClick={() => remind({ id: contact.id, name: contact.name, phone: contact.phone, owedMinor: contact.owedMinor })}>{t('contacts.remind')}</Button>
      )}
    </div>
  );
}

function Next({ item, today }: { item: AgendaItem; today: string }) {
  const currency = useCurrency();
  const { open } = usePlace();
  const { href, onOpen } = open(pathOf(item));
  const [day, ...month] = formatShortDate(item.date, today).split(' ');
  return (
    <li>
      <a className="ui-state" href={href} onClick={tap(onOpen)}>
        <time dateTime={item.date} data-late={item.when === 'overdue' || undefined}><strong>{day}</strong> {month.join(' ')}</time>
        <span className="ppl-agenda__who">{item.part.name}<small>{sideWord(item.side)}</small></span>
        <AmountText minor={item.minor} currency={currency} neutral />
      </a>
    </li>
  );
}
