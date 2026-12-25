// Fusionar una opción en otra: pide el destino y muestra cuántos movimientos se mueven antes de hacerlo (F-36).
import { useEffect, useState } from 'react';
import type { Field, FieldOption } from '../../../core';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useT } from '../../../i18n';
import { Banner, Dialog, Field as FormField, FieldGroup, Select } from '../../../ui';
import { settingsDefs } from '../data';
import { defaultMergeTarget, mergeCandidates } from '../lib/merge';
import { useRun } from '../lib/useRun';

export function MergeDialog({ field, source, onClose }: { field: Field; source: FieldOption | null; onClose: () => void }) {
  return source === null ? null : <MergeBody key={source.id} field={field} source={source} onClose={onClose} />;
}

function MergeBody({ field, source, onClose }: { field: Field; source: FieldOption; onClose: () => void }) {
  const t = useT('settings');
  const ws = useWorkspaceId();
  const { run, error, busy } = useRun();
  const candidates = mergeCandidates(field.options, source.id);
  const similar = useCuadraQuery(settingsDefs.similarOptions(ws, field.id, source.label));
  const [target, setTarget] = useState<string>(() => defaultMergeTarget(candidates, []) ?? '');
  const similarData = similar.data;
  useEffect(() => {
    if (similarData !== undefined) setTarget(defaultMergeTarget(candidates, similarData) ?? '');
    // Solo al llegar las parecidas: lo que elija la persona después no se pisa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [similarData]);

  const targetOption = candidates.find((o) => o.id === target);
  const preview = useCuadraQuery(settingsDefs.mergePreview(ws, source)).data;

  const merge = async () => {
    if (targetOption === undefined) return;
    const r = await run(
      (c) => c.fields.mergeOptions(source.id, targetOption.id),
      ({ value: { movedCount, keptCount } }) => ({
        key: keptCount === 0 ? 'settings.merge.done' : 'settings.merge.doneKept',
        params: { n: movedCount, kept: keptCount, from: source.label, to: targetOption.label },
      }),
    );
    if (r.ok) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('merge.title', { name: source.label })}
      confirmLabel={t('merge.confirm')}
      onConfirm={() => void merge()}
      confirmLoading={busy}
    >
      <div className="set-dialog">
        {error === null ? null : <Banner tone="warn">{error}</Banner>}
        <FieldGroup>
          <FormField label={t('merge.target')}>
            <Select value={target} onChange={setTarget} options={candidates.map((o) => ({ value: o.id, label: o.label }))} />
          </FormField>
        </FieldGroup>
        <div className="set-merge" role="status">
          {targetOption === undefined || preview === undefined ? (
            <p>{t('merge.counting')}</p>
          ) : (
            <>
              {preview.moved === 0 && preview.kept > 0 ? null : <p>{t('merge.preview', { n: preview.moved, from: source.label, to: targetOption.label })}</p>}
              {preview.kept === 0 ? null : <p>{t('merge.kept', { n: preview.kept, to: targetOption.label })}</p>}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
