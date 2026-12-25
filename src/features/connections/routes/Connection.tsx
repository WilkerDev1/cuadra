// /conexiones/:id: qué espacios puede leer, qué se llevó y quitarla. Una quitada se queda aquí, solo para mirar.
import { useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { agentLink, hasAgentLink } from '../../../app/data/agentLink';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { usePushToast, useWorkspaces } from '../../../app/data/hooks';
import { useAsked } from '../../../app/data/useAsked';
import { useReversible } from '../../../app/data/useReversible';
import { didPath } from '../../../app/proposals/Waiting';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { SettingGroup, SettingsPage, SwitchRow } from '../../../app/settings';
import { useToday } from '../../../app/state/day';
import { MAX_OUTGOING, type Connection, type Outgoing, type WorkspaceSummary } from '../../../core';
import { TOOLS } from '../../../core/agent/tools';
import { useT } from '../../../i18n';
import { formatDayHeader, getLocale } from '../../../i18n/format';
import { Button, Dialog, EmptyState, List, ListGroup, ListItem, setNavDirection, Skeleton, SpaceMark } from '../../../ui';
import { errorMessage } from '../../../app/data/errorMessage';
import { Can } from '../components/Can';
import { ConnectSheet, type Made } from '../components/ConnectSheet';
import { ProgramMark } from '../../../app/proposals/ProgramMark';
import { SpaceName } from '../components/SpaceName';
import { useAgo } from '../components/useAgo';
import { useConnections, useOutgoing } from '../data';
import { byDay, linesOf, TERMINAL } from '../logic';
import '../connections.css';

const HOME = '/conexiones';

export function Component() {
  const t = useT();
  const { connectionId = '' } = useParams();
  const list = useConnections();
  const when = useAgo();
  const c = list.data?.find((x) => x.id === connectionId);
  if (!hasAgentLink()) return <Navigate to="/ajustes" replace />;
  const back = { to: HOME, label: t('connections.title') };
  if (c === undefined) {
    return (
      <SettingsPage section="connections" back={back}>
        {list.data === undefined ? <Skeleton label={t('connections.title')} rows={5} /> : <EmptyState kind="none" message={t('connections.detail.missing')} />}
      </SettingsPage>
    );
  }
  const live = c.removedAt === null;
  const state = !live ? t('connections.state.removed', { when: when(c.removedAt!) }) : c.seenAt === null ? t('connections.state.unused') : t('connections.state.on', { when: when(c.seenAt) });
  return (
    <SettingsPage section="connections" back={back} title={c.name} actions={live ? <Remove connection={c} /> : undefined}>
      <div className="cx-who">
        <ProgramMark program={c.program} state={live ? (c.seenAt === null ? 'waiting' : 'on') : undefined} size="4rem" />
        <p className="cx-who__state">
          {state}
          {c.client === null ? null : <span className="cx-who__client">{c.client}</span>}
        </p>
      </div>
      {live && c.seenAt === null && !c.written && c.program !== TERMINAL ? <Unpasted connection={c} /> : null}
      {live ? <Can connection={c} /> : null}
      <Spaces connection={c} live={live} />
      <Did connection={c} />
      <Out connection={c} />
    </SettingsPage>
  );
}

/** Lo que hizo, en cada espacio. Con uno solo, una fila. */
function Did({ connection: c }: { connection: Connection }) {
  const t = useT();
  const all = useWorkspaces({ includeArchived: true }).data ?? [];
  const mine = all.filter((w: WorkspaceSummary) => c.spaces.includes(w.id));
  if (c.grant === 'read' && c.grants === undefined && c.editing === undefined && c.removedAt === null) return null;
  return (
    <SettingGroup {...(mine.length > 1 ? { title: t('assistant.did') } : {})}>
      {mine.map((w) => (
        <ListItem key={w.id} {...(mine.length > 1 ? { lead: <SpaceMark id={w.id} name={w.name} color={w.color} size="2rem" /> } : {})} title={mine.length > 1 ? w.name : t('assistant.did')} chevron href={hrefOf(didPath(w.id, c.id))} />
      ))}
    </SettingGroup>
  );
}

function Spaces({ connection: c, live }: { connection: Connection; live: boolean }) {
  const t = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const all = useWorkspaces({ includeArchived: true }).data ?? [];
  // Los archivados, solo si los tiene: no se ofrecen, pero se dice que siguen dados.
  const shown = all.filter((w: WorkspaceSummary) => c.spaces.includes(w.id) || (live && w.archivedAt === null));
  const { refetch } = useConnections();
  const asked = useAsked((_: 'spaces', spaces: readonly string[]) =>
    reversible(
      async () => {
        const before = c.spaces;
        await cuadra.connections.setSpaces(c.id, spaces);
        return () => cuadra.connections.setSpaces(c.id, before);
      },
      { key: 'connections.detail.spacesSaved', params: { name: c.name }, about: `connections:${c.id}` },
    ), refetch);
  const given = asked.shown('spaces', c.spaces);
  if (!live) {
    return (
      <SettingGroup title={t('connections.detail.read')}>
        {shown.map((w) => (
          <ListItem key={w.id} lead={<SpaceMark id={w.id} name={w.name} color={w.color} size="2rem" />} title={w.name} muted />
        ))}
      </SettingGroup>
    );
  }
  return (
    <SettingGroup title={t('connections.detail.spaces')}>
      {shown.map((w) => {
        const on = given.includes(w.id);
        const last = on && given.length === 1;
        return (
          <SwitchRow
            key={w.id}
            title={<SpaceName space={w} />}
            hint={w.archivedAt !== null ? t('connections.detail.archived') : last && shown.length > 1 ? t('connections.detail.lastSpace') : undefined}
            className="cx-spacerow"
            checked={on}
            disabled={last}
            onChange={(next) => void asked.ask('spaces', next ? [...given, w.id] : given.filter((id) => id !== w.id))}
          />
        );
      })}
    </SettingGroup>
  );
}

/** Lo que queda cuando las líneas se perdieron antes de pegarlas: otras, con una clave nueva. */
function Unpasted({ connection: c }: { connection: Connection }) {
  const t = useT();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const [asked, setAsked] = useState<{ made: Made; open: boolean; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const renew = async () => {
    setBusy(true);
    try {
      const key = await cuadra.connections.renewKey(c.id);
      const lines = linesOf(c.program, (await agentLink()!.look(key)).programs);
      setAsked((a) => ({ made: { connection: c, done: { kind: 'paste', lines, why: null } }, open: true, n: (a?.n ?? 0) + 1 }));
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    }
    setBusy(false);
  };
  return (
    <div className="cx-unpasted">
      <p>{t('connections.detail.unpasted')}</p>
      <Button loading={busy} onClick={() => void renew()}>
        {t('connections.detail.newLines')}
      </Button>
      {asked === null ? null : (
        <ConnectSheet key={asked.n} program={c.program} start={asked.made} open={asked.open} onClose={() => setAsked((a) => a && { ...a, open: false })} />
      )}
    </div>
  );
}

const TITLES = new Map(TOOLS.map((tool) => [tool.name, tool.title] as const));
const OWN = { estado: 'connections.detail.status', abrir: 'connections.detail.open' } as Record<string, string>;

function Out({ connection: c }: { connection: Connection }) {
  const t = useT();
  const today = useToday();
  const out = useOutgoing(c.id).data;
  const spaces = useWorkspaces({ includeArchived: true }).data ?? [];
  const clock = new Intl.DateTimeFormat(getLocale(), { hour: 'numeric', minute: '2-digit' });
  const nameOf = (o: Outgoing) => TITLES.get(o.tool) ?? (OWN[o.tool] === undefined ? o.tool : t(OWN[o.tool]!));
  const placeOf = (o: Outgoing) => (o.space === null ? t('connections.detail.everySpace') : (spaces.find((w: WorkspaceSummary) => w.id === o.space)?.name ?? t('connections.detail.goneSpace')));
  if (out === undefined) return null;
  return (
    <section className="ajgroup" aria-labelledby="cx-out">
      <div className="ajgroup__head">
        <h2 id="cx-out" className="ajgroup__title">
          {t('connections.detail.out')}
        </h2>
        {c.total.calls === 0 ? null : <span className="cx-total num">{t(c.total.rows === 0 ? 'connections.detail.calls' : 'connections.detail.total', { rows: c.total.rows, calls: c.total.calls })}</span>}
      </div>
      {out.length === 0 ? (
        <EmptyState kind="none" message={t('connections.detail.nothing')} />
      ) : (
        <List label={t('connections.detail.out')}>
          {byDay(out).map(({ day, rows }) => (
            <ListGroup key={day} label={formatDayHeader(day, today)}>
              {rows.map((o, i) => (
                <ListItem
                  key={`${o.at}-${i}`}
                  title={nameOf(o)}
                  meta={[placeOf(o), o.face === 'cli' && c.program !== TERMINAL ? t('connections.detail.byTerminal') : null].filter((x) => x !== null).join(' · ')}
                  trailing={<span className="num">{o.rows > 0 ? t('connections.detail.rows', { n: o.rows }) : t(o.failed === true ? 'connections.detail.noData' : 'connections.detail.onlyResult')}</span>}
                  trailingMeta={clock.format(new Date(o.at))}
                />
              ))}
            </ListGroup>
          ))}
        </List>
      )}
      {out.length < MAX_OUTGOING ? null : <p className="ajgroup__note">{t('connections.detail.earlier')}</p>}
    </section>
  );
}

function Remove({ connection: c }: { connection: Connection }) {
  const t = useT();
  const go = useGo();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    try {
      // Primero se corta; el archivo del programa va después, y si no se deja, la clave ya no vale.
      await cuadra.connections.remove(c.id);
    } catch (error) {
      setAsking(false);
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
      return;
    }
    // Donde Cuadra no escribió nada no hay nada que quitar.
    const cleaned = !c.written || (await clean(c.program).catch(() => false));
    toast({ message: cleaned ? 'connections.remove.done' : 'connections.remove.left', params: { name: c.name }, ...(cleaned ? {} : { tone: 'warn' as const }) });
    setNavDirection('back', 'x');
    go(HOME, { replace: true });
  };
  return (
    <>
      <Button variant="ghost" onClick={() => setAsking(true)}>
        {t('connections.remove')}
      </Button>
      <Dialog
        open={asking}
        variant="destructive"
        title={t('connections.remove.title', { name: c.name })}
        description={t(c.written ? 'connections.remove.body' : 'connections.remove.bodyByHand', { name: c.name })}
        confirmLabel={t('connections.remove')}
        onClose={() => setAsking(false)}
        onConfirm={() => void remove()}
      />
    </>
  );
}

/** ¿Quedó limpio lo que Cuadra había puesto? */
async function clean(program: string): Promise<boolean> {
  const link = agentLink();
  if (link === null) return true;
  if (program !== TERMINAL) return !('refused' in (await link.disconnect(program)));
  await link.disconnectTerminal();
  return true;
}
