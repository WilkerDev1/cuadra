import { ArrowLeft, Ellipsis, Lock, RotateCcw, Users } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useFields, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { sanPot, sanShare, type SanView } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, Dialog, HeroAmount, IconButton, List, ListItem, Menu, PageHeader, Skeleton } from '../../../ui';
import { NumberMark, shortDate, Track, useSanLine } from '../components/parts';
import { nextMove } from '../logic';
import '../sans.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { sanId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.san(ws, sanId));
  if (q.isError) return <><PageHeader title={t('sans.one')} /><Banner tone="info">{t('sans.missing')}</Banner></>;
  return q.data === undefined ? <Skeleton rows={8} /> : <San san={q.data} />;
}

function San({ san }: { san: SanView }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const line = useSanLine();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const holder = useFields().data?.find((f) => f.role === 'contact')?.options.find((o) => o.id === san.holderId)?.label;
  const [closing, setClosing] = useState(false);
  const { id, name, state, terms } = san;
  const base = `/e/${ws}/personas/sanes`;
  const share = sanShare(terms);
  const pot = sanPot(terms);
  const next = nextMove(san, today);
  const position = state === null ? 0 : state.owedMinor - state.owingMinor;

  const undoMove = (c: Parameters<Parameters<typeof useCuadraMutation<undefined, SanView>>[0]>[0], s: SanView) => c.transactions.void(s.moves[0]!.transactionId, tGlobal('sans.undoReason'));
  const put = useCuadraMutation((c, _: undefined) => c.sans.put(id), { successToast: (s) => ({ key: 'sans.toast.put', params: { amount: money(s.moves[0]?.amountMinor ?? share) } }), undo: undoMove });
  const receive = useCuadraMutation((c, _: undefined) => c.sans.receive(id), { successToast: (s) => ({ key: 'sans.toast.receive', params: { amount: money(s.moves[0]?.amountMinor ?? pot) } }), undo: undoMove });
  const close = useCuadraMutation((c, writeOff: boolean) => c.sans.close(id, { writeOff }), { successToast: { key: 'sans.toast.closed', params: { name } }, undo: (c) => c.sans.reopen(id) });
  const reopen = useCuadraMutation((c, _: undefined) => c.sans.reopen(id), { successToast: { key: 'sans.toast.reopened', params: { name } } });
  const askClose = () => (position === 0 ? close.mutate(false) : setClosing(true));

  const putButton = (variant: 'filled' | 'secondary') => (
    <Button size="lg" variant={variant} loading={put.isPending} onClick={() => put.mutate(undefined)}>
      {t('sans.put', { amount: money(Math.min(share, state!.toPutMinor)) })}
    </Button>
  );
  const receiveButton = (variant: 'filled' | 'secondary') => (
    <Button size="lg" variant={variant} loading={receive.isPending} onClick={() => receive.mutate(undefined)}>
      {t('sans.receive', { amount: money(Math.min(pot, state!.toReceiveMinor)) })}
    </Button>
  );
  const labelOf = (r: SanView['turns'][number]) => (r.mine ? t('sans.turn.you') : (r.name ?? t('sans.turn.number', { n: r.number })));

  return (
    <div className="sans san">
      <PageHeader
        lead={<IconButton icon={ArrowLeft} label={t('sans.back')} onClick={() => go(base)} />}
        title={name}
        actions={
          <Menu
            label={t('sans.more')}
            icon={Ellipsis}
            items={[
              { id: 'numbers', label: t('sans.numbers'), icon: Users, onSelect: () => go(`${base}/${id}/numeros`) },
              ...(san.closedAt === null
                ? [{ id: 'close', label: t('sans.close'), icon: Lock, onSelect: askClose }]
                : [{ id: 'reopen', label: t('sans.reopen'), icon: RotateCcw, onSelect: () => reopen.mutate(undefined) }]),
            ]}
          />
        }
      />
      <HeroAmount
        label={t(state === null ? 'sans.hand' : position > 0 ? 'sans.owed' : position < 0 ? 'sans.owing' : 'sans.even')}
        minor={state === null ? pot : Math.abs(position)}
        currency={currency}
        meta={line(san, today)}
      >
        <Track san={san} today={today} />
      </HeroAmount>

      {next === null ? null : (
        <div className="san-actions">
          {next === 'close' ? (
            <Button size="lg" variant="filled" loading={close.isPending} onClick={askClose}>
              {t('sans.close')}
            </Button>
          ) : next === 'receive' ? (
            <>
              {receiveButton('filled')}
              {state!.toPutMinor > 0 ? putButton('secondary') : null}
            </>
          ) : (
            putButton('filled')
          )}
        </div>
      )}

      <dl className="san-facts">
        <Fact label={t('sans.fact.quota')}><AmountText minor={terms.quotaMinor} currency={currency} neutral /></Fact>
        {state === null ? null : (
          <>
            <Fact label={t('sans.fact.put')}><AmountText minor={state.putMinor} currency={currency} neutral /></Fact>
            {state.toPutMinor === 0 ? null : <Fact label={t('sans.fact.toPut')}><AmountText minor={state.toPutMinor} currency={currency} neutral /></Fact>}
            {state.receivedMinor === 0 ? null : <Fact label={t('sans.fact.received')}><AmountText minor={state.receivedMinor} currency={currency} neutral /></Fact>}
            {state.toReceiveMinor === 0 ? null : <Fact label={t('sans.fact.toReceive')}><AmountText minor={state.toReceiveMinor} currency={currency} neutral /></Fact>}
          </>
        )}
        {holder === undefined ? null : <Fact label={t('sans.fact.holder')}>{holder}</Fact>}
      </dl>

      {san.board === null || san.board.late.length === 0 ? null : (
        <section className="sans-part" aria-labelledby="san-late">
          <h2 id="san-late" className="t-title-lg">{t('sans.late')}</h2>
          <List label={t('sans.late')}>
            {san.board.late.map((l) => {
              const turn = san.turns[l.number - 1]!;
              const to = `${base}/${id}/ronda/${l.rounds[0]}`;
              return (
                <ListItem
                  key={l.number}
                  lead={<NumberMark n={l.number} mine={turn.mine} past={false} />}
                  title={labelOf(turn)}
                  meta={t('sans.late.rounds', { n: l.rounds.length, list: new Intl.ListFormat('es').format(l.rounds.map(String)) })}
                  trailing={<AmountText minor={terms.quotaMinor * l.rounds.length} currency={currency} neutral />}
                  href={hrefOf(to)}
                  onOpen={() => go(to)}
                />
              );
            })}
          </List>
        </section>
      )}

      <section className="sans-part" aria-labelledby="san-turns">
        <h2 id="san-turns" className="t-title-lg">{t('sans.turns')}</h2>
        <List label={t('sans.turns')}>
          {san.turns.map((r) => {
            const round = san.board?.rounds[r.number - 1];
            const to = `${base}/${id}/ronda/${r.number}`;
            return (
              <ListItem
                key={r.number}
                lead={<NumberMark n={r.number} mine={r.mine} past={r.date < today} />}
                title={labelOf(r)}
                meta={r.date === today ? t('sans.turn.today') : shortDate(r.date, today)}
                {...(round !== undefined && round.state !== 'later' ? { trailing: <span className="num">{t('sans.turn.board', { n: terms.numbers - round.missing.length, total: terms.numbers })}</span> } : r.mine ? { trailing: <AmountText minor={pot} currency={currency} neutral /> } : {})}
                {...(round === undefined ? {} : { href: hrefOf(to), onOpen: () => go(to) })}
              />
            );
          })}
        </List>
      </section>

      {san.moves.length === 0 ? null : (
        <section className="sans-part" aria-labelledby="san-moves">
          <h2 id="san-moves" className="t-title-lg">{t('sans.moves')}</h2>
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
        </section>
      )}

      <Dialog
        open={closing}
        onClose={() => setClosing(false)}
        variant="destructive"
        title={t('sans.close.title', { name })}
        description={t(position > 0 ? 'sans.close.owed' : 'sans.close.owing', { amount: money(Math.abs(position)) })}
        confirmLabel={t('sans.close.confirm')}
        cancelLabel={t('sans.close.cancel')}
        confirmLoading={close.isPending}
        onConfirm={() => close.mutate(true, { onSettled: () => setClosing(false) })}
      />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
