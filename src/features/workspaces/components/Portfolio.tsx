// Cartera de quien lleva varios libros: en qué va cada cliente, lo que vence antes y lo que le falta. Tocar uno entra a
// lo pendiente, no a su Inicio.
import { useMemo, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint, atLeast } from '../../../app/state/breakpoint';
import { isMonthDone, type ClientRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatPeriod } from '../../../i18n/format';
import { ButtonGroup, EmptyState, List, ListItem, Menu, SpaceMark, Table, type MenuItem } from '../../../ui';
import { pendingParts, type PendingPart } from '../portfolio';

export interface PortfolioProps {
  rows: readonly ClientRow[];
  month: string;
  query: string;
  menuFor: (workspaceId: string) => readonly MenuItem[];
}

export function Portfolio({ rows, month, query, menuFor }: PortfolioProps) {
  const t = useT();
  const go = useGo();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const [show, setShow] = useState<'todo' | 'all'>('todo');
  const todo = rows.filter((r) => !isMonthDone(r.step)).length;
  const shown = useMemo(() => {
    const words = query.trim().toLocaleLowerCase();
    return rows.filter((r) => (show === 'all' || !isMonthDone(r.step)) && r.name.toLocaleLowerCase().includes(words));
  }, [rows, show, query]);

  const to = (r: ClientRow) => `/e/${r.workspaceId}/cierres`;
  const next = (r: ClientRow) => {
    if (r.next === null) return '';
    const day = r.next.confirmed ? formatDate(r.next.dueDate) : formatPeriod(r.next.dueDate, 'month');
    return `${t(`attention.filing.${r.next.key}`)} · ${day}`;
  };
  const part = (p: PendingPart) =>
    'date' in p ? t(`workspaces.client.${p.key}`, { date: formatDate(p.date) }) : t(`workspaces.client.${p.key}`, 'n' in p ? { n: p.n } : {});
  const pending = (r: ClientRow) => pendingParts(r, month).map(part).join(' · ');
  const step = (r: ClientRow) => t(`workspaces.step.${r.step}`);

  // Como en Movimientos: J y K pasan de cliente, Enter entra.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key !== 'j' && e.key !== 'k') || e.ctrlKey || e.metaKey || e.altKey) return;
    const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>('a.wsp-client')];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    links[at === -1 ? 0 : Math.max(0, Math.min(links.length - 1, at + (e.key === 'j' ? 1 : -1)))]?.focus();
    e.preventDefault();
  };
  const mark = (r: ClientRow) => <SpaceMark id={r.workspaceId} name={r.name} color={r.color} size="2rem" />;

  return (
    <section className="wsp-clients" aria-labelledby="wsp-clients">
      <div className="wsp-clients__head">
        <h2 id="wsp-clients" className="wsp-clients__title">
          {t('workspaces.clients', { month: formatPeriod(`${month}-01`, 'month') })}
        </h2>
        <ButtonGroup
          label={t('workspaces.clients.show')}
          options={[
            { value: 'todo', label: t('workspaces.clients.todo', { n: todo }) },
            { value: 'all', label: t('workspaces.clients.all', { n: rows.length }) },
          ]}
          value={show}
          onChange={setShow}
        />
      </div>
      {shown.length === 0 ? (
        <EmptyState variant="no-results" rows={2} message={t(query.trim() === '' ? 'workspaces.clients.done' : 'workspaces.noMatch')} />
      ) : wide ? (
        <div onKeyDown={onKey}>
          <Table
            variant="grid"
            caption={t('workspaces.clients', { month })}
            rows={shown}
            rowKey={(r) => r.workspaceId}
            onRowClick={(r) => go(to(r))}
            columns={[
              {
                key: 'name',
                header: t('workspaces.client'),
                grow: true,
                render: (r) => (
                  <Link className="wsp-client" to={to(r)} viewTransition onClick={(e) => e.stopPropagation()}>
                    {mark(r)}
                    <span>{r.name}</span>
                  </Link>
                ),
              },
              { key: 'step', header: t('workspaces.client.step'), render: step },
              { key: 'next', header: t('workspaces.client.next'), render: next },
              { key: 'pending', header: t('workspaces.client.pending'), render: pending },
              {
                key: 'menu',
                header: t('workspaces.client.more'),
                width: '4rem',
                render: (r) => (
                  // El menú no abre la fila.
                  <span onClick={(e) => e.stopPropagation()}>
                    <Menu label={t('workspaces.menu', { name: r.name })} items={menuFor(r.workspaceId)} />
                  </span>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <List label={t('workspaces.client')}>
          {shown.map((r) => (
            <ListItem
              key={r.workspaceId}
              lead={mark(r)}
              title={r.name}
              meta={[step(r), pending(r)].filter((x) => x !== '').join(' · ')}
              {...(r.next === null ? {} : { trailingMeta: next(r) })}
              href={hrefOf(to(r))}
              onOpen={() => go(to(r))}
              control={<Menu label={t('workspaces.menu', { name: r.name })} items={menuFor(r.workspaceId)} />}
            />
          ))}
        </List>
      )}
    </section>
  );
}
