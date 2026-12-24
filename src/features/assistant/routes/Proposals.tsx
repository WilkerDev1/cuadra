// /e/:wsId/asistente/propuestas/:who: todo lo que propone una IA, con lo que le hace al dinero. Lo que tiene dudas va delante y
// abierto; lo demás, un renglón que se abre. «Aceptar los 12» solo sale si no queda ninguna duda.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorToast } from '../../../app/data/errorMessage';
import { useCurrency, usePushToast, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { proposalDefs, useWaiting } from '../../../app/proposals/data';
import { useConnections } from '../../../app/proposals/connections';
import { INSIDE, whoIs } from '../../../app/proposals/who';
import { Ink } from '../../../app/proposals/Ink';
import { ProposalCard } from '../../../app/proposals/ProposalCard';
import { ProgramMark } from '../../../app/proposals/ProgramMark';
import { moneyMoved, thingsIn } from '../../../app/proposals/read';
import { ThingRow } from '../../../app/proposals/Thing';
import { titleOf, useReader } from '../../../app/proposals/words';
import { useSheet } from '../../../app/registry/sheet';
import { useKeepFocus } from '../../../app/state/useKeepFocus';
import type { AgentProposal, AgentProposalPreview, Id } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, EmptyState, haptic, SheetSave, Skeleton, withTransition } from '../../../ui';
import '../assistant.css';

export function Component() {
  const t = useT('assistant');
  const tAll = useT();
  const ws = useWorkspaceId();
  const { who = '' } = useParams();
  const { setTitle } = useSheet();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const currency = useCurrency();
  const root = useRef<HTMLDivElement>(null);
  const box = useKeepFocus<HTMLDivElement>(root);
  const { groups, waiting, isError, refetch, hold, release } = useWaiting(ws, who);
  const group = groups[0];
  const connections = useConnections().data ?? [];
  // Aceptadas todas, ya no hay grupo; la hoja sigue siendo la suya.
  const name = group?.who.name ?? whoIs(who === INSIDE ? null : who, '', connections, tAll).name;
  const known = group !== undefined || connections.some((c) => c.id === who);
  useEffect(() => {
    setTitle(known ? t('of.title', { name }) : t('title'));
    return () => setTitle(null);
  }, [name, known, setTitle, t]);

  const [all, setAll] = useState<{ preview: AgentProposalPreview; group: Id | null; undone: boolean } | null>(null);
  const accepted = all?.group;
  // El botón que tenía el foco ya no está: pasa a «Deshacer».
  useEffect(() => {
    if (accepted != null) root.current?.querySelector<HTMLElement>('.ui-pencil__quiet button')?.focus({ preventScroll: true });
  }, [accepted]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<Id>>(new Set());
  // En el orden en que se propusieron: es en el que se repiten al aceptarlas.
  const mine = useMemo(() => (waiting ?? []).filter((p) => (p.connectionId ?? 'app') === who).reverse(), [waiting, who]);
  const ids = useMemo(() => mine.map((p) => p.id), [mine]);
  const sweep = useCuadraQuery({ ...proposalDefs.sweep(ws, ids), enabled: ids.length > 0 && all === null, keepPrevious: true }).data;

  if (isError) return <Banner tone="error" action={<Button onClick={refetch}>{t('retry')}</Button>}>{t('loadError')}</Banner>;
  if (waiting === undefined) return <Skeleton rows={5} />;
  if (all !== null) return <div ref={root} className="as-page"><Ink ws={ws} preview={all.preview} group={all.group} undone={all.undone} play onUndone={() => setAll({ ...all, undone: true })} /></div>;
  if (group === undefined) return <EmptyState kind="clear" message={t('clear')} />;

  const doubtful = (p: AgentProposal): boolean =>
    p.preview.unsure.length > 0 || p.preview.warnings.length > 0 || sweep?.broken.includes(p.id) === true || sweep?.doubtful.includes(p.id) === true;
  const doubts = group.list.filter(doubtful);
  const sure = group.list.filter((p) => !doubtful(p));
  const things = thingsIn(mine.map((p) => p.preview));
  const total = moneyMoved(sweep?.ready?.preview.balances ?? []);

  const goTo = (id: Id) => {
    const row = root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    row?.querySelector<HTMLElement>('.ui-btn')?.focus({ preventScroll: true });
  };
  const acceptAll = async () => {
    const ready = sweep?.ready;
    if (ready == null) return;
    setBusy(true);
    try {
      const out = await cuadra.agentProposals.accept(ids, ready.print);
      if (out.status === 'accepted') {
        haptic('key');
        const preview = { ...ready.preview, entries: out.entries, balances: out.balances };
        await withTransition(() => setAll({ preview, group: out.group, undone: false }));
      } else toast({ message: 'assistant.changedNow', tone: 'warn' });
    } catch (error) {
      toast(errorToast(error, tAll));
    }
    setBusy(false);
  };

  return (
    <div ref={box} className="as-page">
      <header className="as-head">
        <ProgramMark program={group.who.program} state="on" size="3rem" />
        <div className="as-head__sum">
          {total === 0 ? null : <AmountText minor={Math.abs(total)} kind={total < 0 ? 'expense' : 'income'} currency={currency} size="l" />}
          <p>{t('many', { n: things })}</p>
        </div>
      </header>
      {[...doubts, ...sure].map((p) =>
        doubts.includes(p) || open.has(p.id) || group.list.length === 1 ? (
          <ProposalCard key={p.id} proposal={p} onHold={(x) => { setOpen((now) => new Set([...now, x.id])); hold(x); }} onRelease={release} />
        ) : (
          <Closed key={p.id} proposal={p} onOpen={() => { setOpen((now) => new Set([...now, p.id])); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(p.id)}"] .ui-btn--filled`)?.focus({ preventScroll: true })); }} />
        ),
      )}
      {mine.length < 2 ? null : (
        <SheetSave>
          {doubts.some((p) => ids.includes(p.id)) ? (
            <Button variant="secondary" size="lg" fullWidth onClick={() => goTo(doubts.find((p) => ids.includes(p.id))!.id)}>
              {t('seeDoubts', { n: doubts.filter((p) => ids.includes(p.id)).length })}
            </Button>
          ) : (
            <Button variant="primary" size="lg" fullWidth loading={busy || sweep === undefined} onClick={() => void acceptAll()}>
              {t('acceptAll', { n: things })}
            </Button>
          )}
        </SheetSave>
      )}
    </div>
  );
}

/** Una sin dudas: su renglón. Al tocarla se abre con sus botones. */
function Closed({ proposal: p, onOpen }: { proposal: AgentProposal; onOpen: () => void }) {
  const view = useReader()(p.preview);
  return (
    <div data-row={p.id}>
      <button type="button" className="as-closed ui-state" aria-expanded={false} aria-label={titleOf(view)} onClick={onOpen}>
        <span className="ui-pencil" data-state="draft">
          {view.things.map((x) => <ThingRow key={x.id} thing={x} />)}
        </span>
      </button>
    </div>
  );
}
