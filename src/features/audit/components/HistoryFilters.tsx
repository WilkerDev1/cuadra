// Los criterios del historial: qué se hizo, a qué, con quién y en qué cuenta. Cada toque se aplica al momento en la lista de detrás.
import type { ReactNode } from 'react';
import type { Account } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Chip, Sheet } from '../../../ui';
import { ACTION_GROUP_KEYS, NO_FILTERS, offeredAccounts, offeredThings, VIA_KEYS, type AuditFilters } from '../model';

/** Cualquier asistente, venga por donde venga. */
const ANY = 'any';

export interface HistoryFiltersProps {
  open: boolean;
  filters: AuditFilters;
  accounts: readonly Account[];
  modules: readonly string[];
  /** Si un asistente ha hecho algo en este espacio: sin eso, no se pregunta. */
  assisted: boolean;
  onChange: (filters: AuditFilters) => void;
  onClose: () => void;
}

export function HistoryFilters({ open, filters, accounts, modules, assisted, onChange, onClose }: HistoryFiltersProps) {
  const t = useT('auditlog');
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('filter.group')}
      footer={
        <div className="aud-filters__actions">
          <Button variant="ghost" size="lg" onClick={() => onChange({ ...NO_FILTERS, period: filters.period })}>
            {t('clear')}
          </Button>
          <Button variant="primary" size="lg" onClick={onClose}>
            {t('filter.see')}
          </Button>
        </div>
      }
    >
      <div className="aud-filters">
        <Choice title={t('filter.action')} options={ACTION_GROUP_KEYS.map((g) => ({ id: g, label: t(`group.${g}`) }))} value={filters.group} onChange={(group) => onChange({ ...filters, group })} />
        <Choice title={t('filter.thing')} options={offeredThings(modules, filters.thing).map((k) => ({ id: k, label: t(`thing.${k}`) }))} value={filters.thing} onChange={(thing) => onChange({ ...filters, thing })} />
        {assisted ? (
          <Choice
            title={t('filter.who')}
            options={[{ id: ANY, label: t('who.assistant') }, ...VIA_KEYS.map((v) => ({ id: v, label: t(`via.${v}`) }))]}
            value={!filters.assisted ? null : (filters.via ?? ANY)}
            onChange={(who) => onChange({ ...filters, assisted: who !== null, via: who === ANY ? null : who })}
          />
        ) : null}
        <Choice
          title={t('filter.account')}
          options={offeredAccounts(accounts, filters.accountId).map((a) => ({ id: a.id, label: a.archivedAt === null ? a.name : t('filter.archived', { name: a.name }) }))}
          value={filters.accountId}
          onChange={(accountId) => onChange({ ...filters, accountId })}
        />
      </div>
    </Sheet>
  );
}

/** Uno o ninguno: tocar el que está puesto lo quita. */
function Choice<T extends string>({ title, options, value, onChange }: { title: ReactNode; options: readonly { id: T; label: string }[]; value: T | null; onChange: (id: T | null) => void }) {
  return (
    <fieldset className="aud-filters__group">
      <legend>{title}</legend>
      <div className="aud-filters__chips">
        {options.map((o) => (
          <Chip key={o.id} selected={value === o.id} onClick={() => onChange(value === o.id ? null : o.id)}>
            {o.label}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}
