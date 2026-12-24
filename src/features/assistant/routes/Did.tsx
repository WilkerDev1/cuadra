// /e/:wsId/asistente/hecho/:who: lo que una IA anotó o cambió por su cuenta, con lo que decía antes. Lo nuevo va delante y se
// deshace por cosa o entero; al abrirla deja de esperar en Pendientes.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { WHOLE_GROUP } from '../../../app/data/undone';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useConnections } from '../../../app/proposals/connections';
import { proposalDefs } from '../../../app/proposals/data';
import { Ink } from '../../../app/proposals/Ink';
import { INSIDE, whoIs } from '../../../app/proposals/who';
import { clockTime, useChangeContext } from '../../../app/record/ChangeHistory';
import { useUndoGroup } from '../../../app/record/useUndoGroup';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { toIsoDate, type AgentEntered } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayHeader } from '../../../i18n/format';
import { Banner, Button, Dialog, Disclosure, EmptyState, Skeleton } from '../../../ui';
import '../assistant.css';

export function Component() {
  const t = useT('assistant');
  const tAll = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const { who = '' } = useParams();
  const { setTitle } = useSheet();
  const [seen] = useWorkspaceSetting('agent.seenAt');
  const q = useCuadraQuery(proposalDefs.entered(ws));
  const connections = useConnections().data ?? [];
  const list = q.data?.filter((e) => (e.connectionId ?? INSIDE) === who);
  const newest = list?.[0]?.createdAt;
  const name = whoIs(who === INSIDE ? null : who, list?.[0]?.actor.client ?? '', connections, tAll).name;
  useEffect(() => {
    setTitle(t('did.title', { name }));
    return () => setTitle(null);
  }, [name, setTitle, t]);

  /** Desde dónde era nuevo al abrirla: mirarlo no lo cambia de sitio. */
  const [since, setSince] = useState<string | null>(null);
  if (seen !== undefined && since === null) setSince(seen[who] ?? '');
  useEffect(() => {
    if (seen === undefined || newest === undefined || newest <= (seen[who] ?? '')) return;
    void cuadra.settings.setWs(ws, 'agent.seenAt', { ...seen, [who]: newest }).catch(() => undefined);
  }, [cuadra, ws, who, seen, newest]);

  if (q.isError) return <Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('retry')}</Button>}>{t('loadError')}</Banner>;
  if (list === undefined || since === null) return <Skeleton rows={5} />;
  if (list.length === 0) return <EmptyState kind="none" message={t('did.none')} />;
  const fresh = list.filter((e) => e.createdAt > since);
  const before = list.filter((e) => e.createdAt <= since);
  return (
    <div className="as-page">
      <UndoAll list={fresh.length > 0 ? fresh : list.filter((e) => toIsoDate(new Date(e.createdAt)) === toIsoDate(new Date(list[0]!.createdAt)))} />
      <Days list={fresh} />
      {before.length === 0 ? null : fresh.length === 0 ? <Days list={before} /> : (
        <Disclosure label={t('did.before')} aside={before.length}>
          <div className="as-page"><Days list={before} /></div>
        </Disclosure>
      )}
    </div>
  );
}

function Days({ list }: { list: readonly AgentEntered[] }) {
  const today = useToday();
  let last = '';
  return list.map((e) => {
    const day = toIsoDate(new Date(e.createdAt));
    const head = day === last ? null : <h2 className="as-day">{formatDayHeader(day, today)}</h2>;
    last = day;
    return (
      <div key={e.id} className="as-page">
        {head}
        <Done entered={e} />
      </div>
    );
  });
}

/** Lo que de verdad quedó, del historial: así cada cosa abre la suya. Mientras llega, lo que se ensayó. */
function Done({ entered: e }: { entered: AgentEntered }) {
  const real = useCuadraQuery({ ...queryDefs.audit(e.workspaceId, { group: e.group ?? '', limit: WHOLE_GROUP }), enabled: e.group !== null }).data;
  const entries = real === undefined || real.items.length === 0 ? e.preview.entries : real.items.filter((x) => x.undoes === undefined).reverse();
  return <Ink ws={e.workspaceId} preview={{ ...e.preview, entries }} group={e.group} undone={e.undone} said={clockTime(e.createdAt)} />;
}

/** Todo lo nuevo, o lo del último día si ya se había mirado; de lo último a lo primero: lo que se hizo encima de otra cosa se quita antes. */
function UndoAll({ list }: { list: readonly AgentEntered[] }) {
  const t = useT('assistant');
  const ws = useWorkspaceId();
  const undo = useUndoGroup(ws, useChangeContext());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const left = list.filter((e) => !e.undone && e.group !== null);
  if (left.length < 2) return null;
  const run = async () => {
    setBusy(true);
    // Uno que cambió después se queda, y se dice: los demás siguen.
    for (const e of left) await undo.mutateAsync(e.group!).catch(() => undefined);
    setBusy(false);
    setAsking(false);
  };
  return (
    <div className="as-tools">
      <Button variant="ghost" onClick={() => setAsking(true)}>{t('did.undoAll')}</Button>
      <Dialog open={asking} variant="destructive" title={t('did.undoAll.title', { n: left.length })} confirmLabel={t('did.undoAll')} confirmLoading={busy} onClose={() => setAsking(false)} onConfirm={() => void run()} />
    </div>
  );
}
