// Lo que lleva el informe, en una columna: cada ajuste dice cómo está y se abre en su sitio. Se aplica al instante.
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Account, Field, Id } from '../../core';
import { useToday } from '../../app/state/day';
import { useT } from '../../i18n';
import { Checkbox, PeriodPicker, Segmented, Switch } from '../../ui';
import { MAX_GROUPS, REPORT_PERIODS, groupableFields, joinNames, toggleLimited, type ReportConfig, type ReportForm } from './model';

export interface ConfigFormProps {
  config: ReportConfig;
  onChange: (next: ReportConfig) => void;
  accounts: readonly Account[];
  fields: readonly Field[];
  /** Por qué se reparte de verdad: sin elegir nada, el informe reparte por la categoría. */
  groupedBy: readonly Id[];
}

export function ConfigForm({ config, onChange, accounts, fields, groupedBy }: ConfigFormProps) {
  const t = useT('reports');
  const today = useToday();
  const dims = groupableFields(fields);
  const set = (patch: Partial<ReportConfig>) => onChange({ ...config, ...patch });
  const groups = config.groupByFieldIds.length === 0 ? groupedBy : config.groupByFieldIds;
  const chosen = accounts.filter((a) => config.accountIds.includes(a.id));

  return (
    <div className="rep-set">
      <Segmented<ReportForm>
        label={t('form.label')}
        fullWidth
        value={config.form}
        onChange={(form) => set({ form })}
        options={[
          { value: 'summary', label: t('form.summary') },
          { value: 'detailed', label: t('form.detailed') },
        ]}
      />
      <div className="rep-set__rows">
        <div className="rep-set__row">
          <span>{t('cfg.period')}</span>
          <PeriodPicker value={config.period} onChange={(period) => set({ period })} today={today} presets={REPORT_PERIODS} />
        </div>
        {accounts.length < 2 ? null : (
          <Pick label={t('cfg.accounts')} value={chosen.length === 0 || chosen.length === accounts.length ? t('cfg.accounts.all') : chosen.length === 1 ? chosen[0]!.name : t('cfg.accounts.some', { n: chosen.length })}>
            {accounts.map((a) => (
              <Checkbox
                key={a.id}
                label={a.name}
                checked={chosen.length === 0 || chosen.includes(a)}
                // Con todas puestas, quitar una deja las demás; volver a tenerlas todas es no elegir ninguna.
                onChange={() => {
                  const next = toggleLimited(chosen.length === 0 ? accounts.map((x) => x.id) : config.accountIds, a.id, accounts.length);
                  set({ accountIds: next.length === accounts.length ? [] : next });
                }}
              />
            ))}
          </Pick>
        )}
        {dims.length === 0 ? null : (
          <Pick label={t('cfg.group')} value={joinNames(dims.filter((f) => groups.includes(f.id)).map((f) => f.label))}>
            {dims.map((f) => {
              const on = groups.includes(f.id);
              return (
                <Checkbox
                  key={f.id}
                  label={f.label}
                  checked={on}
                  disabled={on ? groups.length === 1 : groups.length >= MAX_GROUPS}
                  onChange={() => set({ groupByFieldIds: toggleLimited(groups, f.id, MAX_GROUPS) })}
                />
              );
            })}
          </Pick>
        )}
        <div className="rep-set__row">
          <Switch label={t('cfg.voided')} checked={config.includeVoided} onChange={(includeVoided) => set({ includeVoided })} />
        </div>
        <div className="rep-set__row">
          <Switch label={t('cfg.signature')} checked={config.signature} onChange={(signature) => set({ signature })} />
        </div>
      </div>
    </div>
  );
}

function Pick({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <details name="rep-pick" className="rep-pick">
      <summary className="rep-set__row ui-state">
        <span>{label}</span>
        <strong>{value}</strong>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div role="group" aria-label={label}>{children}</div>
    </details>
  );
}
