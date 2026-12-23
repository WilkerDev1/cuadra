// Lo único que ve quien tiene el aparato prestado: anotar y lo que lleva anotado. Devolverlo pide el PIN.
import { ArrowDownLeft, ArrowUpRight, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useAuth, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Button, EmptyState, List, MovementRow, SpaceMark } from '../../../ui';
import { ReturnDialog } from '../components/ReturnDialog';
import { notedSince } from '../logic/loan';
import '../auth.css';

const KINDS = [
  { kind: 'income', to: 'entrada', icon: ArrowDownLeft },
  { kind: 'expense', to: 'salida', icon: ArrowUpRight },
] as const;

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const space = useWorkspace().data;
  const since = useAuth().lent?.since;
  const [returning, setReturning] = useState(false);
  const { data: noted } = useCuadraQuery({
    key: ['auth.noted', ws, since],
    tables: ['transactions', 'audit_log'],
    fn: (c) => notedSince(c, ws, since!),
    enabled: since !== undefined,
  });
  if (space === undefined) return null;
  return (
    <div className="auth-lent">
      <header className="auth-lent__bar">
        <SpaceMark id={space.id} name={space.name} color={space.color} />
        <h1 className="auth-lent__name">{space.name}</h1>
        <Button variant="ghost" icon={Undo2} onClick={() => setReturning(true)}>
          {t('auth.lent.return')}
        </Button>
      </header>
      {noted === undefined ? (
        <div />
      ) : noted.count === 0 ? (
        <EmptyState message={t('auth.lent.empty')} />
      ) : (
        <section className="auth-lent__noted" aria-labelledby="auth-lent-h">
          <h2 id="auth-lent-h" className="auth-lent__title">
            {t('auth.lent.noted', { n: noted.count })}
          </h2>
          <List>
            {noted.rows.map((r) => (
              <MovementRow key={r.id} title={r.description} kind={r.kind} minor={r.amountMinor} currency={space.currency} meta={[clock.format(new Date(r.recordedAt))]} reveal />
            ))}
          </List>
        </section>
      )}
      <div className="auth-lent__go">
        {KINDS.map(({ kind, to, icon: Icon }) => (
          <button key={kind} type="button" className="auth-lent__kind" data-kind={kind} onClick={() => go(`/e/${ws}/nuevo?tipo=${to}`)}>
            <Icon aria-hidden="true" />
            {t(`ui.kind.${kind}`)}
          </button>
        ))}
      </div>
      {returning ? <ReturnDialog onClose={() => setReturning(false)} /> : null}
    </div>
  );
}

const clock = new Intl.DateTimeFormat('es-DO', { hour: 'numeric', minute: '2-digit' });
