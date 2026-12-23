// Cartera de quien lleva varios libros: en qué va cada cliente, lo que vence antes y lo que le falta. Tocar uno entra a
// lo pendiente, no a su Inicio.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useBreakpoint, atLeast } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { isMonthDone, type ClientRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatPeriod } from '../../../i18n/format';
import { ButtonGroup, EmptyState, List, ListItem, Menu, SpaceMark, Table, type MenuItem } from '../../../ui';
import { pendingParts, shortDate, type PendingPart } from '../portfolio';

export interface PortfolioProps {
  rows: readonly ClientRow[];
  month: string;
  query: string;
  menuFor: (workspaceId: string) => readonly MenuItem[];
}

export function Portfolio({ rows, month, query, menuFor }: PortfolioProps) {
  const t = useT();
  const go = useGo();
  const today = useToday();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const [show, setShow] = useState<'todo' | 'all'>('todo');
  const todo = rows.filter((r) => !isMonthDone(r.step)).length;
  const shown = useMemo(() => {
    const words = query.trim().toLocaleLowerCase();
    return rows.filter((r) => (show === 'all' || !isMonthDone(r.step)) && r.name.toLocaleLowerCase().includes(words));
  }, [rows, show, query]);

  const to = (r: ClientRow) => `/e/${r.workspaceId}/cierres`;
  const day = (iso: string) => shortDate(iso, today, formatDate);
  const next = (r: ClientRow) => {
    if (r.next === null) return '';
    const name = t(`attention.filing.${r.next.key}`);
    if (!r.next.confirmed) return `${name}, ${formatPeriod(r.next.dueDate, 'month')}`;
    return t(r.next.dueDate < today ? 'workspaces.client.late' : 'workspaces.client.due', { name, date: day(r.next.dueDate) });
  };
  const late = (r: ClientRow) => r.next !== null && r.next.confirmed && r.next.dueDate < today;
  const part = (p: PendingPart) =>
    'date' in p ? t(`workspaces.client.${p.key}`, { date: day(p.date) }) : t(`workspaces.client.${p.key}`, 'n' in p ? { n: p.n } : {});
  const pending = (r: ClientRow) => pendingParts(r, month).map(part).join(' · ');
  const step = (r: ClientRow) => t(`workspaces.step.${r.step}`);

  const keys = useListKeys({ rows: shown.map((r) => r.workspaceId) });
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
        <div ref={keys.ref} className="wsp-clients__table">
          <Table
            caption={t('workspaces.clients', { month: formatPeriod(`${month}-01`, 'month') })}
            rows={shown}
            rowKey={(r) => r.workspaceId}
            columns={[
              {
                key: 'name',
                header: t('workspaces.client'),
                grow: true,
                render: (r) => (
                  <Link className="wsp-client" to={to(r)} viewTransition>
                    {mark(r)}
                    <span>{r.name}</span>
                  </Link>
                ),
              },
              { key: 'step', header: t('workspaces.client.step'), render: step },
              { key: 'next', header: t('workspaces.client.next'), render: (r) => <span className={late(r) ? 'wsp-late' : undefined}>{next(r)}</span> },
              { key: 'pending', header: t('workspaces.client.pending'), render: pending },
              {
                key: 'menu',
                header: t('workspaces.client.more'),
                width: '4rem',
                render: (r) => (
                  <Menu className="wsp-client__menu" label={t('workspaces.menu', { name: r.name })} items={menuFor(r.workspaceId)} />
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
              title={<span className="wsp-client__name">{r.name}</span>}
              name={r.name}
              meta={
                <span className="wsp-client__lines">
                  <span>{step(r)}</span>
                  {/* En el teléfono, lo que más frena. El resto se ve al entrar. */}
                  {pendingParts(r, month)
                    .slice(0, 1)
                    .map((p) => (
                      <span key={p.key}>{part(p)}</span>
                    ))}
                  {r.next === null ? null : <span className={late(r) ? 'wsp-late' : undefined}>{next(r)}</span>}
                </span>
              }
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
