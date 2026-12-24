import { Link } from 'react-router';
import type { CSSProperties } from 'react';
import { useToday } from '../../../app/state/day';
import type { DemoProfile, WorkspaceSummary } from '../../../core';
import { formatRelativeDay } from '../../../i18n/format';
import { useT } from '../../../i18n';
import { AmountText, Button, Chip, LoadingIndicator, Menu, type MenuItem } from '../../../ui';
import { workspaceInitial, workspaceTint } from '../tint';

function Spine({ ws }: { ws: Pick<WorkspaceSummary, 'id' | 'name' | 'color'> }) {
  return (
    <span className="wsp-spine" style={{ '--spine': workspaceTint(ws.color, ws.id) } as CSSProperties} aria-hidden="true">
      {workspaceInitial(ws.name)}
    </span>
  );
}

function Meta({ ws }: { ws: WorkspaceSummary }) {
  const t = useT();
  const today = useToday();
  const last =
    ws.lastMovementDate === null
      ? t('workspaces.noMovements')
      : t('workspaces.last', { when: formatRelativeDay(ws.lastMovementDate, today) });
  return (
    <span className="wsp-meta">
      {last} · {t('workspaces.accounts', { n: ws.accountCount })}
    </span>
  );
}

function Name({ ws }: { ws: WorkspaceSummary }) {
  return (
    <span className="wsp-name">
      <span className="wsp-name__text">{ws.name}</span>
    </span>
  );
}

/** Rótulo «Ejemplo» de los datos de ejemplo (DESIGN §15): junto al saldo, para no recortar el nombre. */
function DemoTag({ ws }: { ws: WorkspaceSummary }) {
  const t = useT();
  return ws.isDemo ? (
    <Chip variant="info" className="wsp-demo">
      {t('workspaces.demo')}
    </Chip>
  ) : null;
}

/** Un espacio activo: el lomo entero es el enlace; el menú ⋯ queda aparte. */
export function ActiveRow({ ws, items }: { ws: WorkspaceSummary; items: readonly MenuItem[] }) {
  const t = useT();
  return (
    <li className="wsp-row">
      <Link to={`/e/${ws.id}`} viewTransition className="wsp-lomo">
        <Spine ws={ws} />
        <span className="wsp-text">
          <Name ws={ws} />
          <Meta ws={ws} />
        </span>
        <span className="wsp-figure">
          <AmountText minor={ws.balanceMinor} currency={ws.currency} size="row" className="wsp-balance" />
          <DemoTag ws={ws} />
        </span>
      </Link>
      <Menu label={t('workspaces.menu', { name: ws.name })} items={items} />
    </li>
  );
}

/** Un libro de ejemplo que viene en camino: su sitio en la lista, sin enlace hasta que esté entero. */
export function PendingRow({ profile }: { profile: Pick<DemoProfile, 'id' | 'name'> }) {
  const t = useT();
  return (
    <li className="wsp-row wsp-row--pending" data-testid="demo-pending">
      <div className="wsp-lomo">
        {/* Sin tinta todavía: la suya sale de su id, que aún no está aquí. */}
        <Spine ws={{ id: profile.id, name: profile.name, color: 'var(--ink-3)' }} />
        <span className="wsp-text">
          <span className="wsp-name">
            <span className="wsp-name__text">{profile.name}</span>
          </span>
          <span className="wsp-meta">{'\u00a0'}</span>
        </span>
        <span className="wsp-figure">
          <span className="num wsp-balance">{'\u00a0'}</span>
          <Chip variant="info" className="wsp-demo">
            {t('workspaces.demo')}
          </Chip>
        </span>
      </div>
      <span className="wsp-coming">
        <LoadingIndicator label={t('ui.loading')} size="1.5rem" />
      </span>
    </li>
  );
}

/** Un espacio archivado: gris, con «Recuperar» a la vista y el resto en el menú. */
export function ArchivedRow({
  ws,
  items,
  onRestore,
  restoring,
}: {
  ws: WorkspaceSummary;
  items: readonly MenuItem[];
  onRestore: () => void;
  restoring: boolean;
}) {
  const t = useT();
  return (
    <li className="wsp-row wsp-row--archived">
      <div className="wsp-lomo">
        <Spine ws={ws} />
        <span className="wsp-text">
          <Name ws={ws} />
          <Meta ws={ws} />
        </span>
        <Button variant="secondary" onClick={onRestore} loading={restoring} aria-label={`${t('workspaces.unarchive')}: ${ws.name}`}>
          {t('workspaces.unarchive')}
        </Button>
      </div>
      <Menu label={t('workspaces.menu', { name: ws.name })} items={items} />
    </li>
  );
}
