// Lo que falta por cuadrar: la cifra por la que se abre la mesa, de qué está hecha y, en cero, «Terminar».
import { ChevronDown, Pencil } from 'lucide-react';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { useMoment } from '../../../app/moments';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { DifferencePartCode, StatementMovement } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, cx, HeroAmount, List, ListItem, Stamp } from '../../../ui';
import { byHand, olderThatOpens, partsOf, stated } from '../logic/desk';
import type { Desk } from './useDesk';

export interface BalanceProps {
  desk: Desk;
  editable: boolean;
  onFix: () => void;
  onFinish: () => void;
  /** Lleva a la sección donde se arregla esa parte. */
  onPart: (code: DifferencePartCode) => void;
}

export function Balance({ desk, editable, onFix, onFinish, onPart }: BalanceProps) {
  const t = useT();
  const currency = useCurrency();
  const { view: v, card, today } = desk;
  const listId = useId();
  const parts = partsOf(v);
  const older = editable ? olderThatOpens(v) : null;
  const movements = [...v.missing, ...v.marked, ...v.lines.flatMap((l) => l.movements)];
  const hints = byHand(v) ? [] : v.hints.flatMap((h) => {
    const movement = movements.find((m) => m.id === h.transactionId);
    return movement === undefined ? [] : [{ code: h.code, movement }];
  });
  // Si solo son las líneas de abajo, la lista ya lo dice.
  const canAsk = hints.length > 0 || parts.some((p) => p.code !== 'lines_pending');
  // Con líneas por resolver la lista de abajo ya es la respuesta. Cuando no queda ninguna y no cuadra, se dice sin pedirlo.
  const stuck = !byHand(v) && v.pendingLines === 0 && v.differenceMinor !== 0;
  const [asked, setAsked] = useState<boolean | null>(null);
  const open = canAsk && (asked ?? stuck);
  const play = useMoment('statement_balanced', v.statement.id) === 'play';
  const hero = useRef<HTMLDivElement>(null);
  const away = useAway(hero);
  const bank = stated(v.closingMinor, card);
  const squared = stated(v.reconciledMinor, card);
  const gap = Math.abs(v.differenceMinor);
  // Hacia qué lado, frente a lo cuadrado. En una tarjeta menos saldo es más deuda.
  const side = v.differenceMinor > 0 ? (card ? 'owedLess' : 'more') : card ? 'owedMore' : 'less';
  const why = canAsk ? (
    <Button variant="on-forest" size="sm" className={cx('rec-why', open && 'is-open')} icon={ChevronDown} aria-expanded={open} aria-controls={listId} onClick={() => setAsked(!open)}>
      {t('reconciliation.why')}
    </Button>
  ) : null;

  return (
    <>
      <div ref={hero} className="rec-balance">
        <HeroAmount
          className="rec-hero"
          label={t('reconciliation.gap')}
          minor={gap}
          currency={currency}
          {...(v.differenceMinor !== 0
            ? {
                meta: (
                  <>
                    <span>{t(`reconciliation.bank.${side}`)}</span>
                    {why}
                  </>
                ),
              }
            : !v.ready && v.pendingLines > 0
              ? { meta: t('reconciliation.linesLeft', { count: v.pendingLines }) }
              : {})}
        >
          <div className="rec-hero__side">
            <dl className="rec-facts">
              <div className="rec-fact">
                <dt>{t(bank.owed ? 'reconciliation.owedAt' : 'reconciliation.bankAt', { date: formatShortDate(v.statement.throughDate, today) })}</dt>
                {editable ? (
                  <button type="button" className="rec-fact__fix" aria-label={t('reconciliation.fix')} title={t('reconciliation.fix')} onClick={onFix}>
                    <Pencil aria-hidden="true" />
                  </button>
                ) : null}
                <dd>
                  <AmountText minor={bank.minor} currency={currency} size="m" neutral onForest />
                </dd>
              </div>
              <div className="rec-fact">
                <dt>{t('reconciliation.squared')}</dt>
                <dd>
                  <AmountText minor={squared.minor} currency={currency} size="m" neutral onForest animate />
                </dd>
              </div>
            </dl>
            {v.ready ? (
              <div className="rec-ready">
                <Stamp play={play} delay={350} size="3.5rem" />
                {editable ? (
                  <Button variant="primary" size="lg" data-finish="" loading={desk.busy === 'all'} onClick={onFinish}>
                    {t('reconciliation.finish')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </HeroAmount>
        {open ? (
          <div id={listId} className="rec-why__list">
            <List label={t('reconciliation.whyLabel')}>
              {hints.map((h) => (
                <Hint key={`${h.code}-${h.movement.id}`} {...h} desk={desk} editable={editable} />
              ))}
              {parts.map((p) => {
                // Si lo de antes suma justo eso, el arreglo es marcarlo y no corregir lo que dice el banco.
                const fix = p.code === 'opening_gap' ? older : null;
                return (
                  <div role="listitem" key={p.code}>
                    <ListItem
                      title={t(`reconciliation.part.${p.code}`, { count: p.count })}
                      trailing={<AmountText minor={p.amountMinor} currency={currency} neutral />}
                      onOpen={() => onPart(fix === null ? p.code : 'unmarked')}
                      wrap
                      {...(fix === null
                        ? { chevron: true }
                        : {
                            control: (
                              <Button variant="filled" size="sm" loading={desk.busy === 'all'} onClick={() => void desk.markThrough(fix.through)}>
                                {t('reconciliation.book.markAll', { count: fix.count })}
                              </Button>
                            ),
                          })}
                    />
                  </div>
                );
              })}
            </List>
          </div>
        ) : null}
      </div>
      <Compact desk={desk} shown={away} editable={editable} onFinish={onFinish} />
      <Spoken minor={gap} />
    </>
  );
}

/** Un movimiento que por sí solo explica la diferencia, con lo que hay que hacer a un toque. */
function Hint({ code, movement, desk, editable }: { code: 'mark' | 'unmark' | 'opposite'; movement: StatementMovement; desk: Desk; editable: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const to = hrefFor({ type: 'movement', id: movement.id }, ws);
  const inLine = desk.view.lines.some((l) => l.movements.some((m) => m.id === movement.id));
  return (
    <div role="listitem">
      <ListItem
        className="rec-hint"
        title={t(`reconciliation.hint.${code}`)}
        meta={`${movement.description} · ${formatShortDate(movement.date, desk.today)}`}
        trailing={<AmountText minor={movement.amountMinor} currency={currency} neutral />}
        href={hrefOf(to)}
        onOpen={() => go(to)}
        {...(!editable || code === 'opposite' || inLine
          ? {}
          : {
              control: (
                <Button variant="filled" size="sm" onClick={() => void desk.mark(movement.id, code === 'mark')}>
                  {t(`reconciliation.hint.do.${code}`)}
                </Button>
              ),
            })}
      />
    </div>
  );
}

/** La cifra, pegada arriba cuando la grande ya no se ve: al marcar abajo, se ve bajar a cero. */
function Compact({ desk, shown, editable, onFinish }: { desk: Desk; shown: boolean; editable: boolean; onFinish: () => void }) {
  const t = useT();
  const currency = useCurrency();
  const { view: v } = desk;
  return (
    <div className="rec-stick" data-on={shown || undefined} inert={!shown}>
      <div className="rec-stick__bar">
        <span className="rec-stick__label">{t('reconciliation.gap')}</span>
        <AmountText minor={Math.abs(v.differenceMinor)} currency={currency} size="m" neutral animate onForest />
        {v.ready && editable ? (
          <Button variant="primary" size="sm" loading={desk.busy === 'all'} onClick={onFinish}>
            {t('reconciliation.finish')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Quien no ve la cifra la oye al cambiar, cuando se queda quieta. */
function Spoken({ minor }: { minor: number }) {
  const t = useT();
  const money = useMoneyFormat();
  const [said, setSaid] = useState('');
  const first = useRef(minor);
  useEffect(() => {
    if (first.current === minor && said === '') return;
    const timer = setTimeout(() => setSaid(t('reconciliation.nowLeft', { amount: money(minor) })), 700);
    return () => clearTimeout(timer);
  }, [minor]);
  return (
    <p role="status" className="visually-hidden">
      {said}
    </p>
  );
}

/** ¿Ya no se ve? Mira solo cuando cruza el borde: no hay nada que calcular al desplazarse. */
function useAway(ref: RefObject<HTMLElement | null>): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = ref.current?.firstElementChild;
    if (el == null) return;
    const watch = new IntersectionObserver(([entry]) => entry !== undefined && setAway(!entry.isIntersecting && entry.boundingClientRect.top < 0), { rootMargin: '-64px 0px 0px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return away;
}
