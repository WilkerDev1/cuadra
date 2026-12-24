// El botón de guardar dice qué va a pasar: cuántas entran, si cuadran o no, o qué falta antes. Lima solo cuando cuadra.
import { useT } from '../../../i18n';
import { Button } from '../../../ui';
import { unfinished } from '../logic/count';
import type { ManySheet } from './useManySheet';

export interface SaveButtonProps {
  sheet: ManySheet;
  onSave: () => void;
  onConfirm: () => void;
  /** Lleva a la primera que no está terminada. */
  onFix: () => void;
  onPaper: () => void;
  /** Hay algo a medio escribir: se añade antes de guardar, para no dejarlo fuera sin decirlo. */
  onAdd?: (() => void) | undefined;
  busy: boolean;
  error: string | null;
}

export function useSaveAction({ sheet, onSave, onConfirm, onFix, onPaper, onAdd }: Omit<SaveButtonProps, 'busy' | 'error'>): { label: string; variant: 'primary' | 'filled' | 'secondary'; run: () => void } | null {
  const t = useT('capture');
  const { paper, ghost } = sheet;
  const { count, gap } = sheet.live;
  const left = unfinished(count);
  const total = count.ready + left + count.asks;
  if (onAdd !== undefined) return { label: t('many.addThis'), variant: 'secondary', run: onAdd };
  if (total === 0) return null;
  if (count.asks > 0) return { label: t('many.confirm', { n: count.asks }), variant: 'filled', run: onConfirm };
  if (count.ready === 0) return { label: t('many.finish', { n: left }), variant: 'secondary', run: onFix };
  if (paper.status === 'invalid') return { label: t('many.fixPaper'), variant: 'secondary', run: onPaper };
  if (left > 0) return { label: t('many.saveSome', { n: count.ready, total }), variant: 'secondary', run: onSave };
  if (gap.state === 'square') return { label: t('many.save', { n: total }), variant: ghost === null ? 'primary' : 'filled', run: onSave };
  return gap.state === 'none' ? { label: t('many.save', { n: total }), variant: 'filled', run: onSave } : { label: t('many.saveOff', { n: total }), variant: 'secondary', run: onSave };
}

export function SaveButton(props: SaveButtonProps) {
  const action = useSaveAction(props);
  if (action === null) return null;
  return (
    <div className="bt-save">
      {props.error === null ? null : <p className="cap-error" role="alert">{props.error}</p>}
      <Button variant={action.variant} size="lg" fullWidth loading={props.busy} onClick={action.run} aria-keyshortcuts="Control+Enter" data-save="">
        {action.label}
      </Button>
    </div>
  );
}
