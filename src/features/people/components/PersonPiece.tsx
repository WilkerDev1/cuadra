// Alguien con sitio de sobra: cuánto falta, desde cuándo, su cuenta línea a línea y lo que se hace con ella.
import { useMoneyFormat, useCurrency, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import type { ContactSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, LeafRows, PersonMark, personTint, Piece } from '../../../ui';
import { dueText, positionOf, remindedText, statementLabel } from '../logic/people';
import { sideWord, usePlace, useRemind } from '../use';

/** Lo último de su cuenta: lo demás está en su ficha. */
const LINES = 4;

export function PersonPiece({ c, alone }: { c: ContactSummary; alone: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const remind = useRemind();
  const { go, open } = usePlace();
  const [reminded] = useWorkspaceSetting('contacts.reminded');
  const p = positionOf(c);
  const page = useCuadraQuery({ ...queryDefs.contactStatement(ws, c.id, p === null ? {} : { side: p.side }), enabled: alone && p !== null }).data;
  if (p === null) return null;
  const lines = page?.lines ?? [];
  const { href, onOpen } = open(`personas/${c.id}`);
  const due = dueText(c.nextDueDate, today, t);
  const asked = p.side === 'owed' ? remindedText(reminded?.[c.id], today, t) : null;
  const also = c.owedMinor > 0 && c.oweMinor > 0 ? t('contacts.also', { amount: money(c.oweMinor) }) : null;
  return (
    <Piece
      tint={personTint(c.id)}
      mark={<PersonMark id={c.id} name={c.name} />}
      name={c.name}
      href={href}
      onOpen={onOpen}
      amount={<AmountText minor={p.minor} currency={currency} size="m" neutral animate />}
      of={sideWord(p.side)}
      meta={[due, asked, also].filter((x) => x !== null)}
      warn={p.overdue}
      {...(!alone
        ? {}
        : {
            // Mientras llega, los renglones en blanco: la pieza no cambia de tamaño al llenarse.
            drawing: (
              <div className="ui-piece__page">
                <LeafRows
                  label={t('contacts.account')}
                  rows={lines.slice(-LINES).map((l, i) => ({
                    id: `${l.date}-${i}`,
                    title: statementLabel(l, t),
                    meta: formatShortDate(l.date, today),
                    amount: <AmountText minor={l.chargeMinor === 0 ? -l.paymentMinor : l.chargeMinor} currency={currency} neutral />,
                  }))}
                  blank={Math.max(3 - lines.length, 0)}
                />
              </div>
            ),
          })}
      actions={
        <>
          <Button size="sm" variant="secondary" aria-label={t(p.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: c.name })} onClick={() => go(`personas/cobrar?persona=${c.id}&lado=${p.side}`)}>
            {t(p.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
          </Button>
          {p.side === 'owed' && c.phone !== '' ? (
            <Button size="sm" variant="secondary" onClick={() => remind({ id: c.id, name: c.name, phone: c.phone, owedMinor: c.owedMinor })}>{t('contacts.remind.short')}</Button>
          ) : null}
        </>
      }
    />
  );
}
