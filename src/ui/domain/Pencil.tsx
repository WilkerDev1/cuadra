// Lo que todavía no está en el libro: la misma fila que quedará en él, a lápiz. El distintivo va solo en su contorno y el
// renglón, punteado; al pasar a tinta se rellena y la raya se vuelve continua. No sabe de propuestas ni de quién las hizo.
import type { ReactNode, Ref } from 'react';
import { CircleAlert } from 'lucide-react';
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
  /** Los callados: Cambiar, Descartar. */
  quiet?: ReactNode;
  /** Nombre de la tarjeta para un lector de pantalla. */
  label: string;
  busy?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLElement> | undefined;
}

export function PencilCard({ state = 'draft', play = false, notices = [], action, quiet, label, busy = false, children, ref }: PencilCardProps) {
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
      {children}
      {action === undefined && quiet === undefined ? null : (
        <div className="ui-pencil__do">
          {action}
          {quiet === undefined ? null : <div className="ui-pencil__quiet">{quiet}</div>}
        </div>
      )}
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
export function PencilEntry({ mark, title, was, meta, figure, figureWas, struck = false, parts = [], changes = [], quote = null }: PencilEntryProps) {
  return (
    <div className="ui-pencil__entry">
      <div className="ui-pencil__who">
        <span className="ui-pencil__mark">{mark}</span>
        <div className="ui-pencil__name">
          <Title was={was} struck={struck}>{title}</Title>
          {meta === undefined ? null : <p className="ui-pencil__meta">{meta}</p>}
        </div>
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

/** Varias, un renglón cada una. */
export function PencilRows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="ui-pencil__rows" role={label === undefined ? undefined : 'group'} aria-label={label}>
      {children}
    </div>
  );
}
