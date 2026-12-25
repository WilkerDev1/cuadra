// Una entrada del historial: de qué cosa va, qué se le hizo y, si cambió algo, el antes y el después. Toda la fila lleva a
// la cosa. Lo hecho de una vez es una sola fila que se despliega.
import { Undo2 } from 'lucide-react';
import { ChangeLines } from '../../../app/record/ChangeLines';
import { clockTime } from '../../../app/record/ChangeHistory';
import { useCurrency } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { AuditEntry } from '../../../core';
import { hasKey, useT } from '../../../i18n';
import { AmountText, Button, ListItem } from '../../../ui';
import { entryAmount, entryName, entryParts, entryTarget, filedText, movedMoney, newsLines, withWhom, WHOLE_GROUP, type ChangeContext } from '../model';
import { alike, undoOffer, type Story, type UndoOffer } from '../story';
import { EntryMark } from './EntryMark';

const MAX_LINES = 3;

export interface RowContext {
  ws: string;
  ctx: ChangeContext;
  accountName: (id: string | null) => string | null;
  /** La que se está deshaciendo. */
  undoing: string | null;
  onUndo: (story: Story) => void;
}
type Place = 'first' | 'middle' | 'last' | 'only';

export function StoryRow({ story, place, part = false, said = false, row }: { story: Story; place: Place; part?: boolean; said?: boolean; row: RowContext }) {
  const t = useT('auditlog');
  const go = useGo();
  const { head } = story;
  const parts = entryParts(head, row.ctx);
  // «Se anotó el n.º 12 con su factura»: el papel va en la frase, no en otro renglón.
  const paper = story.paper === undefined ? '' : ` ${t(`paper.${story.paper.what}`, { n: story.paper.n })}`;
  const { title, did } = parts.did === null ? { title: `${parts.title}${paper}`, did: null } : { title: parts.title, did: `${parts.did}${paper}` };
  // De un cambio a varios, la frase ya dice cómo quedaron; qué tenía cada uno está en su ficha.
  const lines = head.message.startsWith('audit.bulk.') ? [] : newsLines(head, row.ctx);
  const target = entryTarget(head, row.ws);
  const account = row.accountName(head.accountId);
  const offer = useUndoOffer(part ? null : story, row.ws);
  const filed = useFiled(offer, part ? null : story, row.ws);
  const meta = [
    // Desplegada, la frase es la misma que la de arriba: solo se dice si trae su número.
    said && did !== null && !/\d/.test(did) ? null : did,
    story.times > 1 && /\.(edit|change)$/.test(head.message) ? t('times', { n: story.times }) : null,
    // La cuenta sobra si la frase ya la nombra.
    account === null || `${title} ${did ?? ''}`.includes(account) ? null : account,
    // De sus partes ya lo dice la de arriba.
    ...(part ? [] : [withWhom(head, row.ctx.t), undoneText(head, t)]),
  ].filter((x) => x !== null);
  return (
    <ListItem
      rowId={story.key}
      place={place}
      {...(part ? { className: 'aud-part', lead: <span className="aud-mark" /> } : { lead: <EntryMark entry={head} name={title} /> })}
      title={title}
      wrap
      {...metaOf(meta.join(' · '), offer, filed, t)}
      {...(lines.length === 0 ? {} : { extra: <ChangeLines lines={lines} max={MAX_LINES} /> })}
      {...(lines.some((l) => l.path === 'amount_minor') ? {} : { trailing: <Amount entry={head} /> })}
      {...(part ? {} : { trailingMeta: <time dateTime={head.at}>{clockTime(head.at)}</time> })}
      {...(target === null ? {} : { href: hrefOf(target), onOpen: () => go(target) })}
      {...undoControl(offer, story, row, t)}
    />
  );
}

const undoneText = (e: AuditEntry, t: ReturnType<typeof useT>): string | null => (e.reverted === undefined ? null : t(e.reverted === 'all' ? 'undone' : 'undone.part'));

/** El grupo entero se lee aparte: solo quien usa un asistente tiene grupos. null: una parte de otra fila, sin botón. */
function useUndoOffer(story: Story | null, ws: string): UndoOffer | null {
  const group = story?.head.group;
  const whole = useCuadraQuery({ ...queryDefs.audit(ws, { group: group ?? '', limit: WHOLE_GROUP }), enabled: group !== undefined }).data?.items;
  return story === null ? null : undoOffer(story, whole);
}

/** Lo que ya se presentó con lo del grupo se avisa antes de deshacerlo. */
function useFiled(offer: UndoOffer | null, story: Story | null, ws: string): string | null {
  const group = story?.head.group;
  const filed = useCuadraQuery({ ...queryDefs.undoOutlook(ws, group ?? ''), enabled: offer?.how === 'group' }).data?.filed;
  return filed === undefined ? null : filedText(filed);
}

function undoControl(offer: UndoOffer | null, story: Story, row: RowContext, t: ReturnType<typeof useT>) {
  if (offer === null || offer.how === null) return {};
  return {
    stacked: true,
    control: (
      <Button size="sm" variant="secondary" icon={Undo2} loading={row.undoing === story.key} onClick={() => row.onUndo(story)}>
        {offer.how === 'group' && offer.all !== null ? t('undo.all', { n: offer.all }) : t('undo')}
      </Button>
    ),
  };
}

/** La segunda línea y, debajo, por qué un grupo no tiene botón o qué hay que saber antes de usarlo. */
function metaOf(facts: string, offer: UndoOffer | null, filed: string | null, t: ReturnType<typeof useT>) {
  const note = offer !== null && offer.how === null ? t(`undo.why.${offer.why}`) : filed === null ? null : t('undo.filed', { what: filed });
  if (note === null) return facts === '' ? {} : { meta: facts };
  return {
    meta: (
      <>
        {facts}
        <span className="aud-why">{note}</span>
      </>
    ),
  };
}

/** «Se crearon 6 fijos», y debajo cuáles. */
export function BundleRow({ story, place, open, onToggle, row }: { story: Story; place: Place; open: boolean; onToggle: (key: string) => void; row: RowContext }) {
  const t = useT('auditlog');
  const { head, parts } = story;
  const key = head.undoes !== undefined ? 'many.undone' : alike(story) ? `many.${head.message.slice('audit.'.length)}` : 'many';
  // Seis abonos a la misma deuda la nombran una vez.
  const names = [...new Set(parts.map((p) => entryName(p.head) ?? entryParts(p.head, row.ctx).title))];
  const [a = '', b = ''] = names;
  const offer = useUndoOffer(story, row.ws);
  const filed = useFiled(offer, story, row.ws);
  return (
    <ListItem
      rowId={story.key}
      place={place}
      lead={<EntryMark entry={head} name={a} />}
      title={t(hasKey(`auditlog.${key}`) ? key : 'many', { n: parts.length })}
      wrap
      {...metaOf(
        [names.length === 1 ? a : names.length === 2 ? t('both', { a, b }) : t('andMore', { names: `${a}, ${b}`, n: names.length - 2 }), withWhom(head, row.ctx.t), undoneText(head, t)].filter((x) => x !== null).join(' · '),
        offer,
        filed,
        t,
      )}
      trailingMeta={<time dateTime={head.at}>{clockTime(head.at)}</time>}
      expanded={open}
      onOpen={() => onToggle(story.key)}
      {...undoControl(offer, story, row, t)}
    />
  );
}

/** Lo que ya no cuenta sale tachado, también un borrador que se tiró. */
const GONE: ReadonlySet<AuditEntry['action']> = new Set(['void', 'batch_void', 'discard']);

function Amount({ entry }: { entry: AuditEntry }) {
  const currency = useCurrency();
  const amount = entryAmount(entry);
  if (amount === null) return null;
  const moved = movedMoney(entry) && amount.kind !== undefined;
  return <AmountText minor={amount.minor} currency={currency} size="row" {...(moved ? { kind: amount.kind! } : { neutral: true })} voided={GONE.has(entry.action)} />;
}
