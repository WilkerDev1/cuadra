// /conexiones: una fila por programa de este equipo. Al conectarlo, su fila espera y cambia sola.
import { useState } from 'react';
import { Navigate } from 'react-router';
import { hasAgentLink } from '../../../app/data/agentLink';
import { useWorkspaces } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { SettingGroup, SettingsPage } from '../../../app/settings';
import type { Connection, WorkspaceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, Disclosure, List, ListItem, setNavDirection, Skeleton } from '../../../ui';
import { ConnectSheet } from '../components/ConnectSheet';
import { ADD, ProgramMark } from '../components/ProgramMark';
import { SpaceStack } from '../components/SpaceName';
import { useAgo } from '../components/useAgo';
import { isLive, useConnections, usePrograms } from '../data';
import { connectKey, OTHER, slots, TERMINAL } from '../logic';
import '../connections.css';

export function Component() {
  const t = useT();
  const programs = usePrograms();
  const connections = useConnections();
  const [asked, setAsked] = useState<{ program: string; open: boolean; n: number }>({ program: OTHER, open: false, n: 0 });
  if (!hasAgentLink()) return <Navigate to="/ajustes" replace />;

  const connect = (program: string) => setAsked((a) => ({ program, open: true, n: a.n + 1 }));
  const all = connections.data;
  const here = programs.data;
  const gone = all?.filter((c) => !isLive(c) && c.seenAt !== null) ?? [];
  return (
    <SettingsPage section="connections">
      {programs.isError || connections.isError ? (
        <Banner tone="warn" action={<Button onClick={() => void Promise.all([programs.refetch(), connections.refetch()])}>{t('connections.retry')}</Button>}>
          {t('connections.loadError')}
        </Banner>
      ) : here === undefined || all === undefined ? (
        <Skeleton label={t('connections.title')} rows={5} />
      ) : (
        <>
          <SettingGroup note={t('connections.desktopOnly')}>
            {slots(here.programs, all.filter(isLive)).map(({ program, connection }) =>
              connection === null ? (
                <ListItem
                  key={program}
                  lead={<ProgramMark program={program} />}
                  title={t(`connections.program.${program}`)}
                  control={
                    <Button size="sm" aria-label={t(connectKey(program), { name: t(`connections.program.${program}`) })} onClick={() => connect(program)}>
                      {t('connections.connect')}
                    </Button>
                  }
                />
              ) : (
                <ConnectionRow key={connection.id} connection={connection} />
              ),
            )}
            <ListItem lead={<ProgramMark program={ADD} />} title={t('connections.program.other')} onOpen={() => connect(OTHER)} />
          </SettingGroup>
          {gone.length === 0 ? null : (
            <Disclosure label={t('connections.removedList')} aside={gone.length}>
              <List>
                {gone.map((c) => (
                  <ConnectionRow key={c.id} connection={c} />
                ))}
              </List>
            </Disclosure>
          )}
          {asked.n === 0 ? null : <ConnectSheet key={asked.n} program={asked.program} here={here} open={asked.open} onClose={() => setAsked((a) => ({ ...a, open: false }))} />}
        </>
      )}
    </SettingsPage>
  );
}

function ConnectionRow({ connection: c }: { connection: Connection }) {
  const t = useT();
  const go = useGo();
  const when = useAgo();
  const spaces = useWorkspaces({ includeArchived: true }).data?.filter((w: WorkspaceSummary) => c.spaces.includes(w.id)) ?? [];
  const to = `/conexiones/${c.id}`;
  const state =
    c.removedAt !== null ? t('connections.state.removed', { when: when(c.removedAt) })
    : c.seenAt !== null ? t('connections.state.on', { when: when(c.seenAt) })
    : c.program === TERMINAL ? t('connections.state.unused')
    : t(c.program === 'claude' || c.program === 'chatgpt' || c.program === 'antigravity' ? 'connections.state.restart' : 'connections.state.waiting', { name: c.name });
  return (
    <ListItem
      lead={<ProgramMark program={c.program} state={c.removedAt !== null ? undefined : c.seenAt === null ? 'waiting' : 'on'} />}
      title={c.name}
      meta={state}
      trailing={c.removedAt === null ? <SpaceStack spaces={spaces} label={t('connections.reads', { spaces: spaces.map((s) => s.name).join(', ') })} /> : undefined}
      muted={c.removedAt !== null}
      chevron
      href={hrefOf(to)}
      onOpen={() => {
        setNavDirection('forward', 'x');
        go(to);
      }}
    />
  );
}
