import { Lock, RotateCcw, Users } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useFields, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useOpenDetail } from '../../../app/registry/inspector';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { sanPot, type SanView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Detail, DetailData, DetailSection, Dialog, FEW, List, ListItem, Meter, Skeleton, TintMark, type DetailRow } from '../../../ui';
import { Givers } from '../components/Givers';
import { useSanMoves } from '../components/moves';
import { NumberMark, useSanLine, useTurnName } from '../components/parts';
import { Wheel } from '../components/Wheel';
import { nextMove, roundOf, splitRounds } from '../logic';
import '../sans.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { sanId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.san(ws, sanId));
  if (q.isError) return <Banner tone="info">{t('sans.missing')}</Banner>;
  return q.data === undefined ? <Skeleton rows={8} /> : <San san={q.data} />;
}

function San({ san }: { san: SanView }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const line = useSanLine();
  const nameOf = useTurnName();
  const format = useMoneyFormat();
  const currency = useCurrency();
  const holder = useFields().data?.find((f) => f.role === 'contact')?.options.find((o) => o.id === san.holderId)?.label;
  const [closing, setClosing] = useState(false);
  const { id, name, state, terms } = san;
  const base = `/e/${ws}/personas/sanes`;
  const pot = sanPot(terms);
  const position = state === null ? 0 : state.owedMinor - state.owingMinor;
  const money = (minor: number) => <AmountText minor={minor} currency={currency} neutral />;

  const moves = useSanMoves(san);
  const close = useCuadraMutation((c, writeOff: boolean) => c.sans.close(id, { writeOff }), { successToast: { key: 'sans.toast.closed', params: { name } }, undo: (c) => c.sans.reopen(id) });
  const reopen = useCuadraMutation((c, _: undefined) => c.sans.reopen(id), { successToast: { key: 'sans.toast.reopened', params: { name } } });
  const askClose = () => (position === 0 ? close.mutate(false) : setClosing(true));
  // Terminado, cerrarlo es lo que queda por hacer; antes, está tras ⋯.
  const done = nextMove(san, today) === 'close';
  const shut = { id: 'close', label: t('sans.close'), icon: Lock, onSelect: askClose };
  // Con su pieza al lado, la rueda y quién ha puesto ya se ven allí: aquí va lo que ella no dice.
  const beside = useOpenDetail() !== null;
  const open = useCuadraQuery(queryDefs.sans(ws, { includeClosed: true })).data?.filter((s) => s.closedAt === null) ?? [];
  const seen = beside && san.closedAt === null && open.length <= FEW;
  const { collected, coming } = splitRounds(san, today);
  const facts: DetailRow[] = [
    { id: 'hand', label: t('sans.hand'), value: money(pot) },
    { id: 'quota', label: t('sans.fact.quota'), value: money(terms.quotaMinor) },
    ...(state === null ? [] : [
      ...(state.receivedMinor === 0 ? [] : [{ id: 'received', label: t('sans.fact.received'), value: money(state.receivedMinor) }]),
      ...(state.toReceiveMinor === 0 ? [] : [{ id: 'toReceive', label: t('sans.fact.toReceive'), value: money(state.toReceiveMinor) }]),
    ]),
    ...(holder === undefined ? [] : [{ id: 'holder', label: t('sans.fact.holder'), value: holder, href: hrefOf(`/e/${ws}/personas/${san.holderId}`) }]),
  ];

  return (
    <Detail
      face={<TintMark {...thingMark('san')} />}
      kind={t('sans.one')}
      code={t('sans.roundOf', { n: roundOf(san), total: terms.numbers })}
      title={name}
      {...(position === 0 ? {} : { amount: <AmountText minor={Math.abs(position)} currency={currency} size="l" neutral animate /> })}
      meta={[position === 0 ? null : t(position > 0 ? 'sans.owed' : 'sans.owing'), line(san, today, true)].filter((x) => x !== null).join(' · ')}
      actions={[...moves, ...(done ? [{ ...shut, loading: close.isPending }] : [])]}
      more={[
        { id: 'numbers', label: t('sans.numbers'), icon: Users, onSelect: () => go(`${base}/${id}/numeros`) },
        ...(san.closedAt !== null ? [{ id: 'reopen', label: t('sans.reopen'), icon: RotateCcw, onSelect: () => reopen.mutate(undefined) }] : done ? [] : [shut]),
      ]}
      {...(seen ? {} : { media: <Wheel san={san} /> })}
    >
      {seen && open.length === 1 ? null : <Givers san={san} />}

      {state === null ? null : (
        <div className="san-mine">
          <dl>
            <div><dt>{t('sans.fact.put')}</dt><dd>{money(state.putMinor)}</dd></div>
            {state.toPutMinor === 0 ? null : <div><dt>{t('sans.fact.toPut')}</dt><dd>{money(state.toPutMinor)}</dd></div>}
          </dl>
          <Meter value={state.putMinor / (state.putMinor + state.toPutMinor)} />
        </div>
      )}

      {san.board === null || san.board.late.length === 0 ? null : (
        <DetailSection title={t('sans.late')}>
          <List label={t('sans.late')}>
            {san.board.late.map((l) => {
              const turn = san.turns[l.number - 1]!;
              const to = `${base}/${id}/ronda/${l.rounds[0]}`;
              return (
                <ListItem
                  key={l.number}
                  lead={<NumberMark n={l.number} mine={turn.mine} past={false} />}
                  title={nameOf(turn)}
                  meta={t('sans.late.rounds', { n: l.rounds.length, list: new Intl.ListFormat('es').format(l.rounds.map(String)) })}
                  trailing={<AmountText minor={terms.quotaMinor * l.rounds.length} currency={currency} neutral />}
                  href={hrefOf(to)}
                  onOpen={() => go(to)}
                />
              );
            })}
          </List>
        </DetailSection>
      )}

      <DetailData rows={facts} label={name} />

      {([['sans.collected', collected], ['sans.turns', coming]] as const).map(([title, turns]) =>
        turns.length === 0 ? null : (
          <DetailSection key={title} title={t(title)}>
            <List label={t(title)}>
              {turns.map((r) => {
                const round = san.board?.rounds[r.number - 1];
                const missing = title === 'sans.collected' ? (round?.missing.length ?? 0) : 0;
                const to = `${base}/${id}/ronda/${r.number}`;
                return (
                  <ListItem
                    key={r.number}
                    lead={<NumberMark n={r.number} mine={r.mine} past={title === 'sans.collected'} />}
                    title={nameOf(r)}
                    meta={[r.date === today ? t('sans.turn.today') : formatShortDate(r.date, today), missing === 0 ? null : t('sans.collected.missing', { n: missing })].filter((x) => x !== null).join(' · ')}
                    trailing={money(pot)}
                    {...(round === undefined ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
                  />
                );
              })}
            </List>
          </DetailSection>
        ),
      )}

      {san.moves.length === 0 ? null : (
        <DetailSection title={t('sans.moves')}>
          <List label={t('sans.moves')}>
            {san.moves.map((m) => (
              <ListItem
                key={m.transactionId}
                title={t(`sans.move.${m.kind}`)}
                meta={formatDate(m.date)}
                trailing={<AmountText minor={m.amountMinor} currency={currency} neutral />}
                href={hrefOf(`/e/${ws}/movimientos/${m.transactionId}`)}
                onOpen={() => go(`/e/${ws}/movimientos/${m.transactionId}`)}
              />
            ))}
          </List>
        </DetailSection>
      )}

      <Dialog
        open={closing}
        onClose={() => setClosing(false)}
        variant="destructive"
        title={t('sans.close.title', { name })}
        description={t(position > 0 ? 'sans.close.owed' : 'sans.close.owing', { amount: format(Math.abs(position)) })}
        confirmLabel={t('sans.close.confirm')}
        cancelLabel={t('sans.close.cancel')}
        confirmLoading={close.isPending}
        onConfirm={() => close.mutate(true, { onSettled: () => setClosing(false) })}
      />
    </Detail>
  );
}
