import { useCurrency, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { sanPot, type SanView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Piece, TintMark } from '../../../ui';
import { lineOf, nextMove } from '../logic';
import { useSanMoves } from './moves';
import { useSanLine } from './parts';
import { Numbers } from './Ten';

/** Un san con sitio de sobra: en qué va, su cuadro de números y el siguiente paso sin entrar en él. */
export function SanPiece({ san }: { san: SanView }) {
  const t = useT();
  const go = useGo();
  const today = useToday();
  const line = useSanLine();
  const currency = useCurrency();
  const { putButton, receiveButton } = useSanMoves(san);
  const to = `/e/${useWorkspaceId()}/personas/sanes/${san.id}`;
  const holder = useFields().data?.find((f) => f.role === 'contact')?.options.find((o) => o.id === san.holderId)?.label;
  const { state, terms } = san;
  const position = state === null ? 0 : state.owedMinor - state.owingMinor;
  const pot = sanPot(terms);
  const next = nextMove(san, today);
  const { icon, tint } = thingMark('san');
  const kind = lineOf(san)?.kind;
  const money = (minor: number) => <AmountText minor={minor} currency={currency} neutral />;
  return (
    <Piece
      tint={tint}
      mark={<TintMark icon={icon} tint={tint} />}
      name={san.name}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      amount={<AmountText minor={position === 0 ? pot : Math.abs(position)} currency={currency} size="m" neutral animate />}
      of={t(position > 0 ? 'sans.owed' : position < 0 ? 'sans.owing' : 'sans.hand')}
      meta={[line(san, today)]}
      warn={kind === 'late' || kind === 'handLate'}
      facts={[
        { id: 'quota', label: t('sans.fact.quota'), value: money(terms.quotaMinor) },
        ...(state === null || state.toReceiveMinor === 0 ? [] : [{ id: 'toReceive', label: t('sans.fact.toReceive'), value: money(state.toReceiveMinor) }]),
        ...(holder === undefined ? [] : [{ id: 'holder', label: t('sans.fact.holder'), value: holder }]),
      ]}
      drawing={<Numbers san={san} />}
      actions={next === 'put' ? putButton({ variant: 'secondary' }) : next === 'receive' ? receiveButton({ variant: 'secondary' }) : null}
    />
  );
}
