// Lo que ya está en el libro porque se aceptó o porque entró solo: sus filas, a tinta, y «Deshacer» para todo a la vez. Tras
// deshacerlo se quedan tachadas: no desaparece lo que pasó.
import type { ReactNode, Ref } from 'react';
import { Check, Undo2 } from 'lucide-react';
import type { AgentProposalPreview, Id } from '../../core';
import { useT } from '../../i18n';
import { Button, PencilCard, PencilRows } from '../../ui';
import { entryTarget } from '../data/undone';
import { useChangeContext } from '../record/ChangeHistory';
import { useUndoGroup } from '../record/useUndoGroup';
import { ThingRow } from './Thing';
import { titleOf, useReader } from './words';

/** Desde aquí «Deshacer» quedaría fuera de la vista. */
const MANY = 3;

export interface InkProps {
  ws: Id;
  preview: AgentProposalPreview;
  /** Lo que se deshace entero. `null`: no hay con qué. */
  group: Id | null;
  undone: boolean;
  /** Acaba de pasar a tinta. */
  play?: boolean;
  /** En vez de «Anotado»: a qué hora. */
  said?: ReactNode;
  onUndone?: () => void;
  ref?: Ref<HTMLElement> | undefined;
}

export function Ink({ ws, preview, group, undone, play = false, said, onUndone, ref }: InkProps) {
  const t = useT('assistant');
  const ctx = useChangeContext();
  const undo = useUndoGroup(ws, ctx);
  const view = useReader()(preview);
  const { things } = view;
  const word = undone ? 'undone' : things.length > 1 || things[0]?.deed === 'add' ? 'ink' : things[0]?.deed === 'void' ? 'ink.void' : 'ink.edit';
  return (
    <PencilCard
      ref={ref}
      state={undone ? 'undone' : 'ink'}
      top={things.length > MANY}
      play={play && !undone}
      label={titleOf(view)}
      quiet={
        <>
          <span className="ui-pencil__said" role={play ? 'status' : undefined}>
            {undone ? <Undo2 aria-hidden="true" /> : <Check aria-hidden="true" />}
            {undone || said === undefined ? t(word) : said}
          </span>
          {undone || group === null ? null : (
            <Button variant="ghost" loading={undo.isPending} onClick={() => undo.mutate(group, { onSuccess: () => onUndone?.() })}>
              {t('undo')}
            </Button>
          )}
        </>
      }
    >
      <PencilRows>
        {things.map((x) => {
          const entry = preview.entries.find((e) => e.id === x.id);
          return (
            <div key={x.id}>
              <ThingRow thing={x} done undone={undone} to={entry === undefined ? null : entryTarget(entry, ws)} />
            </div>
          );
        })}
      </PencilRows>
    </PencilCard>
  );
}
