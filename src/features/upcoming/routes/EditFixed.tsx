// Editar un fijo: lo ya registrado se queda como está; cambia lo que falta por venir.
import { useRef } from 'react';
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import type { SchedulePatch, ScheduleView } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Skeleton } from '../../../ui';
import { FixedForm } from '../components/FixedForm';
import { draftOfSchedule, patchInput, undoPatch } from '../logic/form';
import '../upcoming.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { scheduleId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.schedule(ws, scheduleId));
  if (q.isPending) return <Skeleton rows={7} />;
  if (q.data === undefined || q.data.workspaceId !== ws) return <Banner tone="info">{t('upcoming.missing')}</Banner>;
  return <Form key={q.data.id} schedule={q.data} />;
}

function Form({ schedule: s }: { schedule: ScheduleView }) {
  const sheet = useSheet();
  const initial = draftOfSchedule(s);
  const save = useCuadraMutation(
    async (c, patch: SchedulePatch) => {
      const m = await c.schedules.update(s.id, patch);
      return { ...m, value: { name: m.value.description, back: undoPatch(s, patch) } };
    },
    { successToast: (r) => ({ key: 'upcoming.toast.saved', params: { name: r.name } }), undo: (c, r) => c.schedules.update(s.id, r.back) },
  );
  const done = () => {
    sheet.setDirty(false);
    sheet.back();
  };
  // `saving` llega un instante tarde: dos Enter seguidos guardarían dos veces.
  const busy = useRef(false);
  return (
    <FixedForm
      initial={initial}
      original={s}
      saving={save.isPending}
      onSave={(draft, minor) => {
        const patch = patchInput(s, initial, draft, minor);
        if (Object.keys(patch).length === 0) return done();
        if (busy.current) return;
        busy.current = true;
        save.mutate(patch, { onSuccess: done, onSettled: () => (busy.current = false) });
      }}
    />
  );
}
