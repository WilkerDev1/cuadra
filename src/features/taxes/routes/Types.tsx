// /e/:ws/ajustes/impuestos/tipos: a qué tipo de la DGII va cada categoría. Se elige una vez y vale para siempre.
import { useState } from 'react';
import { WandSparkles } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { resolveTo } from '../../../app/registry/links';
import { ControlRow, SettingGroup, SettingsPage } from '../../../app/settings';
import type { CategoryType } from '../../../core';
import { useT } from '../../../i18n';
import { Button, EmptyState, Select, Skeleton } from '../../../ui';
import { useFixes } from '../actions';
import { Failed } from '../components/bits';
import { taxDefs, useTax } from '../data';
import { proposals, sidesOf, typeOf, type Side } from '../model';
import { useTypeOptions } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const act = useReversible();
  const q = useTax(taxDefs.categories(ws));
  const [busy, setBusy] = useState(false);
  const list = (q.data ?? []).filter((c) => c.active);
  const offered = proposals(list);
  const useAll = async () => {
    setBusy(true);
    await act(
      async () => {
        for (const p of offered) await cuadra.fiscal.setCategory(p.optionId, { [p.side === 'purchase' ? 'purchaseType' : 'incomeType']: p.type });
        return async () => {
          for (const p of offered) await cuadra.fiscal.setCategory(p.optionId, { [p.side === 'purchase' ? 'purchaseType' : 'incomeType']: null });
        };
      },
      { key: 'taxes.toast.types', params: { n: offered.length } },
    );
    setBusy(false);
  };
  const group = (side: Side) => {
    const rows = list.filter((c) => sidesOf(c).includes(side));
    // Lo que falta, delante.
    const sorted = rows.toSorted((a, b) => Number(typeOf(a, side) !== null) - Number(typeOf(b, side) !== null));
    return rows.length === 0 ? null : (
      <SettingGroup title={t(`taxes.types.${side}s`)}>
        {sorted.map((c) => <Row key={c.optionId} c={c} side={side} />)}
      </SettingGroup>
    );
  };
  return (
    <SettingsPage section="taxes" title={t('taxes.types.title')} wide back={{ to: resolveTo('workspace', 'ajustes/impuestos', ws), label: t('taxes.settings') }}>
      {q.isError ? <Failed retry={() => void q.refetch()} /> : q.data === undefined ? <Skeleton rows={8} /> : list.length === 0 ? <EmptyState message={t('taxes.types.empty')} /> : (
        <>
          {offered.length === 0 ? null : (
            <div className="tx-propose">
              <p>{t('taxes.types.propose', { n: offered.length })}</p>
              <Button variant="filled" icon={WandSparkles} loading={busy} onClick={() => void useAll()}>{t('taxes.types.useAll')}</Button>
            </div>
          )}
          {group('purchase')}
          {group('income')}
        </>
      )}
    </SettingsPage>
  );
}

function Row({ c, side }: { c: CategoryType; side: Side }) {
  const t = useT();
  const fixes = useFixes();
  const options = useTypeOptions(side);
  const value = typeOf(c, side);
  const save = (v: string) => void fixes.type(c.optionId, { [side === 'purchase' ? 'purchaseType' : 'incomeType']: v === '' ? null : Number(v) }, c.label);
  return (
    <ControlRow title={c.label} className="tx-type">
      <Select aria-label={t('taxes.types.of', { label: c.label })} value={value === null ? '' : String(value)} onChange={save} options={options} placeholder={t('taxes.types.none')} data-empty={value === null || undefined} />
    </ControlRow>
  );
}
