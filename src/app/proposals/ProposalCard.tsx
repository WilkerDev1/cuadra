// La tarjeta de lo que una IA quiere cambiar en el libro. Es la misma en Pendientes, en la hoja de cada conexión y donde haga
// falta: solo necesita la propuesta. Se ensaya contra el libro de ahora, no contra el de cuando se propuso; al aceptar se
// convierte en la fila ya anotada, con su «Deshacer».
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentProposal, AgentProposalPreview, AuditEntry, Id } from '../../core';
import { useT } from '../../i18n';
import { Button, haptic, PencilCard, PencilOpen, PencilRows, withTransition } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { errorMessage, errorToast } from '../data/errorMessage';
import { usePushToast } from '../data/hooks';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useReversible } from '../data/useReversible';
import { hrefOf } from '../registry/links';
import { useGo } from '../registry/navigation';
import { proposalDefs } from './data';
import { editPath } from './edit';
import { Ink } from './Ink';
import { ThingEntry, ThingRow } from './Thing';
import { sameDeed } from './read';
import { titleOf, useActionWord, useReader } from './words';

export interface ProposalCardProps {
  proposal: AgentProposal;
  /** Se está aceptando: quien la enseña la deja en su sitio aunque ya no espere. */
  onHold?: (proposal: AgentProposal) => void;
  /** No llegó a entrar. */
  onRelease?: (id: Id) => void;
}

type Phase = { at: 'wait' } | { at: 'going' } | { at: 'ink'; group: Id | null; entries: readonly AuditEntry[]; undone: boolean };

/** Lo que tarda en pasar a tinta. Después, la tarjeta deja de tener nombre propio en las transiciones. */
const SETTLE_MS = 900;

export function ProposalCard({ proposal: p, onHold, onRelease }: ProposalCardProps) {
  const t = useT('assistant');
  const tAll = useT();
  const cuadra = useCuadra();
  const go = useGo();
  const toast = usePushToast();
  const reversible = useReversible();
  const read = useReader();
  const root = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState<Phase>({ at: 'wait' });
  const [play, setPlay] = useState(false);
  /** El libro cambió entre que se miró y se tocó el botón: esto es lo de ahora. */
  const [again, setAgain] = useState<{ print: string; preview: AgentProposalPreview } | null>(null);
  const review = useCuadraQuery({ ...proposalDefs.review(p.workspaceId, [p.id]), enabled: phase.at === 'wait' }).data;

  useEffect(() => {
    if (!play) return;
    const id = window.setTimeout(() => setPlay(false), SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [play]);

  const ready = review?.status === 'ready' ? review : null;
  const preview = again?.preview ?? ready?.preview ?? p.preview;
  const view = useMemo(() => read(preview), [read, preview]);
  const word = useActionWord(view);

  if (phase.at === 'ink') {
    return (
      <div data-row={p.id} style={play ? { viewTransitionName: `pencil-${p.id}` } : undefined}>
        <Ink ref={root} ws={p.workspaceId} preview={{ ...preview, entries: [...phase.entries] }} group={phase.group} undone={phase.undone} play={play} onUndone={() => setPhase({ ...phase, undone: true })} />
      </div>
    );
  }
  // Se aceptó o se descartó en otra ventana.
  if (review?.status === 'gone' && phase.at === 'wait') return null;

  const broken = again === null && review?.status === 'broken' ? errorMessage(review.error, tAll) : null;
  const same = again === null && review?.status === 'nothing';
  const changed = again !== null || ((ready?.changed.length ?? 0) > 0 && !sameDeed(p.preview, preview));
  const to = editPath(p.workspaceId, p.id, view);

  const accept = async () => {
    // El foco estaba en el botón que se va: pasa a «Deshacer».
    const focused = root.current?.contains(document.activeElement) === true;
    onHold?.(p);
    setPhase({ at: 'going' });
    const stay = () => {
      setPhase({ at: 'wait' });
      onRelease?.(p.id);
    };
    try {
      let print = again?.print ?? ready?.print;
      if (print === undefined) {
        // Tocó antes de que acabara el ensayo: solo vale si sale lo mismo que está viendo.
        const now = await cuadra.agentProposals.review([p.id]);
        if (now.status !== 'ready') return stay();
        if (now.preview.content !== preview.content) {
          setAgain(now);
          return stay();
        }
        print = now.print;
      }
      const out = await cuadra.agentProposals.accept([p.id], print);
      if (out.status === 'accepted' || out.status === 'already') {
        haptic('key');
        const entries = out.status === 'accepted' ? out.entries : preview.entries;
        setPlay(true);
        await withTransition(() => setPhase({ at: 'ink', group: out.group, entries, undone: false }));
        if (focused) (root.current?.querySelector<HTMLElement>('.ui-pencil__quiet button') ?? root.current?.querySelector<HTMLElement>('a[href]'))?.focus({ preventScroll: true });
        return;
      }
      if (out.status === 'changed') setAgain(out);
      stay();
    } catch (error) {
      toast(errorToast(error, tAll));
      stay();
    }
  };
  const discard = () =>
    void reversible(
      async () => {
        await cuadra.agentProposals.discard([p.id]);
        return () => cuadra.agentProposals.restore([p.id]);
      },
      { key: 'assistant.discarded', params: { name: titleOf(view) } },
    );

  const [only] = view.things;
  const open = to === null || same || phase.at === 'going' ? undefined : <PencilOpen href={hrefOf(to)} label={t('changeIt', { name: titleOf(view) })} onOpen={() => go(to)} />;
  const voids = view.things.every((x) => x.deed === 'void');
  return (
    <div data-row={p.id} style={phase.at === 'going' ? { viewTransitionName: `pencil-${p.id}` } : undefined}>
      <PencilCard
        ref={root}
        label={titleOf(view)}
        busy={phase.at === 'going'}
        notices={[...(broken === null ? [] : [broken]), ...(same ? [t('same')] : []), ...(changed ? [t('changed')] : []), ...view.doubts]}
        {...(broken !== null || same ? {} : { action: <Button variant={voids ? 'danger' : 'filled'} size="lg" loading={phase.at === 'going'} onClick={() => void accept()}>{word}</Button> })}
        quiet={<Button variant="ghost" size="lg" disabled={phase.at === 'going'} onClick={discard}>{t(same ? 'remove' : 'discard')}</Button>}
      >
        {view.things.length > 1 ? (
          <PencilRows title={t('many', { n: view.things.length })} open={open}>{view.things.map((x) => <div key={x.id}><ThingRow thing={x} /></div>)}</PencilRows>
        ) : only === undefined ? null : (
          <ThingEntry thing={only} open={open} />
        )}
      </PencilCard>
    </div>
  );
}
