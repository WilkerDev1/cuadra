// Poner la cuota y cobrar la mano: los mismos dos botones en la ficha y en su pieza de la lista.
import { useMoneyFormat } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { sanPot, sanShare, type Cuadra, type SanView } from '../../../core';
import { useT } from '../../../i18n';
import { Button, type ButtonProps } from '../../../ui';

export function useSanMoves(san: SanView) {
  const t = useT();
  const money = useMoneyFormat();
  const { id, terms, state } = san;
  const share = sanShare(terms);
  const pot = sanPot(terms);
  const undo = (c: Cuadra, s: SanView) => c.sans.undoMove(id, s.moves[0]!.transactionId);
  const put = useCuadraMutation((c, _: undefined) => c.sans.put(id), { successToast: (s) => ({ key: 'sans.toast.put', params: { amount: money(s.moves[0]?.amountMinor ?? share) } }), undo });
  const receive = useCuadraMutation((c, _: undefined) => c.sans.receive(id), { successToast: (s) => ({ key: 'sans.toast.receive', params: { amount: money(s.moves[0]?.amountMinor ?? pot) } }), undo });
  return {
    putButton: (look: Pick<ButtonProps, 'variant' | 'size'>) => (
      <Button {...look} loading={put.isPending} onClick={() => put.mutate(undefined)}>
        {t('sans.put', { amount: money(Math.min(share, state!.toPutMinor)) })}
      </Button>
    ),
    receiveButton: (look: Pick<ButtonProps, 'variant' | 'size'>) => (
      <Button {...look} loading={receive.isPending} onClick={() => receive.mutate(undefined)}>
        {t('sans.receive', { amount: money(Math.min(pot, state!.toReceiveMinor)) })}
      </Button>
    ),
  };
}
