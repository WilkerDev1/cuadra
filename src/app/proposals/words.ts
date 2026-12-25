// De lo ensayado a palabras: qué cosas cambia y qué dice el botón que lo acepta.
import { useMemo } from 'react';
import type { AgentProposalPreview, Minor } from '../../core';
import { useT, type TFunction } from '../../i18n';
import { useAccounts, useMoneyFormat } from '../data/hooks';
import { warningText } from '../data/warningText';
import { useChangeContext } from '../record/ChangeHistory';
import { readProposal, type ProposalView, type ProposedThing } from './read';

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

/** Con qué verbo se acepta cada cambio: el de la pantalla donde se haría a mano. `{amount}`, su monto. */
const VERBS: Readonly<Record<string, string | ((x: ProposedThing) => string)>> = {
  'audit.schedule.create': 'createFixed',
  'audit.subscription.create': 'createSub',
  'audit.schedule.edit': 'saveChanges',
  'audit.schedule.skip': 'skip',
  'audit.schedule.unskip': 'unskip',
  'audit.schedule.link': 'link',
  'audit.schedule.pause': 'pause',
  'audit.schedule.resume': 'resume',
  'audit.schedule.end': 'end',
  'audit.schedule.reopen': 'reopen',
  'audit.subscription.cancel': 'cancelSub',
  'audit.subscription.mark': 'markSub',
  'audit.subscription.unmark': 'unmarkSub',
  'audit.subscription.trial': 'saveChanges',
  'audit.budget.set': (x) => (x.wasMinor === null ? 'setCap' : 'changeCap'),
  'audit.budget.clear': 'clearCap',
  'audit.budget.set_goal': (x) => (x.wasMinor === null ? 'setGoal' : 'changeGoal'),
  'audit.budget.clear_goal': 'clearGoal',
  'audit.goal.create': 'createPot',
  'audit.goal.edit': 'saveChanges',
  'audit.goal.put': 'put',
  'audit.goal.take': 'take',
  'audit.goal.close': 'closePot',
  'audit.goal.reopen': 'reopen',
  'audit.card.terms': 'cardTerms',
  'audit.card.clear': 'cardClear',
  'audit.account.create': 'createAccount',
  'audit.account.rename': 'saveChanges',
  'audit.account.edit': 'saveChanges',
  'audit.account.unarchive': 'unarchive',
  'audit.opening.create': 'opening',
  'audit.opening.edit': 'saveChanges',
  'audit.option.create': (x) => (x.category ? 'createCategory' : 'createOption'),
  'audit.option.rename': 'saveChanges',
  'audit.option.edit': 'saveChanges',
  'audit.option.deactivate': 'deactivate',
  'audit.option.reactivate': 'reactivate',
  'audit.field.create': 'createField',
  'audit.field.rename': 'saveChanges',
  'audit.field.edit': 'saveChanges',
  'audit.field.deactivate': 'deactivate',
  'audit.field.reactivate': 'reactivate',
  'audit.view.create': 'saveView',
  'audit.view.edit': 'saveChanges',
  'audit.view.remove': 'removeView',
  'audit.san.create': 'createSan',
  'audit.san.edit': 'saveChanges',
  'audit.san.member': 'names',
  'audit.san.paid': 'paid',
  'audit.san.unpaid': 'unpaid',
  'audit.san.put': 'sanPut',
  'audit.san.receive': 'sanReceive',
  'audit.san.close': 'closeSan',
  'audit.san.write_off': 'writeOff',
  'audit.san.reopen': 'reopen',
  'audit.invoice.create': 'draft',
  'audit.quote.create': 'draft',
  'audit.credit.create': 'draft',
  'audit.invoice.edit': 'saveChanges',
  'audit.quote.edit': 'saveChanges',
  'audit.credit.edit': 'saveChanges',
  'audit.cash.match': 'count',
  'audit.cash.count': 'count',
  'audit.cash.adjusted': 'count',
  'audit.cash.sold': 'count',
  'audit.question.ask': 'ask',
  'audit.question.answer': 'answer',
  'audit.question.close': 'closeQuestion',
  'audit.question.reopen': 'reopenQuestion',
};

/** Lo que solo cambia de estado no se ve en sus datos: en un renglón, donde no hay botón, hay que decirlo. */
const ACTS: ReadonlySet<string> = new Set(['skip', 'unskip', 'link', 'pause', 'resume', 'end', 'reopen', 'cancelSub', 'markSub', 'unmarkSub', 'closePot', 'unarchive', 'removeView', 'closeSan', 'closeQuestion', 'reopenQuestion']);

/** Lo que va a pasar o, ya en tinta, lo que pasó, con la frase del Historial si la hay. null si sus datos ya lo dicen. */
export function actWord(x: ProposedThing, done: boolean, t: TFunction): string | null {
  const verb = VERBS[x.message];
  if (typeof verb !== 'string' || !ACTS.has(verb)) return null;
  if (!done) return t(`do.${verb}`);
  return x.did ?? t(`done.${verb}`);
}

/** El botón dice lo que hace, con su monto. */
export function actionWord({ things }: Pick<ProposalView, 'things'>, t: TFunction, money: (minor: Minor) => string): string {
  const [x] = things;
  if (x === undefined) return t('do.accept');
  if (things.length > 1) return things.every((y) => y.deed === 'add' && y.kind !== null) ? t('do.addMany', { n: things.length }) : t('do.acceptMany', { n: things.length });
  const amount = x.minor === null ? null : money(x.minor);
  const verb = VERBS[x.message];
  if (verb !== undefined) return t(`do.${typeof verb === 'string' ? verb : verb(x)}`, { amount: amount ?? '' });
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

export function useActionWord(view: ProposalView): string {
  const t = useT('assistant');
  return actionWord(view, t, useMoneyFormat());
}
