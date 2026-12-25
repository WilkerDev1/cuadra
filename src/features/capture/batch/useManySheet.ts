// Todo lo que sabe la hoja de «Anotar varios»: las filas, lo dicho para todas, el papel y lo que suma. Las pantallas solo
// pintan esto. Lo que se escribe queda en el borrador; deshacer vuelve a la hoja de antes del último cambio.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAccounts, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { useModule } from '../../../app/registry/hooks';
import { isOpenAccount, type AccountWithBalance, type CaptureDrafts, type CaptureSheetDraft, type Id, type Minor, type PaperItem, type PaperMode, type QuickKind } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatMoney, getLocale } from '../../../i18n/format';
import { useCurrency, useFillContext, useRequiredFields, useToday } from '../hooks';
import { parseAmountText } from '../logic/amount';
import { isoToDmy } from '../logic/dates';
import { categoryField } from '../logic/entry';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION } from '../logic/grid';
import { countSheet, gapOf, partsOf, type Gap } from '../logic/count';
import type { Reading } from '../logic/quick';
import { batchInput, readyRows, withCheck, type RowCheck } from '../logic/send';
import { COL_KIND, cellOf, aboutAll, commonOf, isBlank, readLine, readRow, rowsOf, spread, writeCell, writeKind, type LineContext, type ListField, type SheetContext, type SheetResult, type SheetRow } from '../logic/sheet';
import { useBatchCheck, useCompleting } from './useBatch';

export interface SheetPaper {
  id: string;
  name: string;
  /** Un texto pegado; sin él es una foto y su archivo está en `paperStore`. */
  text?: string;
}
export type SheetData = Omit<CaptureSheetDraft, 'rows' | 'papers'> & { rows: SheetRow[]; papers: SheetPaper[] };

const UNDO_STEPS = 50;
const NOTHING_SAVED: readonly PaperItem[] = [];

/** Lo que hubiera a medias en las dos pantallas de antes, puesto en la hoja. */
export function sheetFromDrafts(drafts: CaptureDrafts, start: { accountId: Id; date: string }, make: { id: () => string; money: (m: Minor) => string; fields: readonly ListField[] }): SheetData | null {
  const { sheet, grid, keypad } = drafts;
  if (sheet !== undefined) return { ...sheet, rows: sheet.rows.map((r) => ({ ...r, id: make.id() })) };
  const base = { label: '', mode: 'net' as const, values: {}, papers: [] };
  const half = (d: { batchId?: Id } | undefined) => (d?.batchId === undefined ? {} : { batchId: d.batchId });
  if (grid !== undefined && grid.rows.length > 0) return { ...base, ...half(grid), accountId: grid.accountId, date: grid.date, kind: grid.kind, label: grid.label, paper: grid.control, rows: grid.rows.map((cells) => ({ id: make.id(), cells: { ...cells, [COL_KIND]: grid.kind } })) };
  if (keypad !== undefined && keypad.lines.length > 0) {
    const rows = keypad.lines.map((l): SheetRow => ({
      id: make.id(),
      cells: {
        [COL_KIND]: keypad.kind, [COL_AMOUNT]: make.money(l.minor), [COL_DESCRIPTION]: l.description,
        ...Object.fromEntries(make.fields.flatMap((f) => (l.values[f.id] === undefined ? [] : [[f.id, cellOf(f, l.values[f.id]!, 'sí', 'no')]]))),
      },
    }));
    return { ...base, ...half(keypad), accountId: keypad.accountId, date: start.date, kind: keypad.kind, paper: keypad.control, rows };
  }
  return null;
}

export function useManySheet({ drafts, accountId: firstAccount, kind: firstKind, onDraft }: { drafts: CaptureDrafts; accountId: Id; kind: QuickKind; onDraft: (d: CaptureSheetDraft | undefined) => void }) {
  const t = useT('capture');
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const locale = getLocale();
  const all = useAccounts().data;
  const accounts = useMemo(() => (all ?? []).filter(isOpenAccount), [all]);
  const fieldData = useFields().data;
  const fields = useMemo(() => (fieldData ?? []).filter((f) => f.active) as ListField[], [fieldData]);
  const { required, pending } = useRequiredFields();
  const { ctx: fill } = useFillContext(true);
  const taxes = useModule('taxes') ? fill?.taxes : undefined;
  const seq = useRef(0);
  const makeId = useCallback(() => `f${(seq.current += 1)}`, []);
  const money = useCallback((minor: Minor) => formatMoney(minor, { decimals: currency.minorDigits, hideSymbol: true }), [currency.minorDigits]);

  const [start] = useState(() => {
    const fresh: SheetData = { accountId: firstAccount, date: today, kind: firstKind, label: '', paper: '', mode: 'net', values: {}, rows: [], papers: [] };
    const found = sheetFromDrafts(drafts, { accountId: firstAccount, date: today }, { id: makeId, money, fields });
    // La cuenta del borrador, si todavía se puede anotar en ella.
    return { data: found === null ? fresh : { ...found, accountId: accounts.some((a) => a.id === found.accountId) ? found.accountId : firstAccount }, resumed: found !== null && found.rows.length > 0 };
  });
  const [data, setData] = useState<SheetData>(start.data);
  const [resumed, setResumed] = useState(start.resumed);
  const past = useRef<SheetData[]>([]);
  const latest = useRef(data);
  latest.current = data;

  /** Cambia la hoja. `quiet`: es parte de un cambio que ya se puede deshacer (cada tecla de una celda). */
  const change = useCallback((next: (d: SheetData) => SheetData, { quiet = false }: { quiet?: boolean } = {}) => {
    const now = latest.current;
    const after = next(now);
    if (after === now) return;
    if (!quiet) past.current = [...past.current.slice(1 - UNDO_STEPS), now];
    latest.current = after;
    setData(after);
  }, []);
  /** Guarda cómo está la hoja antes de empezar a escribir en una celda. */
  const mark = useCallback(() => {
    if (past.current.at(-1) !== latest.current) past.current = [...past.current.slice(1 - UNDO_STEPS), latest.current];
  }, []);
  const undo = useCallback((): boolean => {
    let before = past.current.pop();
    while (before === latest.current) before = past.current.pop();
    if (before === undefined) return false;
    latest.current = before;
    setData(before);
    return true;
  }, []);

  useEffect(() => {
    const { rows, papers, ...rest } = data;
    const written = rows.filter((r) => !isBlank(r));
    const nothing = written.length === 0 && papers.length === 0 && data.paper.trim() === '';
    onDraft(nothing ? undefined : { ...rest, papers, rows: written.map(({ cells, usual, declined, ask, photo, line, paper, taxes, proposal }) => ({ cells: { ...cells }, ...(usual === undefined ? {} : { usual: [...usual] }), ...(declined === undefined ? {} : { declined: [...declined] }), ...(ask === undefined ? {} : { ask }), ...(photo === undefined ? {} : { photo }), ...(line === undefined ? {} : { line }), ...(paper === undefined ? {} : { paper }), ...(taxes === undefined ? {} : { taxes }), ...(proposal === undefined ? {} : { proposal }) })) });
  }, [data, onDraft]);

  const yes = tGlobal('ui.yes');
  const no = tGlobal('ui.no');
  const ctx: SheetContext = useMemo(
    () => ({
      today, locale, minorDigits: currency.minorDigits, required, accounts, fields,
      shared: { accountId: data.accountId, date: data.date, values: data.values },
      ...(taxes === undefined ? {} : { taxes }),
      kindWord: (k) => tGlobal(`ui.kind.${k}`),
      transferWord: (from, to) => t('transfer.defaultDescription', { from, to }),
    }),
    [today, locale, currency.minorDigits, required, accounts, fields, data.accountId, data.date, data.values, taxes, t],
  );
  const line: LineContext = useMemo(
    () => ({ today, currency, accounts, fields, fill, accountId: data.accountId, shared: data.values, kind: data.kind, money, yes, no }),
    [today, currency, accounts, fields, fill, data.accountId, data.values, data.kind, money, yes, no],
  );
  // Con 300 filas, cada tecla cambia una: las demás conservan lo leído.
  const readRows = useMemo(() => {
    const done = new WeakMap<SheetRow, SheetResult>();
    return (rows: readonly SheetRow[]) =>
      rows.map((r) => {
        const known = done.get(r);
        if (known !== undefined) return known;
        const result = readRow(r, ctx);
        done.set(r, result);
        return result;
      });
  }, [ctx]);
  const read = useMemo(() => readRows(data.rows), [data.rows, readRows]);
  const category = categoryField(fields);

  // ── El papel y el libro ──
  // Con el lote guardado a medias, lo que queda se le añade: su cuenta, su total y su modo mandan, y lo suyo ya suma.
  const completing = useCompleting(ws, data.batchId);
  const batch = completing.batch;
  const accountId = batch?.accountId ?? data.accountId;
  const mode: PaperMode = batch === undefined ? data.mode : batch.paper.rule === 'unsigned' ? 'net' : batch.paper.rule;
  const saved = batch !== undefined && batch.activeCount > 0 ? batch.paper.items : NOTHING_SAVED;
  const fixed = batch?.paper.controlMinor ?? null;
  const typed = parseAmountText(data.paper, locale, currency.minorDigits);
  const paper = fixed !== null ? { status: 'ok' as const, minor: fixed, text: money(fixed), locked: true } : { ...typed, minor: typed.status === 'ok' ? typed.minor : null, text: data.paper, locked: false };
  const paperMinor = paper.minor;
  useEffect(() => {
    if (completing.lost) change(({ batchId: _, ...d }) => d, { quiet: true });
  }, [completing.lost, change]);

  const must = useMemo(() => [...(ctx.required ?? [])], [ctx.required]);
  const taxLabel = tGlobal('capture.transferTax.line', { rate: '{rate}' });
  const sendable = useMemo(() => readyRows(data.rows, read), [data.rows, read]);
  const written = useMemo(() => data.rows.filter((r) => !isBlank(r)).length, [data.rows]);
  const asked = useMemo(
    () =>
      sendable.length === 0 || completing.pending
        ? null
        : batchInput({ workspaceId: ws, batchId: data.batchId, accountId: data.accountId, date: data.date, label: '', paperMinor, mode, ready: sendable, leftOut: written - sendable.length, required: must, taxLabel }),
    [sendable, completing.pending, ws, data.batchId, data.accountId, data.date, paperMinor, mode, written, must, taxLabel],
  );
  const book = useBatchCheck(ws, asked, sendable);
  // Lo que volvió al guardar. Una fila que se cambia es otra: su motivo se va solo.
  const [refused, setRefused] = useState<ReadonlyMap<SheetRow, string>>(new Map());
  const marked = useCallback(
    (rows: readonly SheetRow[], list: readonly SheetResult[]) =>
      list.map((result, i) => {
        const row = rows[i]!;
        const why = refused.get(row);
        return withCheck(result, why === undefined ? book.checks.get(row) : { ...book.checks.get(row), refused: why } satisfies RowCheck);
      }),
    [refused, book.checks],
  );
  const results = useMemo(() => marked(data.rows, read), [data.rows, read, marked]);
  const count = useMemo(() => countSheet(results, accountId, mode, saved), [results, accountId, mode, saved]);
  // «Cuadra» solo cuando ya contestó el libro: hasta entonces sigue diciendo lo de antes.
  const shown = useRef<Gap>({ state: 'none', minor: 0 });
  const settled = book.settled && !completing.pending;
  const computed = gapOf(count, paperMinor);
  const gap = computed.state === 'square' && !settled && shown.current.state !== 'square' ? shown.current : computed;
  shown.current = gap;
  const parts = useMemo(() => partsOf(results, accountId, category?.id), [results, accountId, category?.id]);
  const hint = gap.state === 'over' || gap.state === 'short' ? book.hint : null;

  // La fila que se escribe en la tabla, leída ya como quedará al salir de ella. La cifra grande espera a que se termine;
  // el botón y el guardado no: anotar con ella a medio repartir la dejaría fuera.
  const [writing, setWriting] = useState<string | null>(null);
  const ghost = useMemo(() => {
    const row = writing === null ? undefined : data.rows.find((r) => r.id === writing);
    return row === undefined ? null : spread(row, line);
  }, [writing, data.rows, line]);
  const live = useMemo(() => {
    if (ghost === null) return { results, count, gap };
    const rows = data.rows.map((r) => (r.id === ghost.id ? ghost : r));
    const soon = marked(rows, readRows(rows));
    const sum = countSheet(soon, accountId, mode, saved);
    return { results: soon, count: sum, gap: gapOf(sum, paperMinor) };
  }, [ghost, results, count, gap.state, gap.minor, marked, readRows, data.rows, accountId, mode, saved, paperMinor]);

  const common = useMemo(() => commonOf(data.rows, fields), [data.rows, fields]);

  const edit = useCallback((id: string, next: (r: SheetRow) => SheetRow, opts?: { quiet?: boolean }) => change((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? next(r) : r)) }), opts), [change]);

  return {
    ws, ready: !pending && fieldData !== undefined && all !== undefined && !completing.pending,
    data, results, count, gap, live, ghost, setWriting, parts, common, paper, resumed, setResumed,
    /** La cuenta y el modo con los que se lee el papel; los del lote, si se está completando uno. */
    accountId, mode, completing: batch !== undefined, batchName: batch?.label, hint, settled,
    /** El total y el modo que se le dicen al guardar. */
    required: must, taxLabel,
    /** Lo que el libro no admitió: se enseña en su fila hasta que se cambie. */
    refuse: setRefused,
    /** La hoja como está ahora. */
    now: () => latest.current,
    accounts: accounts as readonly AccountWithBalance[], fields, category, currency, locale, money, today, ctx, line, makeId,
    change, edit, mark, undo,
    /** La fila como está ahora, aunque la pantalla no se haya vuelto a pintar. */
    peek: (id: string) => latest.current.rows.find((r) => r.id === id),
    set: <K extends keyof SheetData>(key: K, value: SheetData[K], opts?: { quiet?: boolean }) => change((d) => (d[key] === value ? d : { ...d, [key]: value }), opts),
    /** Lo de todas por campo. Lo que la costumbre hubiera puesto en una fila cede: lo dijo la persona. */
    share: (values: Record<Id, string>) =>
      change((d) => ({
        ...d, values,
        rows: d.rows.map((r) => {
          const over = r.usual?.filter((id) => (values[id] ?? '') !== '') ?? [];
          if (over.length === 0) return r;
          const { usual, ...row } = r;
          const left = usual!.filter((id) => !over.includes(id));
          return { ...row, cells: Object.fromEntries(Object.entries(r.cells).filter(([key]) => !over.includes(key))), ...(left.length === 0 ? {} : { usual: left }) };
        }),
      })),
    writeCell: (id: string, key: string, value: string, opts?: { quiet?: boolean }) => edit(id, (r) => writeCell(r, key, value), opts),
    writeKind: (ids: readonly string[], kind: QuickKind) => change((d) => ({ ...d, rows: d.rows.map((r) => (ids.includes(r.id) ? writeKind(r, kind, fields, ctx) : r)) })),
    /** Lo mismo en varias filas a la vez. */
    writeMany: (ids: readonly string[], key: string, value: string) => change((d) => ({ ...d, rows: d.rows.map((r) => (ids.includes(r.id) ? writeCell(r, key, value) : r)) })),
    confirm: (ids: readonly string[]) => change((d) => ({ ...d, rows: d.rows.map(({ ask, ...r }) => (ask === true && !ids.includes(r.id) ? { ...r, ask } : r)) })),
    remove: (ids: readonly string[]) => change((d) => ({ ...d, rows: d.rows.filter((r) => !ids.includes(r.id)) })),
    duplicate: (ids: readonly string[]) => change((d) => ({ ...d, rows: d.rows.flatMap(({ photo, ...r }) => { const own = photo === undefined ? r : { ...r, photo }; return ids.includes(r.id) ? [own, { ...r, id: makeId() }] : [own]; }) })),
    move: (id: string, by: -1 | 1) =>
      change((d) => {
        const at = d.rows.findIndex((r) => r.id === id);
        const to = at + by;
        if (at < 0 || to < 0 || to >= d.rows.length) return d;
        const rows = [...d.rows];
        [rows[at], rows[to]] = [rows[to]!, rows[at]!];
        return { ...d, rows };
      }),
    /** Un renglón escrito a mano. Devuelve las filas que añadió. */
    writeLine: (text: string, kind: QuickKind, kindSaid: boolean): SheetRow[] => {
      const added = readLine(text, { ...line, kind, kindSaid }).map((c): SheetRow => ({ id: makeId(), ...c }));
      if (added.length > 0) change((d) => ({ ...d, rows: [...d.rows.filter((r) => !isBlank(r)), ...added] }));
      return added;
    },
    readText: (reading: Reading, paper: string): SheetRow[] => {
      const all = aboutAll(reading, ctx);
      const added = rowsOf(reading, line, makeId, paper, all.drafts);
      change((d) => {
        // Lo que el papel dice de todas, solo si la hoja empieza con él y nadie dijo otra cosa.
        const first = d.rows.every(isBlank);
        return {
          ...d, rows: [...d.rows.filter((r) => !isBlank(r)), ...added],
          ...(first && all.date !== null && d.date === today && all.date <= today ? { date: all.date } : {}),
          ...(first && all.totalMinor !== null && d.paper === '' ? { paper: money(all.totalMinor) } : {}),
        };
      });
      return added;
    },
    add: (rows: readonly SheetRow[]) => change((d) => ({ ...d, rows: [...d.rows.filter((r) => !isBlank(r)), ...rows] })),
    clear: () => {
      setResumed(false);
      change(({ batchId: _, ...d }) => ({ ...d, label: '', paper: '', mode: 'net', values: {}, rows: [], papers: [] }));
    },
    dateCell: (iso: string) => ({ key: COL_DATE, value: isoToDmy(iso) }),
  };
}

export type ManySheet = ReturnType<typeof useManySheet>;
