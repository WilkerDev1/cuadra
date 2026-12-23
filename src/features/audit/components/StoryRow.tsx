// Una entrada del historial: de qué cosa va, qué se le hizo y, si cambió algo, el antes y el después. Toda la fila lleva a
// la cosa. Lo hecho de una vez es una sola fila que se despliega.
import { Undo2 } from 'lucide-react';
import { ChangeLines } from '../../../app/record/ChangeLines';
import { clockTime } from '../../../app/record/ChangeHistory';
import { useCurrency } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { AuditEntry } from '../../../core';
import { hasKey, useT } from '../../../i18n';
import { AmountText, Button, ListItem } from '../../../ui';
import { changeLines, entryAmount, entryName, entryParts, entryTarget, undoOf, type ChangeContext } from '../model';
import { says, type Story } from '../story';
import { EntryMark } from './EntryMark';

const MAX_LINES = 3;

export interface RowContext {
  ws: string;
  ctx: ChangeContext;
  accountName: (id: string | null) => string | null;
  undoing: string | null;
  onUndo: (entry: AuditEntry) => void;
}
type Place = 'first' | 'middle' | 'last' | 'only';

export function StoryRow({ story, place, part = false, row }: { story: Story; place: Place; part?: boolean; row: RowContext }) {
  const t = useT('auditlog');
  const go = useGo();
  const { head } = story;
  const { title, did } = entryParts(head, row.ctx);
  // De un cambio a varios, la frase ya dice cómo quedaron; qué tenía cada uno está en su ficha.
  // Lo que se puso de nuevo y ya está en la frase no se repite debajo.
  const lines = head.message.startsWith('audit.bulk.') ? [] : changeLines(head, row.ctx).filter((l) => l.old !== null || l.new === null || !says(title, l.new));
  const target = entryTarget(head, row.ws);
  const account = row.accountName(head.accountId);
  // Lo conciliado o cerrado de un cambio en bloque puede dejar de estarlo: ese sí se puede volver a intentar.
  const undo = undoOf(head);
  const canUndo = !part && undo !== null && (head.reverted === undefined || (head.reverted === 'part' && undo === 'bulk'));
  const meta = [
    did,
    story.times > 1 && /\.(edit|change)$/.test(head.message) ? t('times', { n: story.times }) : null,
    // La cuenta sobra si la frase ya la nombra.
    account === null || `${title} ${did ?? ''}`.includes(account) ? null : account,
    head.reverted === undefined ? null : t(head.reverted === 'all' ? 'undone' : 'undone.part'),
  ].filter((x) => x !== null);
  return (
    <ListItem
      rowId={story.key}
      place={place}
      {...(part ? { className: 'aud-part', lead: <span className="aud-mark" /> } : { lead: <EntryMark entry={head} name={title} /> })}
      title={title}
      wrap
      {...(meta.length === 0 ? {} : { meta: meta.join(' · ') })}
      {...(lines.length === 0 ? {} : { extra: <ChangeLines lines={lines} max={MAX_LINES} /> })}
      {...(lines.some((l) => l.path === 'amount_minor') ? {} : { trailing: <Amount entry={head} /> })}
      {...(part ? {} : { trailingMeta: <time dateTime={head.at}>{clockTime(head.at)}</time> })}
      {...(target === null ? {} : { href: hrefOf(target), onOpen: () => go(target) })}
      {...(!canUndo
        ? {}
        : {
            stacked: true,
            control: (
              <Button size="sm" variant="secondary" icon={Undo2} loading={row.undoing === head.id} onClick={() => row.onUndo(head)}>
                {t('undo')}
              </Button>
            ),
          })}
    />
  );
}

/** «Se crearon 6 fijos», y debajo cuáles. */
export function BundleRow({ story, place, open, onToggle, row }: { story: Story; place: Place; open: boolean; onToggle: (key: string) => void; row: RowContext }) {
  const t = useT('auditlog');
  const { head, parts } = story;
  const key = `many.${head.message.slice('audit.'.length)}`;
  // Seis abonos a la misma deuda la nombran una vez.
  const names = [...new Set(parts.map((p) => entryName(p.head) ?? entryParts(p.head, row.ctx).title))];
  const [a = '', b = ''] = names;
  return (
    <ListItem
      rowId={story.key}
      place={place}
      lead={<EntryMark entry={head} name={a} />}
      title={t(hasKey(`auditlog.${key}`) ? key : 'many', { n: parts.length })}
      wrap
      meta={names.length === 1 ? a : names.length === 2 ? t('both', { a, b }) : t('andMore', { names: `${a}, ${b}`, n: names.length - 2 })}
      trailingMeta={<time dateTime={head.at}>{clockTime(head.at)}</time>}
      expanded={open}
      onOpen={() => onToggle(story.key)}
    />
  );
}

/** Lo que ya no cuenta sale tachado, también un borrador que se tiró. */
const GONE: ReadonlySet<AuditEntry['action']> = new Set(['void', 'batch_void', 'discard']);

function Amount({ entry }: { entry: AuditEntry }) {
  const currency = useCurrency();
  const amount = entryAmount(entry);
  if (amount === null) return null;
  // Con su color y su signo solo si es dinero que se movió: el monto de un fijo o de una deuda es un dato.
  const moved = ['transaction', 'transfer', 'split', 'batch'].includes(entry.entityType) && amount.kind !== undefined;
  return <AmountText minor={amount.minor} currency={currency} size="row" {...(moved ? { kind: amount.kind! } : { neutral: true })} voided={GONE.has(entry.action)} />;
}
