// Sobre la lista: en qué orden va, qué columnas se ven en la tabla y elegir varios.
import { useId, type CSSProperties } from 'react';
import { ArrowDownUp, Check, CheckCheck, Columns3 } from 'lucide-react';
import { useFields } from '../../../app/data/hooks';
import { useAsked } from '../../../app/data/useAsked';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import type { Selection } from '../../../app/state/useSelection';
import { useT } from '../../../i18n';
import { Button, Menu, Switch } from '../../../ui';
import { ORDERS, type Order } from '../logic/order';

export function ListTools({ selection, columns, compact, order, onOrder }: { selection: Selection; columns: boolean; /** En el teléfono, elegir varios está en el ⋯ de la pantalla. */ compact: boolean; order: Order; onOrder: ((order: Order) => void) | undefined }) {
  const t = useT();
  return (
    <div className="lg-tools">
      {onOrder === undefined ? null : (
        <Menu
          label={t('ledger.order.now', { order: t(`ledger.order.${order}`) })}
          items={(Object.keys(ORDERS) as Order[]).map((id) => ({ id, label: t(`ledger.order.${id}`), ...(id === order ? { icon: Check } : {}), onSelect: () => onOrder(id) }))}
          trigger={(p) => (
            <Button variant="ghost" size="sm" icon={ArrowDownUp} {...p}>
              {compact ? null : t(`ledger.order.${order}`)}
            </Button>
          )}
        />
      )}
      {columns ? <Columns /> : null}
      {compact ? null : (
        <Button variant="ghost" size="sm" icon={CheckCheck} aria-pressed={selection.active} onClick={selection.active ? selection.clear : selection.start}>
          {t('ledger.pick')}
        </Button>
      )}
    </div>
  );
}

function Columns() {
  const t = useT();
  const { data: fields = [], refetch } = useFields({ includeInactive: true });
  const save = useCuadraMutation((c, x: { id: string; showInList: boolean }) => c.fields.update(x.id, { showInList: x.showInList }));
  const asked = useAsked((id: string, showInList: boolean) => save.mutateAsync({ id, showInList }), refetch);
  const id = useId();
  const anchor = `--lg-columns${id.replace(/[^a-zA-Z0-9]/g, '')}`;
  const active = fields.filter((f) => f.active);
  if (active.length === 0) return null;
  return (
    <>
      <Button variant="ghost" size="sm" icon={Columns3} popoverTarget={id} style={{ anchorName: anchor } as CSSProperties}>
        {t('ledger.columns')}
      </Button>
      <div id={id} popover="auto" role="group" aria-label={t('ledger.columns')} className="ui-pop lg-columns" style={{ positionAnchor: anchor } as CSSProperties}>
        {active.map((f) => (
          <Switch key={f.id} label={f.label} checked={asked.shown(f.id, f.showInList)} onChange={(on) => void asked.ask(f.id, on)} />
        ))}
      </div>
    </>
  );
}
