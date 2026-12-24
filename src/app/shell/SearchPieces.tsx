// Con qué se pinta lo que encuentra Buscar: cada cosa, con las mismas piezas que en su pantalla.
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Currency, EntityRef, Id } from '../../core';
import { useT } from '../../i18n';
import { formatCount } from '../../i18n/format';
import { AmountText, Button, cx, KindBadge, List, ListItem, PersonMark, personTint, SpaceMark, tintVars, TintMark, type AmountSize, type Tint } from '../../ui';
import { dueNow } from '../data/answers';
import { FixedAmount } from '../data/FixedAmount';
import { queryDefs, UPCOMING_TABLES } from '../data/queryDefs';
import type { FoundHit, FoundKind } from '../data/search';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useRelations } from '../record/relations';
import { verbsOf } from '../record/verbs';
import { entityPath, type EntityKind } from '../registry/entities';
import { thingMark } from '../registry/marks';
import { relatedMeta, type RelatedItem } from '../registry/related';
import { useToday } from '../state/day';
import type { AppHit } from './palette';
import { actionsFor, type HitAction } from './searchActions';

type T = ReturnType<typeof useT>;

/** El nombre con lo que coincide subrayado con el resaltador. */
export function Marked({ text, marks }: { text: string; marks: ReadonlyArray<readonly [start: number, end: number]> }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of marks) {
    out.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  return (
    <>
      {out}
      {text.slice(at)}
    </>
  );
}

/** El distintivo de cada cosa: la inicial de una persona, el sentido de un movimiento, la tinta de lo demás. */
export function HitMark({ hit, large = false }: { hit: FoundHit; large?: boolean }) {
  if (hit.kind === 'contact') return <PersonMark id={hit.id} name={hit.title} {...(large ? { size: 'lg' } : {})} />;
  if (hit.kind === 'transaction') return <KindBadge kind={hit.txKind ?? 'transfer'} iconOnly size="mark" />;
  return <TintMark {...hit.mark} {...(large ? { size: '3.5rem' } : {})} />;
}

export function HitAmount({ hit, size = 'row' }: { hit: FoundHit; size?: AmountSize }) {
  if (hit.amount === null) return null;
  const { minor, currency } = hit.amount;
  // Un fijo se dice como en Por venir, con su «aprox.» si cambia cada vez.
  if (hit.kind === 'schedule' && hit.txKind !== null && hit.txKind !== 'opening') return <FixedAmount minor={minor} kind={hit.txKind} estimate={hit.estimate} size={size} />;
  // Un saldo inicial no entró ni salió: va sin color, con su signo, como en Movimientos.
  const tone = hit.kind !== 'transaction' || hit.txKind === null ? {} : hit.txKind === 'opening' ? { neutral: true } : { kind: hit.txKind };
  return <AmountText minor={minor} currency={currency} size={size} voided={hit.state === 'voided'} {...tone} />;
}

/** La tinta de la pieza: la de la persona, la misma de su inicial, o la de la clase de cosa. */
export const hitTint = (hit: FoundHit): Tint => (hit.kind === 'contact' ? personTint(hit.id) : hit.mark.tint);

/** La segunda línea sin lo que la fila ya dice: «Anulado», con su marca; «Persona», en su grupo; «Efectivo» bajo «Efectivo». */
export function aboutHit(hit: FoundHit, t: T): string | null {
  if (hit.about === null) return null;
  const said = [hit.title, t('search.person.other'), ...(hit.state === 'voided' ? [t('search.voided'), t('invoices.state.voided')] : [])];
  return hit.about.split(', ').filter((part) => !said.includes(part)).join(', ') || null;
}

export function HitRow({ hit, wrap }: { hit: FoundHit; wrap: boolean }) {
  const t = useT();
  const about = aboutHit(hit, t);
  return (
    <ListItem
      lead={<HitMark hit={hit} />}
      title={<Marked text={hit.title} marks={hit.marks} />}
      {...(about === null ? {} : { meta: about })}
      {...(hit.amount === null ? {} : { trailing: <HitAmount hit={hit} /> })}
      voided={hit.state === 'voided'}
      muted={hit.state === 'archived'}
      wrap={wrap}
    />
  );
}

/** Lo de la app pesa menos: icono sin tinta. Lo que solo coincide por otra palabra dice por cuál. */
export function AppRow({ app, keys, wrap }: { app: AppHit; keys: boolean; wrap: boolean }) {
  const t = useT();
  const { item, marks, via } = app;
  const meta = via === null ? item.where : [item.where, t('common.search.via', { word: via })].filter(Boolean).join(', ');
  return (
    <ListItem
      lead={item.space === undefined ? <SearchIcon icon={item.icon} /> : <SpaceMark {...item.space} />}
      title={<Marked text={item.label} marks={marks} />}
      {...(meta === undefined || meta === '' ? {} : { meta })}
      {...(item.amount !== undefined ? { trailing: <AmountText {...item.amount} /> } : keys && item.keys !== undefined ? { trailing: <kbd aria-hidden="true">{item.keys}</kbd> } : {})}
      wrap={wrap}
    />
  );
}

/** Un icono en el hueco de los distintivos, para que los nombres sigan en columna. */
export function SearchIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="search__icon" aria-hidden="true">
      <Icon />
    </span>
  );
}

/** Lo que más se mueve, en ancho o sin nada abierto antes: la cosa, su nombre y su cifra. */
export function HitTile({ hit }: { hit: FoundHit }) {
  return (
    <span className="search__tile" style={tintVars(hitTint(hit))}>
      <HitMark hit={hit} />
      <span className="search__tile-name">{hit.title}</span>
      {hit.kind === 'contact' && hit.amount !== null && hit.about !== null ? <span className="search__tile-about truncate">{hit.about}</span> : null}
      <HitAmount hit={hit} />
    </span>
  );
}

/** Lo mismo en una tira, en el teléfono: la cara y el nombre de pila. */
export function HitFace({ hit }: { hit: FoundHit }) {
  return (
    <span className="search__face">
      <HitMark hit={hit} large />
      <span className="search__face-name">{shortName(hit.title)}</span>
    </span>
  );
}

/** «Julio, el del taller» → «Julio». */
export const shortName = (name: string): string => name.split(/[,(]/)[0]!.trim() || name;

const ACTION_TINT = { in: 1, out: 6, neutral: 3 } as const satisfies Record<string, Tint>;

/** Una acción para empezar, en un libro sin nada. */
export function AppTile({ app }: { app: AppHit }) {
  return (
    <span className="search__tile" style={tintVars(ACTION_TINT[app.item.tone ?? 'neutral'])}>
      <TintMark icon={app.item.icon} tint={ACTION_TINT[app.item.tone ?? 'neutral']} />
      <span className="search__tile-name">{app.item.label}</span>
    </span>
  );
}

// ── La pieza de una cosa ──────────────────────────────────────────────────────

interface ActionsProps {
  hit: FoundHit;
  wsId: Id;
  onGo: (to: string) => void;
  onPost: (scheduleId: Id) => void;
}

export function HitActions(props: ActionsProps) {
  const { hit, wsId } = props;
  if (hit.state !== 'active') return null;
  // Lo que pide preguntar al libro pregunta aparte; mientras llega guarda el sitio.
  if (hit.kind === 'transaction') return <MovementActions key={hit.id} {...props} />;
  if (hit.kind === 'schedule') return <ScheduleActions key={hit.id} {...props} />;
  if (hit.kind === 'account' && hit.accountType === 'card') return <CardActions key={hit.id} {...props} />;
  return <Buttons {...props} actions={actionsFor(hit, wsId)} />;
}

const waiting = <div className="search__do search__do--wait" />;

/** Editar y duplicar, con las mismas reglas que en su ficha: ni en un saldo inicial ni en un periodo cerrado. */
function MovementActions(props: ActionsProps) {
  const { hit, wsId } = props;
  const { related, locks, ready } = useRelations({ type: 'movement', id: hit.id });
  if (!ready || hit.txKind === null) return waiting;
  return <Buttons {...props} actions={actionsFor(hit, wsId, { verbs: verbsOf({ kind: hit.txKind, status: 'active' }, related, locks) })} />;
}

function ScheduleActions(props: ActionsProps) {
  const { hit, wsId } = props;
  const today = useToday();
  const due = useCuadraQuery({ key: ['search.due', wsId, hit.id, today], tables: UPCOMING_TABLES, fn: (c) => dueNow(c, wsId, hit.id, today) });
  if (due.isPending) return waiting;
  return <Buttons {...props} actions={actionsFor(hit, wsId, { due: (due.data ?? null) !== null })} />;
}

/** «Pagar» con lo que falta del corte, como en su ficha; sin corte puesto, con todo lo que debe. */
function CardActions(props: ActionsProps) {
  const { hit, wsId } = props;
  const card = useCuadraQuery(queryDefs.card(wsId, hit.id));
  if (card.isPending) return waiting;
  const owed = card.data?.bill?.leftMinor ?? Math.max(0, -(hit.amount?.minor ?? 0));
  return <Buttons {...props} actions={actionsFor(hit, wsId, { owed })} />;
}

function Buttons({ hit, actions, onGo, onPost }: ActionsProps & { actions: readonly HitAction[] }) {
  const t = useT();
  if (actions.length === 0) return null;
  return (
    <div className="search__do" role="group" aria-label={hit.title}>
      {actions.map((a, i) => (
        <Button key={a.id} icon={a.icon} variant={i === 0 && actions.length > 1 ? 'filled' : 'secondary'} onClick={() => (a.id === 'post' ? onPost(hit.id) : onGo(a.to))}>
          {t(a.label)}
        </Button>
      ))}
    </div>
  );
}

/** Lo que se ve de una cosa: quién es y qué pasa. */
export function HitFacts({ hit }: { hit: FoundHit }) {
  const t = useT();
  const about = aboutHit(hit, t);
  return (
    <>
      <HitMark hit={hit} large />
      <span className="search__card-text">
        <span className="search__card-name">
          <Marked text={hit.title} marks={hit.marks} />
        </span>
        {hit.state === 'voided' ? <span className="ui-row__void">{t('ui.kind.voided')}</span> : null}
        {about === null ? null : <span className="search__card-about">{about}</span>}
      </span>
    </>
  );
}

const REF: Partial<Record<FoundKind, EntityRef['type']>> = { transaction: 'movement', contact: 'contact', debt: 'debt', invoice: 'invoice', schedule: 'schedule', goal: 'goal', reconciliation: 'statement' };
const MARK: Partial<Record<EntityKind, string>> = { reconciliation: 'statement', count: 'cash_count' };
const RELATED_MAX = 4;
/** De dónde vino o qué lo cierra no ayuda a reconocerlo: eso está en su ficha. */
const PAPERWORK: readonly EntityKind[] = ['batch', 'closing', 'reconciliation'];

function RelatedMark({ item }: { item: RelatedItem }) {
  if (item.kind === 'contact') return <PersonMark id={item.id} name={item.label} />;
  if (item.kind === 'transaction') return <KindBadge kind={(item.amountMinor ?? 0) < 0 ? 'expense' : 'income'} iconOnly size="mark" />;
  return <TintMark {...thingMark(MARK[item.kind] ?? item.kind)} />;
}

/** Lo que tiene alrededor la cosa marcada, sin lo que ya está en la lista de al lado. */
export function HitRelated({ hit, wsId, currency, listed, onGo }: { hit: FoundHit; wsId: Id; currency: Currency; listed: ReadonlySet<string>; onGo: (to: string) => void }) {
  const type = REF[hit.kind];
  if (type === undefined) return null;
  return <RelatedList refTo={{ type, id: hit.id } as EntityRef} {...{ wsId, currency, listed, onGo }} />;
}

function RelatedList({ refTo, wsId, currency, listed, onGo }: { refTo: EntityRef; wsId: Id; currency: Currency; listed: ReadonlySet<string>; onGo: (to: string) => void }) {
  const t = useT();
  const items = useRelations(refTo).items.filter((i) => !PAPERWORK.includes(i.kind) && !listed.has(`${i.kind}:${i.id}`) && entityPath(wsId, i.kind, i.id) !== null).slice(0, RELATED_MAX);
  if (items.length === 0) return null;
  return (
    <section className="search__related">
      <h3>{t('common.related.title')}</h3>
      <List label={t('common.related.title')}>
        {items.map((item) => (
          <ListItem
            key={`${item.kind}:${item.id}`}
            lead={<RelatedMark item={item} />}
            title={item.label}
            meta={relatedMeta(item, t)}
            {...(item.amountMinor === undefined ? {} : { trailing: <AmountText minor={Math.abs(item.amountMinor)} currency={currency} {...(item.kind === 'transaction' ? { kind: item.amountMinor < 0 ? 'expense' : 'income' } : {})} /> })}
            onOpen={() => onGo(entityPath(wsId, item.kind, item.id)!)}
          />
        ))}
      </List>
    </section>
  );
}

/** De color, las personas y lo que tiene una cifra propia. Un movimiento ya lleva su color en el monto. */
const tinted = (hit: FoundHit): boolean => hit.kind === 'contact' || (hit.amount !== null && hit.kind !== 'transaction');

/** En ancho, al lado de la lista: lo que está marcado, sin abrirlo. Qué es, cuánto y qué se hace; debajo, sus datos dibujados, que llegan los últimos. */
export function HitCard({ hit, actions, children }: { hit: FoundHit; actions: ReactNode; children?: ReactNode }) {
  return (
    <div className={cx('search__card', !tinted(hit) && 'search__card--plain')} style={tintVars(hitTint(hit))}>
      <div className="search__card-head">
        <HitFacts hit={hit} />
      </div>
      <HitAmount hit={hit} size="l" />
      {actions}
      {children}
    </div>
  );
}

/** La ficha de lo que no es del libro: una acción, una pantalla, un ajuste, un espacio. */
export function AppCard({ app, keys }: { app: AppHit; keys: boolean }) {
  const { item, marks } = app;
  const tint = item.tone === undefined ? undefined : ACTION_TINT[item.tone];
  return (
    <div className={cx('search__card', tint === undefined && 'search__card--plain')} {...(tint === undefined ? {} : { style: tintVars(tint) })}>
      <div className="search__card-head">
        {item.space !== undefined ? <SpaceMark {...item.space} /> : tint !== undefined ? <TintMark icon={item.icon} tint={tint} size="3.5rem" /> : <SearchIcon icon={item.icon} />}
        <span className="search__card-text">
          <span className="search__card-name">
            <Marked text={item.label} marks={marks} />
          </span>
          {item.where === undefined ? null : <span className="search__card-about">{item.where}</span>}
        </span>
      </div>
      {item.amount === undefined ? null : <AmountText {...item.amount} size="l" />}
      {keys && item.keys !== undefined ? <kbd aria-hidden="true">{item.keys}</kbd> : null}
    </div>
  );
}

/** «Ver los 352»: cuántos son y de qué. */
export function KindCard({ kind, total }: { kind: FoundKind; total: number }) {
  const t = useT();
  const mark = thingMark(MARK[kind as EntityKind] ?? (kind === 'category' ? 'option' : kind === 'report' ? 'view' : kind));
  return (
    <div className="search__card" style={tintVars(mark.tint)}>
      <div className="search__card-head">
        <TintMark {...mark} size="3.5rem" />
        <span className="search__card-name">{t(`common.search.kind.${kind}`)}</span>
      </div>
      <span className="search__card-count num">{formatCount(total)}</span>
    </div>
  );
}
