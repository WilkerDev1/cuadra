// La mesa: lo que falta por cuadrar, las líneas del banco sin resolver y lo del libro que el banco no pasó. Todo se hace
// aquí, con el dedo o sin levantar las manos del teclado.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useCurrency } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useOpenDetail } from '../../../app/registry/inspector';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useListKeys } from '../../../app/state/useListKeys';
import type { DifferencePartCode, Id, StatementLineView, StatementRecordItem, StatementView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, Dialog, EmptyState, List, ListItem, LongList, Menu, prefersReducedMotion, type LongListHandle } from '../../../ui';
import { aboutOf, bookRows, byHand, clearLines, openLines } from '../logic/desk';
import { Asks } from './Asks';
import { Balance } from './Balance';
import { BookRow } from './BookRow';
import { FixSheet } from './FixSheet';
import { Folds } from './Folds';
import { accountOf, Head, Paused } from './Head';
import { LineRow, type Asking } from './LineRow';
import { useDesk } from './useDesk';

export function Desk({ view: v }: { view: StatementView }) {
  const t = useT();
  const go = useGo();
  const currency = useCurrency();
  const desk = useDesk(v);
  const detail = useOpenDetail();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [fixing, setFixing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const editable = desk.paused === null;
  const manual = byHand(v);
  const base = `/e/${v.statement.workspaceId}/conciliaciones/${v.statement.id}`;

  const lines = useMemo(() => openLines(v), [v]);
  const clear = useMemo(() => clearLines(lines, desk.ctx), [lines, desk.ctx]);
  const book = useMemo(() => bookRows(v, desk.kept), [v, desk.kept]);
  const byId = useMemo(() => new Map(v.missing.map((m) => [m.id, m])), [v.missing]);
  const mixed = clear.some((l) => l.proposal?.as === 'match');
  const allOf = mixed ? 'reconciliation.lines.allMixed' : 'reconciliation.lines.all';
  /** Lo marcado que sigue en su sitio. */
  const stayed = book.filter((r) => r.checked).length;
  const hinted = manual ? v.hints.find((h) => h.code !== 'opposite')?.transactionId : undefined;

  const discard = useCuadraMutation((c, id: Id) => c.reconciliation.discard(id), { successToast: 'reconciliation.toast.discarded' });

  const lineList = useRef<LongListHandle>(null);
  const bookList = useRef<LongListHandle>(null);
  const rows = useMemo(() => [...lines.map((l) => l.id), ...book.map((r) => r.movement.id)], [lines, book]);
  const lineOf = (id: Id | undefined) => lines.find((l) => l.id === id);
  const undoing = useRef(false);
  const keys = useListKeys({
    rows,
    // En una fila del libro, `Enter` marca: es lo mismo que tocarla.
    accept: '[data-accept], .rec-book button.ui-row__main',
    scrollTo: (i) => (i < lines.length ? lineList.current?.scrollTo(i) : bookList.current?.scrollTo(i - lines.length)),
    ...(!editable
      ? {}
      : {
          actions: {
            // Con una fila enfocada son suyas aunque no hagan nada: sueltas, `C` y `E` anotan un movimiento nuevo.
            c: ([id]) => keys.ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id ?? '')}"] [data-editable]`)?.click(),
            e: ([id]) => {
              const l = lineOf(id);
              if (l !== undefined) pair(l);
            },
            x: ([id]) => {
              const l = lineOf(id);
              if (l !== undefined) return l.state === 'pending' ? setAsking({ what: 'leave', line: l }) : undefined;
              const on = v.marked.some((m) => m.id === id);
              if (id !== undefined && (on || byId.has(id))) void desk.mark(id, !on);
            },
            z: () => {
              undoing.current = true;
              desk.undoLast();
            },
          },
        }),
  });

  const pair = (line: StatementLineView) => go(`${base}/emparejar/${line.id}`);

  // Si la fila que tenía el foco se va, o vuelve con «Deshacer», el teclado sigue en la lista y no en el fondo de la página.
  const seen = useRef(rows);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    const before = seen.current;
    seen.current = rows;
    const back = rows.find((id) => !before.includes(id));
    const gone = before.findIndex((id) => !rows.includes(id));
    if (back === undefined && gone < 0) return;
    const recover = undoing.current;
    undoing.current = false;
    const land = () => {
      if (back !== undefined) return keys.focus(back);
      const finish = keys.ref.current?.querySelector<HTMLElement>('[data-finish]');
      const next = rows[Math.min(gone, rows.length - 1)];
      if (finish != null && (lines.length === 0 || gone >= lines.length)) finish.focus();
      else if (next !== undefined) keys.focus(next);
      else keys.ref.current?.querySelector<HTMLElement>('h1')?.focus();
    };
    // Desde «Emparejar» el foco aún está en la ficha que se cierra: se espera a que la deje.
    const settle = (tries: number) => {
      const now = document.activeElement;
      if ((recover && back !== undefined) || now === null || now === document.body) land();
      else if (tries > 0 && keys.ref.current?.contains(now) !== true) frame.current = requestAnimationFrame(() => settle(tries - 1));
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => (frame.current = requestAnimationFrame(() => settle(90))));
  }, [rows]);
  // Marcar varios de una vez se lleva su propio botón: el foco va a «Terminar» o al título, no al fondo de la página.
  const bulk = useRef(false);
  useEffect(() => {
    if (desk.busy === 'all') return void (bulk.current = true);
    if (!bulk.current) return;
    bulk.current = false;
    let next = 0;
    const watch = (tries: number) => {
      const now = document.activeElement;
      if (now === null || now === document.body) (keys.ref.current?.querySelector<HTMLElement>('[data-finish]') ?? keys.ref.current?.querySelector<HTMLElement>('h1'))?.focus();
      else if (tries > 0) next = requestAnimationFrame(() => watch(tries - 1));
    };
    next = requestAnimationFrame(() => (next = requestAnimationFrame(() => watch(120))));
    return () => cancelAnimationFrame(next);
  }, [desk.busy]);
  /** Resuelta una, el foco pasa a la que ocupa su sitio; sin más líneas y en cero, a «Terminar». */
  const advance = (line: StatementLineView, act: () => Promise<boolean>) => {
    const at = lines.indexOf(line);
    const next = lines[at + 1] ?? lines[at - 1];
    void act().then((ok) => {
      if (!ok) return;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const now = document.activeElement;
          const loose = now === null || now === document.body || now.closest('dialog') !== null || (now as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset['row'] === line.id;
          if (!loose) return;
          const finish = next === undefined ? document.querySelector<HTMLElement>('[data-finish]') : null;
          if (finish !== null) finish.focus();
          else if (next !== undefined) keys.focus(next.id);
        }),
      );
    });
  };
  const accept = (line: StatementLineView, own?: Partial<StatementRecordItem>) => advance(line, () => desk.accept(line, own));
  // Lo que reciben las filas no cambia nunca: así solo se repinta la que cambió.
  const latest = useRef({ accept, pair, advance });
  latest.current = { accept, pair, advance };
  const acts = useMemo(
    () => ({
      onAccept: (line: StatementLineView) => latest.current.accept(line),
      onPair: (line: StatementLineView) => latest.current.pair(line),
      onDo: (line: StatementLineView, act: () => Promise<boolean>) => latest.current.advance(line, act),
      onAsk: setAsking,
    }),
    [],
  );

  const onPart = useCallback((code: DifferencePartCode) => {
    if (code === 'opening_gap' || code === 'file_gap') return setFixing(true);
    const at = document.getElementById(code === 'lines_ignored' ? 'rec-ignored' : code === 'unmarked' ? 'rec-book' : 'rec-lines');
    const fold = at?.querySelector('details');
    if (fold != null) fold.open = true;
    at?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    at?.querySelector<HTMLElement>('summary, h2')?.focus({ preventScroll: true });
  }, []);

  const folds = <Folds desk={desk} editable={editable} />;
  return (
    <div className="rec" ref={keys.ref}>
      <Head
        title={t('reconciliation.titleOf', { name: v.accountName })}
        to={accountOf(v)}
        {...(editable
          ? {
              actions: (
                <Menu
                  label={t('reconciliation.more')}
                  items={[
                    { id: 'fix', label: t('reconciliation.fix'), icon: Pencil, onSelect: () => setFixing(true) },
                    { id: 'discard', label: t('reconciliation.discard'), icon: Trash2, tone: 'danger', onSelect: () => setLeaving(true) },
                  ]}
                />
              ),
            }
          : {})}
      />
      <Paused desk={desk} />
      <Balance desk={desk} editable={editable} onFix={() => setFixing(true)} onFinish={() => void desk.finish()} onPart={onPart} />

      {lines.length === 0 ? null : (
        <section id="rec-lines" className="rec-part" aria-labelledby="rec-lines-h">
          <div className="rec-part__head">
            <h2 id="rec-lines-h" className="t-title-lg" tabIndex={-1}>
              {t('reconciliation.lines.title')} <span className="rec-count num">{lines.length}</span>
            </h2>
            {editable && clear.length > 1 ? (
              <Button variant="filled" loading={desk.busy === 'all'} onClick={() => void desk.acceptAll(clear)}>
                {t(allOf, { count: clear.length })}
              </Button>
            ) : null}
          </div>
          <LongList ref={lineList} items={lines} keyOf={(l) => l.id} label={t('reconciliation.lines.title')} estimate={72}>
            {(line, place) => (
              <LineRow desk={desk} line={line} editable={editable} about={byId.get(aboutOf(line) ?? '')} selected={detail?.endsWith(`/emparejar/${line.id}`) === true} {...acts} place={place} />
            )}
          </LongList>
        </section>
      )}
      {manual ? null : folds}
      {book.length === 0 && v.earlier === null ? (
        manual ? <EmptyState message={t('reconciliation.book.empty')} /> : null
      ) : (
        <section id="rec-book" className="rec-part" aria-labelledby="rec-book-h">
          <div className="rec-part__head">
            <h2 id="rec-book-h" className="t-title-lg" tabIndex={-1}>
              {t(manual ? 'reconciliation.book.byHand' : 'reconciliation.book.title')} {manual ? null : <span className="rec-count num">{v.missing.length + (v.earlier?.count ?? 0)}</span>}
              {manual || stayed === 0 ? null : <span className="rec-count"> · {t('reconciliation.book.marked', { count: stayed })}</span>}
            </h2>
            {/* Con archivo, marcarlo todo sería decir que pasó lo que el banco no trae. */}
            {editable && manual && v.missing.length > 1 ? (
              <Button variant="filled" loading={desk.busy === 'all'} onClick={() => void desk.markAll(v.missing.map((m) => m.id))}>
                {t('reconciliation.book.markAll', { count: v.missing.length })}
              </Button>
            ) : null}
          </div>
          <LongList ref={bookList} items={book} keyOf={(r) => r.movement.id} label={t(manual ? 'reconciliation.book.byHand' : 'reconciliation.book.title')}>
            {({ movement, checked }, place) => <BookRow desk={desk} movement={movement} checked={checked} editable={editable} solves={movement.id === hinted} place={place} />}
          </LongList>
          {v.earlier === null ? null : (
            <List label={t('reconciliation.earlier', { count: v.earlier.count, date: formatShortDate(v.earlier.throughDate, desk.today) })}>
              <div role="listitem">
                <ListItem
                  title={t('reconciliation.earlier', { count: v.earlier.count, date: formatShortDate(v.earlier.throughDate, desk.today) })}
                  trailing={<AmountText minor={v.earlier.amountMinor} currency={currency} neutral />}
                  href={hrefOf(movementsHref(v.statement.workspaceId, { accountIds: [v.statement.accountId], period: { preset: 'all' }, reconciled: false }))}
                  {...(editable
                    ? {
                        control: (
                          <Button size="sm" loading={desk.busy === 'all'} onClick={() => void desk.markThrough(v.earlier?.throughDate, v.earlier?.beforeSeq)}>
                            {t('reconciliation.earlier.mark')}
                          </Button>
                        ),
                      }
                    : {})}
                />
              </div>
            </List>
          )}
        </section>
      )}

      <Asks
        asking={asking}
        accountId={v.statement.accountId}
        onClose={() => setAsking(null)}
        onLeave={(line, reason) => {
          setAsking(null);
          advance(line, () => desk.setAside(line, reason));
        }}
        onRecord={(line, own) => {
          setAsking(null);
          accept(line, own);
        }}
      />
      {fixing ? <FixSheet desk={desk} onClose={() => setFixing(false)} /> : null}
      <Dialog
        open={leaving}
        onClose={() => setLeaving(false)}
        variant="destructive"
        title={t('reconciliation.discard.title')}
        description={t('reconciliation.discard.text')}
        confirmLabel={t('reconciliation.discard')}
        confirmLoading={discard.isPending}
        onConfirm={() => discard.mutate(v.statement.id, { onSuccess: () => go(accountOf(v), { replace: true }) })}
      />
    </div>
  );
}
