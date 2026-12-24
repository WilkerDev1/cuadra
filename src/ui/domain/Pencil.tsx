// Lo que todavía no está en el libro: la misma fila que quedará en él, a lápiz. El distintivo va solo en su contorno y el
// renglón, punteado; al pasar a tinta se rellena y la raya se vuelve continua. No sabe de propuestas ni de quién las hizo.
import type { ReactNode, Ref } from 'react';
import { CircleAlert, Pencil as PencilIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../lib';

/** `draft`: a lápiz. `ink`: ya está en el libro. `undone`: estuvo y se deshizo, así que va tachado. */
export type PencilState = 'draft' | 'ink' | 'undone';

export interface PencilCardProps {
  state?: PencilState;
  /** Acaba de pasar a tinta delante de la persona. */
  play?: boolean;
  /** Lo que conviene mirar antes de decidir. Va arriba. */
  notices?: readonly ReactNode[];
  /** El botón que dice lo que hace. */
  action?: ReactNode;
  /** Lo callado, en su misma línea: Descartar. */
  quiet?: ReactNode;
  /** Nombre de la tarjeta para un lector de pantalla. */
  label: string;
  busy?: boolean;
  /** Con muchos renglones, lo que se puede hacer va arriba: abajo no se vería. */
  top?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLElement> | undefined;
}

export function PencilCard({ state = 'draft', play = false, notices = [], action, quiet, label, busy = false, top = false, children, ref }: PencilCardProps) {
  const actions =
    action === undefined && quiet === undefined ? null : (
      <div className="ui-pencil__do">
        {quiet === undefined ? null : <div className="ui-pencil__quiet">{quiet}</div>}
        {action}
      </div>
    );
  return (
    <article ref={ref} className="ui-pencil" data-state={state} data-play={play || undefined} aria-label={label} aria-busy={busy || undefined}>
      {notices.length === 0 ? null : (
        <ul className="ui-pencil__notices">
          {notices.map((n, i) => (
            <li key={i}>
              <CircleAlert aria-hidden="true" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}
      {top ? actions : null}
      {children}
      {top ? null : actions}
    </article>
  );
}

/** Antes y después de un dato que no es la cifra. Sin `old`, es nuevo. */
export interface PencilChange {
  key: string;
  label: ReactNode;
  old: string | null;
  now: string | null;
}

export interface PencilEntryProps {
  mark: ReactNode;
  title: ReactNode;
  /** Cómo se llamaba, si eso es lo que cambia. */
  was?: ReactNode;
  meta?: ReactNode;
  /** `<AmountText size="l">`, o el dato nuevo si no es de dinero. */
  figure?: ReactNode;
  /** Lo que decía: `<AmountText size="m" voided>`, o el dato viejo. */
  figureWas?: ReactNode;
  /** Se anula: el nombre va tachado. */
  struck?: boolean;
  /** Las partes de una compra, cada una con su monto. */
  parts?: readonly { key: string; mark?: ReactNode; label: ReactNode; amount: ReactNode }[];
  changes?: readonly PencilChange[];
  /** Por qué, dicho por quien lo propone. */
  quote?: string | null;
  /** `<PencilOpen>`: tocarla en cualquier parte la abre para cambiarla. */
  open?: ReactNode;
}

export interface PencilOpenProps {
  href: string;
  /** «Cambiar Botellones de agua». */
  label: string;
  onOpen: () => void;
}

/** El lápiz de la esquina. El enlace cubre la cosa entera, como el de una fila; con Ctrl se abre aparte. */
export function PencilOpen({ href, label, onOpen }: PencilOpenProps) {
  return (
    <a
      className="ui-pencil__open"
      href={href}
      aria-label={label}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <PencilIcon aria-hidden="true" />
    </a>
  );
}

function Title({ was, struck, children }: { was: ReactNode; struck: boolean; children: ReactNode }) {
  return (
    <h3 className={cx('ui-pencil__title', struck && 'ui-pencil__title--struck')}>
      {was === undefined ? null : <><del>{was}</del> </>}
      {children}
    </h3>
  );
}

function Changes({ list }: { list: readonly PencilChange[] }) {
  const t = useT();
  if (list.length === 0) return null;
  return (
    <dl className="ui-pencil__changes">
      {list.map((c) => (
        <div key={c.key}>
          <dt>{c.label}</dt>
          <dd>
            {c.old === null ? null : <del>{c.old}</del>}
            {c.now === null ? <span className="ui-pencil__none">{t('ui.pencil.none')}</span> : <ins>{c.now}</ins>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Una sola cosa, entera: qué es, cuánto y, si algo cambia, lo que decía tachado. */
export function PencilEntry({ mark, title, was, meta, figure, figureWas, struck = false, parts = [], changes = [], quote = null, open }: PencilEntryProps) {
  return (
    <div className="ui-pencil__entry">
      <span className="ui-pencil__mark">{mark}</span>
      <div className="ui-pencil__name">
        <Title was={was} struck={struck}>{title}</Title>
        {meta === undefined ? null : <p className="ui-pencil__meta">{meta}</p>}
      </div>
      {figure === undefined ? null : (
        <div className="ui-pencil__figure">
          {figureWas === undefined ? null : <del>{figureWas}</del>}
          {figure}
        </div>
      )}
      {parts.length === 0 ? null : (
        <ul className="ui-pencil__parts">
          {parts.map((p) => (
            <li key={p.key}>
              {p.mark}
              <span className="ui-pencil__part">{p.label}</span>
              {p.amount}
            </li>
          ))}
        </ul>
      )}
      <Changes list={changes} />
      {quote === null ? null : <p className="ui-pencil__quote">«{quote}»</p>}
      {open}
    </div>
  );
}

export interface PencilRowProps {
  mark: ReactNode;
  title: ReactNode;
  was?: ReactNode;
  meta?: ReactNode;
  /** `<AmountText size="m">`. */
  amount?: ReactNode;
  amountWas?: ReactNode;
  struck?: boolean;
  changes?: readonly PencilChange[];
}

/** Una entre varias, o la que ya pasó a tinta. */
export function PencilRow({ mark, title, was, meta, amount, amountWas, struck = false, changes = [] }: PencilRowProps) {
  return (
    <div className="ui-pencil__row">
      <span className="ui-pencil__mark">{mark}</span>
      <div className="ui-pencil__name">
        <Title was={was} struck={struck}>{title}</Title>
        {meta === undefined ? null : <p className="ui-pencil__meta">{meta}</p>}
        <Changes list={changes} />
      </div>
      {amount === undefined ? null : (
        <div className="ui-pencil__amount">
          {amountWas === undefined ? null : <del>{amountWas}</del>}
          {amount}
        </div>
      )}
    </div>
  );
}

/** Varias, un renglón cada una. Si se pueden cambiar, arriba va cuántas son con su lápiz (`PencilOpen`). */
export function PencilRows({ children, title, open }: { children: ReactNode; title?: ReactNode; open?: ReactNode }) {
  const rows = <div className="ui-pencil__rows">{children}</div>;
  if (open === undefined) return rows;
  return (
    <div className="ui-pencil__set">
      <div className="ui-pencil__head">
        <h3 className="ui-pencil__title">{title}</h3>
        {open}
      </div>
      {rows}
    </div>
  );
}
