// Poner la cuota y cobrar la mano: los mismos dos pasos en la ficha y en su pieza de la lista.
import { HandCoins, Wallet, type LucideIcon } from 'lucide-react';
import { useMoneyFormat } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useToday } from '../../../app/state/day';
import { sanPot, sanShare, type Cuadra, type SanView } from '../../../core';
import { useT } from '../../../i18n';
import { nextMove } from '../logic';

export interface SanMoveAction {
  id: 'put' | 'receive';
  label: string;
  icon: LucideIcon;
  loading: boolean;
  onSelect: () => void;
}

/** Lo que se puede hacer ahora en este san, lo primero delante. */
export function useSanMoves(san: SanView): SanMoveAction[] {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const { id, terms, state } = san;
  const share = sanShare(terms);
  const pot = sanPot(terms);
  const undo = (c: Cuadra, s: SanView) => c.sans.undoMove(id, s.moves[0]!.transactionId);
  const put = useCuadraMutation((c, _: undefined) => c.sans.put(id), { successToast: (s) => ({ key: 'sans.toast.put', params: { amount: money(s.moves[0]?.amountMinor ?? share) } }), undo });
  const receive = useCuadraMutation((c, _: undefined) => c.sans.receive(id), { successToast: (s) => ({ key: 'sans.toast.receive', params: { amount: money(s.moves[0]?.amountMinor ?? pot) } }), undo });
  const next = nextMove(san, today);
  if (state === null || next === null || next === 'close') return [];
  const puts: SanMoveAction = { id: 'put', label: t('sans.put', { amount: money(Math.min(share, state.toPutMinor)) }), icon: HandCoins, loading: put.isPending, onSelect: () => put.mutate(undefined) };
  if (next === 'put') return [puts];
  const takes: SanMoveAction = { id: 'receive', label: t('sans.receive', { amount: money(Math.min(pot, state.toReceiveMinor)) }), icon: Wallet, loading: receive.isPending, onSelect: () => receive.mutate(undefined) };
  return state.toPutMinor > 0 ? [takes, puts] : [takes];
}
