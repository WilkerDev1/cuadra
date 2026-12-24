// Con qué se pinta lo que encuentra Buscar: cada cosa, con las mismas piezas que en su pantalla.
import type { ReactNode } from 'react';
import { ArrowLeftRight, ArrowRight, Check, CopyPlus, HandCoins, Pencil, PiggyBank, Plus, Wallet, type LucideIcon } from 'lucide-react';
import type { Currency, EntityRef, Id } from '../../core';
import { useT } from '../../i18n';
import { AmountText, Button, cx, KindBadge, List, ListItem, PersonMark, SpaceMark, tintVars, TintMark, type AmountSize, type Tint } from '../../ui';
import { hashString } from '../../ui/domain/spaceTint';
import type { FoundHit, FoundKind } from '../data/search';
import { useRelations } from '../record/relations';
import { entityPath, type EntityKind } from '../registry/entities';
import { resolveTo } from '../registry/links';
import { thingMark } from '../registry/marks';
import type { RelatedItem } from '../registry/related';
import type { AppHit } from './palette';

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

const txKind = (hit: FoundHit) => (hit.amount?.tone === 'in' ? 'income' : hit.amount?.tone === 'out' ? 'expense' : 'transfer');

/** El distintivo de cada cosa: la inicial de una persona, el sentido de un movimiento, la tinta de lo demás. */
export function HitMark({ hit, large = false }: { hit: FoundHit; large?: boolean }) {
  if (hit.kind === 'contact') return <PersonMark id={hit.id} name={hit.title} {...(large ? { size: 'lg' } : {})} />;
  if (hit.kind === 'transaction') return <KindBadge kind={txKind(hit)} iconOnly size="mark" />;
  return <TintMark {...hit.mark} {...(large ? { size: '3.5rem' } : {})} />;
}

export function HitAmount({ hit, size = 'row' }: { hit: FoundHit; size?: AmountSize }) {
  if (hit.amount === null) return null;
  const { minor, currency, tone } = hit.amount;
  const signed = hit.kind === 'transaction' || (hit.kind === 'schedule' && tone !== 'neutral');
  return <AmountText minor={minor} currency={currency} size={size} voided={hit.state === 'voided'} {...(signed ? { kind: txKind(hit) } : {})} />;
}

/** La tinta de la pieza: la de la persona, la misma de su inicial, o la de la clase de cosa. */
export const hitTint = (hit: FoundHit): Tint => (hit.kind === 'contact' ? (((hashString(hit.id) % 8) + 1) as Tint) : hit.mark.tint);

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

export interface HitAction {
  id: 'collect' | 'pay' | 'charge' | 'record' | 'transfer' | 'edit' | 'duplicate' | 'post' | 'open' | 'put';
  icon: LucideIcon;
  /** Relativo al espacio. `post` solo va ahí si no se puede registrar de un toque. */
  to: string;
}

/** Lo que se hace con esa cosa sin abrirla. La primera es la que más se usa. Sin nada propio, tocarla la abre y basta. */
export function actionsFor(hit: FoundHit): HitAction[] {
  if (hit.state !== 'active') return [];
  const id = encodeURIComponent(hit.id);
  const settle = (whose: string): HitAction[] =>
    hit.side === null ? [] : [{ id: hit.side === 'owe' ? 'pay' : 'collect', icon: Wallet, to: `personas/cobrar?${whose}=${id}${whose === 'persona' ? `&lado=${hit.side}` : ''}` }];
  switch (hit.kind) {
    case 'contact':
      return [...settle('persona'), { id: 'charge', icon: HandCoins, to: `personas/fiar?persona=${id}` }];
    case 'debt':
      return settle('deuda');
    case 'invoice':
      return settle('factura');
    case 'account':
      return [{ id: 'record', icon: Plus, to: `nuevo?cuenta=${id}` }, { id: 'transfer', icon: ArrowLeftRight, to: `transferencia?cuenta=${id}` }];
    case 'transaction':
      return [{ id: 'edit', icon: Pencil, to: `nuevo?editar=${id}` }, { id: 'duplicate', icon: CopyPlus, to: `nuevo?desde=${id}` }];
    case 'schedule':
      return [{ id: 'post', icon: Check, to: `fijos/${id}` }, { id: 'open', icon: ArrowRight, to: `fijos/${id}` }];
    case 'goal':
      return [{ id: 'put', icon: PiggyBank, to: `apartados/${id}?mover=apartar` }];
    default:
      return [];
  }
}

export function HitActions({ hit, wsId, onGo, onPost }: { hit: FoundHit; wsId: Id; onGo: (to: string) => void; onPost: (scheduleId: Id) => void }) {
  const t = useT();
  const actions = actionsFor(hit);
  if (actions.length === 0) return null;
  return (
    <div className="search__do" role="group" aria-label={hit.title}>
      {actions.map((a, i) => (
        <Button key={a.id} icon={a.icon} variant={i === 0 && actions.length > 1 ? 'filled' : 'secondary'} onClick={() => (a.id === 'post' ? onPost(hit.id) : onGo(resolveTo('workspace', a.to, wsId)))}>
          {t(`common.search.do.${a.id}`)}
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
            meta={item.state ?? t(`common.entity.${item.kind}`)}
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
      <span className="search__card-count num">{total}</span>
    </div>
  );
}
