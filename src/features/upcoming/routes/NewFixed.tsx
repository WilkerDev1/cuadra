// Nuevo fijo: en blanco, con lo que diga la dirección o con lo que se vio repetido en el libro.
import { useRef } from 'react';
import { useSearchParams } from 'react-router';
import { undoAction } from '../../../app/data/answers';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { bornOf, useProposed } from '../../../app/proposals/useProposed';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { nextOccurrence, type Minor, type Mutation, type ScheduleRule } from '../../../core';
import { Skeleton } from '../../../ui';
import { FixedForm } from '../components/FixedForm';
import type { Made } from '../components/answers';
import { useIdeas } from '../components/Ideas';
import { askOf, createInput, draftOfIdea, draftOfProposed, emptyFixed, type FixedDraft, type ProposedFixed } from '../logic/form';
import '../upcoming.css';

export function Component() {
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const [params] = useSearchParams();
  const ask = askOf(params);
  const ideas = useIdeas();
  // «Cambiar» en una propuesta: llega con lo propuesto puesto.
  const { pending, proposed, onSaved } = useProposed();
  const sent = proposed === null ? null : bornOf<ProposedFixed>(proposed, /^audit\.(schedule|subscription)\.create$/);
  const create = useCuadraMutation(
    async (c, { draft, minor }: { draft: FixedDraft; minor: Minor }): Promise<Mutation<Made>> => {
      const input = createInput(draft, minor, ws, today);
      if (!draft.subscription) {
        const m = await c.schedules.create(input);
        return { ...m, value: { id: m.value.id, name: m.value.description, actionId: m.auditActionId } };
      }
      const { kind: _kind, toAccountId: _to, debtId: _debt, ...rest } = input;
      const first = nextOccurrence(input.rule as ScheduleRule, today);
      const m = await c.subscriptions.create({ ...rest, trialEndsOn: draft.trial ? (first?.date ?? null) : null });
      return { ...m, value: { id: m.value.scheduleId, name: m.value.description, actionId: m.auditActionId } };
    },
    { successToast: (s) => ({ key: 'upcoming.toast.created', params: { name: s.name } }), undo: undoAction },
  );
  // `saving` llega un instante tarde: dos Enter seguidos crearían dos.
  const busy = useRef(false);
  if (pending || (ask.idea !== undefined && ideas.isPending)) return <Skeleton rows={7} />;
  const idea = ideas.data?.find((i) => i.key === ask.idea);
  return (
    <FixedForm
      initial={sent !== null ? draftOfProposed(sent.born, sent.entry.changes.find((c) => c.path === 'subscription')?.new) : idea === undefined ? emptyFixed(today, ask) : draftOfIdea(idea, today)}
      saving={create.isPending}
      onSave={(draft, minor) => {
        if (busy.current) return;
        busy.current = true;
        create.mutate(
          { draft, minor },
          {
            onSuccess: () => {
              onSaved();
              sheet.setDirty(false);
              sheet.back();
            },
            onSettled: () => (busy.current = false),
          },
        );
      }}
    />
  );
}
