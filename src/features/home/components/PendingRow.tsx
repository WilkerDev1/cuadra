// Una cosa pendiente: de quién o de qué es, desde cuándo, cuánto, y su siguiente paso. La misma fila en Inicio y en Pendientes.
import { usePost } from '../../../app/data/answers';
import type { AttentionLine } from '../../../app/data/attention';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useCurrency } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { OccurrenceRef } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, DoneMark, ListItem, type ButtonProps } from '../../../ui';
import { LaterMenu } from './LaterMenu';
import { PendingIcon, PendingMark } from './PendingMark';

export interface PendingProps {
  line: AttentionLine;
  /** Lo que se puede anotar tal cual de esta línea. `null`: aún no se sabe. */
  dates: readonly OccurrenceRef[] | null;
  /** Se acaba de resolver: se queda un instante, hecha, antes de irse. */
  done?: boolean;
}

export interface PendingRowProps extends PendingProps {
  /** Dentro del grupo «Hoy» no hace falta repetirlo. */
  dated?: boolean;
  /** Con «Más acciones» (la pantalla de Pendientes; en la tarjeta de Inicio no). */
  menu?: boolean;
}

/** ¿Lleva botón? Si su paso es lo mismo que tocar la fila, no: la palabra va dentro de ella. */
export function hasButton({ line: { step }, dates }: PendingProps): boolean {
  return step.does === 'form' || (step.does === 'post' && (dates === null || dates.length === 1));
}

/** «Pagado» anota aquí mismo; «Cobrar» abre el cobro con todo puesto. */
export function StepButton({ line, dates, ...look }: PendingProps & Pick<ButtonProps, 'size' | 'variant' | 'className'>) {
  const go = useGo();
  const post = usePost();
  const { step } = line;
  const answer = () => (step.does === 'post' && dates?.[0] !== undefined ? post.mutate(dates[0]) : go(step.href));
  return (
    <Button {...look} loading={post.isPending} aria-label={`${step.word}: ${line.title}`} onClick={answer}>
      {step.word}
    </Button>
  );
}

/** Cómo acabó, en una palabra. */
export function useDoneWord(): (line: AttentionLine) => string {
  const t = useT();
  return (line) => {
    // Un fijo se dice como se contestó, se haya abierto o no su formulario: lo que llega «Llegó», no «Cobrado».
    if (line.kind === 'schedule_due' || line.kind === 'schedule_held') return t(`upcoming.done.${line.flow ?? 'expense'}`);
    return t(line.side === null ? 'attention.done' : `attention.done.${line.side}`);
  };
}

export function PendingRow({ line, dates, dated = true, done = false, menu = false }: PendingRowProps) {
  const t = useT();
  const go = useGo();
  const currency = useCurrency();
  const doneWord = useDoneWord();
  const quiet = line.group === 'whenever';
  if (done) return <ListItem rowId={line.id} className="pend-row pend-row--done" lead={<DoneMark size="2.5rem" play />} title={line.title} meta={doneWord(line)} muted />;

  const detail = line.onlyToday && !dated ? null : line.detail;
  const amount = line.minor === null ? null : <FixedAmount minor={line.minor} kind={line.flow ?? 'transfer'} estimate={line.estimate} />;
  const button = hasButton({ line, dates }) ? <StepButton line={line} dates={dates} size="sm" variant="secondary" /> : null;
  const later = menu ? <LaterMenu line={line} /> : null;
  // Lo que no apura no enseña su cifra en columna: es lo que descuadra un lote, no dinero que esperar.
  const about = quiet && line.minor !== null ? <AmountText minor={line.minor} currency={currency} size="table" neutral /> : null;
  const word = button !== null ? null : <span className="pend-go">{line.step.does === 'open' ? line.step.word : t('attention.step.review')}</span>;
  return (
    <ListItem
      rowId={line.id}
      className="pend-row"
      wrap
      lead={quiet ? <PendingIcon kind={line.kind} /> : <PendingMark line={line} />}
      title={line.title}
      name={line.title}
      {...(detail === null ? {} : { meta: <span data-late={line.group === 'late' || undefined}>{detail}{about === null ? null : <> · {about}</>}</span> })}
      {...(amount === null || quiet ? (word === null ? {} : { trailing: word }) : { trailing: amount, ...(word === null ? {} : { trailingMeta: word }) })}
      {...(button === null && later === null ? {} : { control: <>{button}{later}</> })}
      {...(button === null ? {} : { stacked: true })}
      href={hrefOf(line.href)}
      onOpen={() => go(line.href)}
    />
  );
}
