// De lo ensayado a palabras: qué cosas cambia y qué dice el botón que lo acepta.
import { useMemo } from 'react';
import type { AgentProposalPreview } from '../../core';
import { useT } from '../../i18n';
import { useAccounts, useMoneyFormat } from '../data/hooks';
import { warningText } from '../data/warningText';
import { useChangeContext } from '../record/ChangeHistory';
import { readProposal, type ProposalView } from './read';

export const titleOf = (v: ProposalView): string => v.things.map((x) => x.title).join(', ');

/** De lo ensayado a lo que se enseña, con las palabras de este espacio. */
export function useReader(): (preview: AgentProposalPreview) => ProposalView {
  const ctx = useChangeContext();
  const tw = useT('capture');
  const accounts = useAccounts({ includeArchived: true }).data;
  const money = useMoneyFormat();
  return useMemo(
    () => (preview) => readProposal(preview, ctx, preview.warnings.flatMap((w) => warningText(w, tw, { accounts: accounts ?? [], money }) ?? [])),
    [ctx, tw, accounts, money],
  );
}

/** El botón dice lo que hace, con su monto. */
export function useActionWord(view: ProposalView): string {
  const t = useT('assistant');
  const money = useMoneyFormat();
  const { things } = view;
  const [x] = things;
  if (x === undefined) return t('do.accept');
  if (things.length > 1) return things.every((y) => y.deed === 'add' && y.kind !== null) ? t('do.addMany', { n: things.length }) : t('do.acceptMany', { n: things.length });
  const amount = x.minor === null ? null : money(x.minor);
  switch (x.deed) {
    case 'add':
      return amount !== null && x.kind !== null ? t('do.add', { amount }) : t('do.create');
    case 'void':
      return amount === null ? t('do.voidIt') : t('do.void', { amount });
    case 'edit':
      if (amount !== null && x.wasMinor !== null) return t('do.fix', { amount });
      return x.lines.length === 1 && x.lines[0]!.path === 'contact:phone' ? t('do.phone') : t(x.lines.length === 1 ? 'do.saveOne' : 'do.saveMany');
    default:
      return t('do.accept');
  }
}
