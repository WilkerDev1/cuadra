import { useCurrency, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, Piece, TintMark } from '../../../ui';
import { lineOf, roundOf } from '../logic';
import { Givers } from './Givers';
import { useSanMoves } from './moves';
import { useSanLine } from './parts';
import { Wheel } from './Wheel';

/** Un san con sitio de sobra: su rueda, cuándo te toca y el siguiente paso sin entrar en él. `solo`: además, quién ha dado. */
export function SanPiece({ san, solo }: { san: SanView; solo: boolean }) {
  const t = useT();
  const go = useGo();
  const today = useToday();
  const line = useSanLine();
  const currency = useCurrency();
  const moves = useSanMoves(san);
  const to = `/e/${useWorkspaceId()}/personas/sanes/${san.id}`;
  const holder = useFields().data?.find((f) => f.role === 'contact')?.options.find((o) => o.id === san.holderId)?.label;
  const { state, terms } = san;
  const position = state === null ? 0 : state.owedMinor - state.owingMinor;
  const { icon, tint } = thingMark('san');
  const kind = lineOf(san)?.kind;
  const mine = state?.nextMine ?? null;
  return (
    <Piece
      className="san-piece"
      tint={tint}
      mark={<TintMark icon={icon} tint={tint} />}
      name={san.name}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      {...(position === 0 ? {} : { amount: <AmountText minor={Math.abs(position)} currency={currency} size="m" neutral animate />, of: t(position > 0 ? 'sans.owed' : 'sans.owing') })}
      meta={[kind === 'hand' || (solo && kind === 'missing') ? t('sans.roundOf', { n: roundOf(san), total: terms.numbers }) : line(san, today)]}
      warn={kind === 'late' || kind === 'handLate'}
      facts={[
        ...(mine === null ? [] : [{ id: 'mine', label: t('sans.fact.mine'), value: formatShortDate(mine.date, today) }]),
        { id: 'quota', label: t('sans.fact.quota'), value: <AmountText minor={terms.quotaMinor} currency={currency} neutral /> },
        ...(holder === undefined ? [] : [{ id: 'holder', label: t('sans.fact.holder'), value: holder }]),
      ]}
      drawing={<Wheel san={san} />}
      actions={moves.length === 0 ? null : moves.map((m) => <Button key={m.id} variant="secondary" loading={m.loading} onClick={m.onSelect}>{m.label}</Button>)}
    >
      {solo ? <Givers san={san} /> : null}
    </Piece>
  );
}
