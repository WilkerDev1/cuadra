// Lo que se hace en la mesa. Cada cosa se ve al momento, dice qué pasó y deja «Deshacer»; las cifras las trae la respuesta
// del núcleo, que ya viene con el resumen: aquí no se suma nada.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import type { Undo } from '../../../app/data/useReversible';
import { useAccounts, useFields, usePushToast, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { playMoment, statementDone } from '../../../app/moments';
import { useModule } from '../../../app/registry/hooks';
import { useToday } from '../../../app/state/day';
import { DomainError, type Id, type IsoDate, type StatementLineView, type StatementRecordItem, type StatementSummary, type StatementView, type Tax } from '../../../core';
import { t as tGlobal } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { itemsOf, itemOf, offeredOf, withMark, withSolved, type RecordContext } from '../logic/desk';
import { useHistory } from './useHistory';

const NO_TAXES: readonly Tax[] = [];

export function useDesk(view: StatementView) {
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const client = useQueryClient();
  const pushToast = usePushToast();
  const today = useToday();
  const { id } = view.statement;
  const key = queryDefs.statement(ws, id).key;

  const account = useAccounts({ includeArchived: true }).data?.find((a) => a.id === view.statement.accountId);
  const spaceArchived = useWorkspace().data?.archivedAt != null;
  const fields = useFields().data;
  const category = fields?.find((f) => f.active && f.role === 'category' && f.type === 'list') ?? null;
  const closedThrough = useCuadraQuery(queryDefs.closing(ws)).data?.closing?.throughDate ?? null;
  const taxesOn = useModule('taxes');
  const taxes = useCuadraQuery({ ...queryDefs.taxes(ws), enabled: taxesOn }).data ?? NO_TAXES;

  /** Categorías cambiadas en la fila y aún sin anotar. */
  const [chosen, setChosen] = useState<ReadonlyMap<Id, Id | null>>(new Map());
  /** Por qué no entró cada línea. */
  const [failed, setFailed] = useState<ReadonlyMap<Id, string>>(new Map());
  const [busy, setBusy] = useState<ReadonlySet<Id> | 'all' | null>(null);
  /** Lo que se marcó aquí: la fila se queda donde estaba. */
  const [kept, setKept] = useState<ReadonlySet<Id>>(new Set());
  const ctx: RecordContext = useMemo(() => ({ categoryId: category?.id ?? null, chosen, closedThrough, today, taxes: taxesOn }), [category?.id, chosen, closedThrough, today, taxesOn]);

  const patch = useCallback((change: (v: StatementView) => StatementView) => client.setQueryData<StatementView>(key, (v) => (v === undefined ? v : change(v))), [client, id, ws]);
  const settle = (summary: StatementSummary, change: (v: StatementView) => StatementView = (v) => v) => patch((v) => ({ ...change(v), ...summary }));
  const reload = () => void client.invalidateQueries({ queryKey: key });
  const { warn, remember, undoLast, forget } = useHistory(id, reload);
  // Al salir de la mesa lo hecho ya no se deshace con `Z`; el aviso que siga a la vista, sí.
  useEffect(() => forget, [forget]);

  /** Hace algo y dice si salió. Mientras tanto, sus filas esperan. */
  const run = async (which: ReadonlySet<Id> | 'all', act: () => Promise<void>): Promise<boolean> => {
    setBusy(which);
    try {
      await act();
      return true;
    } catch (error) {
      warn(error);
      reload();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const record = async (lines: readonly StatementLineView[], items: readonly StatementRecordItem[], all = false): Promise<boolean> => {
    let entered = false;
    await run(all ? 'all' : new Set(lines.map((l) => l.id)), async () => {
      const { value } = await cuadra.reconciliation.record(id, items);
      setFailed(new Map(value.failed.map((f) => [f.lineId, errorMessage(new DomainError(f.code, f.details), tGlobal)])));
      if (value.failed.length > 0 && all) pushToast({ message: 'reconciliation.toast.partly', params: { count: value.failed.length }, tone: 'warn' });
      entered = value.done.length > 0;
      if (!entered) return;
      const solved = new Set(value.done.flatMap((d) => [d.lineId, ...(d.as === 'match' ? (lines.find((l) => l.id === d.lineId)?.proposal as { lineIds?: Id[] } | null)?.lineIds ?? [] : [])]));
      settle(value.summary, (v) => withSolved(v, solved, 'matched'));
      const only = value.done.every((d) => d.as === 'match') ? 'reconciliation.toast.matched' : value.done.some((d) => d.as === 'match') ? 'reconciliation.toast.accepted' : 'reconciliation.toast.recorded';
      remember(async () => settle((await cuadra.reconciliation.takeBack(id, value.done)).value), { key: only, params: { count: value.done.length } });
    });
    return entered;
  };

  const release = (line: StatementLineView): Promise<boolean> => {
    const lineIds = [line.id, ...line.groupLineIds];
    const transactionIds = line.movements.filter((m) => !m.voided).map((m) => m.id);
    return run(new Set(lineIds), async () => {
      settle((await cuadra.reconciliation.unmatch(id, lineIds)).value);
      // Con el monto cambiado ya no suman lo mismo: no hay pareja a la que volver.
      if (line.state === 'differs') pushToast({ message: 'reconciliation.toast.released', about: id });
      else remember(async () => settle((await cuadra.reconciliation.match(id, [{ lineIds, transactionIds }])).value), { key: 'reconciliation.toast.released' });
    });
  };

  const setAside = (line: StatementLineView, reason: string): Promise<boolean> =>
    run(new Set([line.id]), async () => {
      settle((await cuadra.reconciliation.ignore(id, [line.id], reason)).value, (v) => withSolved(v, new Set([line.id]), 'ignored'));
      remember(async () => settle((await cuadra.reconciliation.unignore(id, [line.id])).value), { key: 'reconciliation.toast.left' });
    });
  const bringBack = (line: StatementLineView): Promise<boolean> =>
    run(new Set([line.id]), async () => {
      settle((await cuadra.reconciliation.unignore(id, [line.id])).value);
      remember(async () => settle((await cuadra.reconciliation.ignore(id, [line.id], line.ignoredReason ?? '')).value), { key: 'reconciliation.toast.broughtBack' });
    });

  /** Marcar no avisa: la casilla y la diferencia ya lo dicen. Se deshace tocándola otra vez, o con `Z`. */
  const put = async (movementId: Id, on: boolean) => {
    void client.cancelQueries({ queryKey: key });
    setKept((k) => new Set(k).add(movementId));
    patch((v) => withMark(v, movementId, on));
    settle((await (on ? cuadra.reconciliation.mark(id, [movementId]) : cuadra.reconciliation.unmark(id, [movementId]))).value);
  };
  const mark = async (movementId: Id, on: boolean): Promise<void> => {
    try {
      await put(movementId, on);
      remember(() => put(movementId, !on));
    } catch (error) {
      warn(error);
      reload();
    }
  };
  /** Varios de una vez, con un solo «Deshacer». */
  const markSet = (act: () => Promise<StatementSummary>): Promise<boolean> =>
    run('all', async () => {
      const before = new Set((await cuadra.reconciliation.get(id)).marked.map((m) => m.id));
      settle(await act());
      const added = (await cuadra.reconciliation.get(id)).marked.filter((m) => !before.has(m.id)).map((m) => m.id);
      remember(async () => settle((await cuadra.reconciliation.unmark(id, added)).value), { key: 'reconciliation.toast.marked', params: { count: added.length } });
    });
  /** Todo lo libre hasta ese día. Con `beforeSeq`, de ese día solo lo que no está ya en la lista. */
  const markThrough = (date: IsoDate | undefined, beforeSeq?: number | null) => markSet(async () => (await cuadra.reconciliation.markBefore(id, date, beforeSeq)).value);
  const markAll = (ids: readonly Id[]) => {
    setKept((k) => new Set([...k, ...ids]));
    return markSet(async () => (await cuadra.reconciliation.mark(id, [...ids])).value);
  };

  const update = (next: Parameters<typeof cuadra.reconciliation.update>[1]): Promise<boolean> =>
    run('all', async () => {
      const { openingMinor, closingMinor, throughDate } = view.statement;
      // Al acortar la fecha el núcleo suelta lo marcado que queda después: deshacer lo vuelve a marcar.
      const until = next.throughDate;
      const dropped = until === undefined ? [] : view.marked.filter((m) => !m.voided && m.date > until).map((m) => m.id);
      settle((await cuadra.reconciliation.update(id, next)).value);
      remember(
        async () => {
          const back = await cuadra.reconciliation.update(id, { openingMinor, closingMinor, throughDate });
          settle((dropped.length === 0 ? back : await cuadra.reconciliation.mark(id, dropped)).value);
        },
        { key: dropped.length === 0 ? 'reconciliation.toast.updated' : 'reconciliation.toast.updatedUnmarked', params: { count: dropped.length } },
      );
    });

  const finish = (): Promise<boolean> =>
    run('all', async () => {
      const { value } = await cuadra.reconciliation.finish(id);
      patch((v) => ({ ...v, statement: value.statement }));
      const undo: Undo = () => cuadra.reconciliation.reopen(id);
      // Lo celebra la propia pantalla, y además queda cómo volver atrás.
      playMoment(statementDone(id, { name: view.accountName, date: formatShortDate(value.statement.throughDate, today) }));
      forget();
      remember(undo, { key: 'reconciliation.toast.finished' });
    });

  return {
    view, ctx, failed, busy, kept, category, taxes,
    card: account?.type === 'card',
    /** Se ve y no se cambia. */
    paused: spaceArchived ? ('space' as const) : account?.archivedAt != null ? ('account' as const) : null,
    waiting: (lineId: Id): boolean => busy === 'all' || busy?.has(lineId) === true,
    choose: (lineId: Id, optionId: Id | null) => {
      setChosen((m) => new Map(m).set(lineId, optionId));
      setFailed((m) => (m.has(lineId) ? new Map([...m].filter(([k]) => k !== lineId)) : m));
    },
    accept: (line: StatementLineView, own?: Partial<StatementRecordItem>) => record([line], [own === undefined ? offeredOf(line, ctx) : itemOf(line, ctx, own)]),
    acceptAll: (lines: readonly StatementLineView[]) => record(lines, itemsOf(lines, ctx), true),
    release, setAside, bringBack, mark, markThrough, markAll, update, finish, undoLast,
    today,
  };
}
export type Desk = ReturnType<typeof useDesk>;
