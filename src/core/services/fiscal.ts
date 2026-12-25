// `cuadra.fiscal` (ARCHITECTURE.md 3.16): el perfil, el mes, los archivos y las hojas, lo presentado, los e-CF y la
// numeración propia. Une las reglas de fiscal/do con el libro; aquí no se calcula ningún impuesto.
import { isIsoDate, monthRange } from '../dates';
import { DomainError } from '../errors';
import { consumerSummary, type ConsumerSummary } from '../fiscal/do/exports/f607';
import type { FilingFile, FilingForm, FilingProblem } from '../fiscal/do/exports/common';
import type { Obligation, ObligationKey } from '../fiscal/do/obligations';
import type { Ir17Sheet } from '../fiscal/do/sheets/ir17';
import type { It1Purchase, It1Sale } from '../fiscal/do/sheets/it1';
import type { VoidedRow } from '../fiscal/do/exports/f608';
import type { ForeignPaymentRow } from '../fiscal/do/exports/f609';
import { purchasesFor } from '../fiscal/do/exports/f606';
import type { SqlExecutor } from '../ports';
import { closedThrough } from '../integrity/period';
import { Money } from '../money';
import { receiptMissingSql } from '../sql/filter';
import { COLUMNS, insertSql, recordValues, selectColumns, toCurrency, type FilingRecord } from '../sql/rows';
import type { AppliesTo, Currency, EntityRef, Id, IsoDate, Minor, Mutation, Voucher } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { readEcf, saveEcf, type EcfReading, type SaveEcfInput } from './fiscal-ecf';
import { carriedInto, contentHash, documentsOf, figuresOf, fileOfMonth, fiscalMonth, ir17Of, isDeliverable, loadFilings, loadMonthBook, monthToFile, nextDue, toFiling, type Filing, type FiscalDocument, type FiscalMonth, type FormTotals } from './fiscal-month';
import { profileHistory, profileOn, saveProfile, wouldFile, type FiscalOutlook, type FiscalProfileInput, type StoredFiscalProfile } from './fiscal-profile';
import { addSequence, advanceSequences, closeSequence, loadSequences, voidUnused, type FiscalSequence, type NewSequence, type VoidedUnused } from './fiscal-sequences';
import { readWsSetting, writeWsSetting } from './settings';
import type { TransactionsService } from './transactions';
import { assertMaxLength, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './validation';
import { voucherRecord } from './voucher-store';
import type { VouchersService } from './vouchers';
import { requireWorkspace } from './workspaces';

/** Un problema del archivo y qué abrir para arreglarlo. */
export type FileProblem = FilingProblem & { ref: EntityRef | null };
export interface FiscalFile {
  form: FilingForm;
  period: string;
  fileName: string;
  /** null: hay algo con `severity: 'blocks'` en `problems`. */
  text: string | null;
  /** Solo el 608: lo que sí puede salir mientras a alguna fila le falta el motivo de la anulación. */
  draft?: string;
  problems: FileProblem[];
}
export interface FiscalFilePreview extends FiscalFile {
  count: number;
  /** null en el 608, que no suma nada. */
  totals: FormTotals | null;
  /** Las líneas tal como saldrían, sin el encabezado, qué abre cada una y de qué es. `doc: null`: no lo respalda nada (un anulado). */
  lines: Array<{ columns: string[]; ref: EntityRef | null; doc: FiscalDocument | null }>;
}

/** Todo lo del mes para el Excel de trabajo: `fiscalPackToSheets`. */
export interface FiscalPack {
  workspaceId: Id;
  currency: Currency;
  month: FiscalMonth;
  purchases: It1Purchase[];
  /** Todas las ventas, también las que no van al 607. */
  sales: It1Sale[];
  voided: VoidedRow[];
  foreign: ForeignPaymentRow[];
  consumers: ConsumerSummary;
  ir17: Ir17Sheet | null;
}

export interface CategoryType {
  optionId: Id;
  label: string;
  /** Si es de gastos, de ingresos o de los dos. */
  appliesTo: AppliesTo;
  active: boolean;
  /** 1 a 11, del 606. */
  purchaseType: number | null;
  /** 1 a 6, del 607. */
  incomeType: number | null;
}

export interface FileInput {
  obligation: ObligationKey;
  /** 'YYYY-MM', o 'YYYY' en las anuales. */
  period: string;
  status?: Filing['status'];
  /** Por defecto, hoy. */
  filedAt?: IsoDate;
  /** El número que dio la Oficina Virtual. */
  reference?: string;
  /** Solo IT-1: la casilla 34 que se declaró, si no es la que calcula Cuadra. El mes siguiente arrastra esta. */
  newCreditMinor?: Minor;
}

export interface FiscalService {
  /** El que vale ese día (por defecto, hoy). null: sin poner. */
  profile(workspaceId: Id, date?: IsoDate): Promise<StoredFiscalProfile | null>;
  profileHistory(workspaceId: Id): Promise<StoredFiscalProfile[]>;
  /**
   * Sin `from` corrige el vigente; con `from` empieza otro ese día. 'unknown' es «no sé» y null borra la respuesta. `since`
   * y el saldo con el que empezó valen en todas las versiones.
   */
  saveProfile(workspaceId: Id, input: FiscalProfileInput, opts?: { from?: IsoDate }): Promise<Mutation<StoredFiscalProfile>>;

  /** Lo que tocaría presentar ese mes con estas respuestas sobre lo que valía en él, sin guardar nada. */
  outlook(workspaceId: Id, input: FiscalProfileInput, month: string): Promise<FiscalOutlook>;

  /** A qué tipo de gasto o de ingreso va cada categoría. */
  categories(workspaceId: Id): Promise<CategoryType[]>;
  /** Cuántos movimientos pasarían a pedir comprobante al poner tipo de gasto a esas categorías. */
  newReceipts(workspaceId: Id, optionIds: readonly Id[]): Promise<number>;
  setCategory(optionId: Id, types: { purchaseType?: number | null; incomeType?: number | null }): Promise<Mutation<CategoryType>>;

  /** El mes que se está presentando: el pasado mientras le quede algo; si no, el que corre. */
  monthToFile(workspaceId: Id): Promise<string>;
  /** Lo primero que vence de hoy en adelante y no está presentado, hasta dentro de un año. null: nada, o no hay datos fiscales. */
  nextDue(workspaceId: Id): Promise<Obligation | null>;
  /** Todo lo del mes: plazos, ITBIS, retenciones y comprobantes por arreglar. */
  month(workspaceId: Id, month: string): Promise<FiscalMonth>;
  /** Los comprobantes y pagos que hay detrás de cada cifra del mes. */
  documents(workspaceId: Id, month: string): Promise<FiscalDocument[]>;
  preview(workspaceId: Id, form: FilingForm, month: string): Promise<FiscalFilePreview>;
  export(workspaceId: Id, form: FilingForm, month: string): Promise<FiscalFile>;
  /** La hoja del IT-1 está en `month().vat.sheet`. null: ese formulario no se conoce para ese mes. */
  ir17(workspaceId: Id, month: string): Promise<Ir17Sheet | null>;
  /** El resumen de facturas de consumo que se escribe a mano en la Oficina Virtual. */
  consumers(workspaceId: Id, month: string): Promise<ConsumerSummary>;
  pack(workspaceId: Id, month: string): Promise<FiscalPack>;

  /** El ITBIS que la tarjeta retuvo ese mes, como lo dice la Oficina Virtual. null: sin contestar. Devuelve lo que había. */
  setCardWithheld(workspaceId: Id, month: string, amountMinor: Minor | null): Promise<Mutation<Minor | null>>;

  /** De la más nueva a la más vieja. */
  filings(workspaceId: Id, opts?: { period?: string; obligation?: ObligationKey; includeVoided?: boolean }): Promise<Filing[]>;
  /** Marca algo como presentado. Volver a presentar es llamarlo otra vez: manda la última. */
  file(workspaceId: Id, input: FileInput): Promise<Mutation<Filing>>;
  /** Se marcó por error. */
  unfile(id: Id, reason: string): Promise<Mutation<Filing>>;
  /** Deshace `unfile`: vuelve lo que se anotó aquel día, con sus cifras. Si el libro cambió desde entonces, sigue diciéndolo. */
  restoreFiling(id: Id): Promise<Mutation<Filing>>;

  /** El enlace del QR o el XML entero. No guarda nada. */
  readEcf(workspaceId: Id, text: string): Promise<EcfReading>;
  saveEcf(workspaceId: Id, input: SaveEcfInput): Promise<Mutation<Voucher>>;

  sequences(workspaceId: Id): Promise<FiscalSequence[]>;
  addSequence(workspaceId: Id, input: NewSequence): Promise<Mutation<FiscalSequence>>;
  /** Dejar de usar un rango antes de que se acabe. */
  closeSequence(workspaceId: Id, prefix: string, from: number): Promise<Mutation<FiscalSequence>>;
  /** Números propios que se perdieron: van al 608 del mes de `date`. Dice cuántos anuló y cuáles ya estaban usados. */
  voidUnused(workspaceId: Id, input: { from: string; to: string; date: IsoDate; code: number }): Promise<Mutation<VoidedUnused>>;
}

/** Cómo se llama cada cosa en la DGII y la TSS. Es lo que queda escrito en el historial. */
const NAMES: Readonly<Record<ObligationKey, string>> = {
  tss: 'TSS', infotep: 'INFOTEP', ir3: 'IR-3', ir13: 'IR-13', ir17: 'IR-17', '606': '606', '607': '607', '608': '608', '609': '609', it1: 'IT-1', advance: 'Anticipo de ISR', ir1: 'IR-1', ir2: 'IR-2', assets: 'Impuesto a los activos',
  rst: 'RST', rst_quota: 'Cuota del RST',
};
/** Lo presentado lo firma alguien: su acción lleva la fila entera, y con ella se comprueba (integrity/verify.ts). */
const recordFiling = (ctx: UowCtx, row: FilingRecord, message: 'audit.filing.file' | 'audit.filing.restore'): Promise<unknown> =>
  ctx.audit.record(ctx.tx, {
    workspaceId: row.workspace_id, action: 'file', entityType: 'filing', entityId: row.id, accountId: null, batchId: null, message, params: { obligation: NAMES[row.obligation as ObligationKey], period: row.period },
    changes: [{ entityId: row.id, path: '*', new: Object.fromEntries(COLUMNS.filings.map((c) => [c, row[c]])) }],
  });

const STATUSES: readonly Filing['status'][] = ['filed', 'filed_zero', 'not_applicable'];

const fileOf = (f: FilingFile, refs: ReadonlyMap<Id, EntityRef>): FiscalFile => ({
  form: f.form, period: f.period, fileName: f.fileName, text: f.text, ...(f.draft === undefined ? {} : { draft: f.draft }), problems: f.problems.map((p) => ({ ...p, ref: p.id === null ? null : (refs.get(p.id) ?? null) })),
});

export function createFiscalService(deps: CoreDeps, transactions: Pick<TransactionsService, 'get' | 'create' | 'update'>, vouchers: Pick<VouchersService, 'attach' | 'update'>): FiscalService {
  const today = () => deps.clock.today();
  const read = <T>(workspaceId: Id, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> =>
    readTx(deps, async (tx) => {
      await requireWorkspace(tx, workspaceId);
      return fn(tx);
    });
  const write = <T>(workspaceId: Id, reason: string, fn: Parameters<typeof mutate<T>>[3]): Promise<Mutation<T>> =>
    mutate(deps, workspaceId, reason, async (ctx) => {
      if ((await requireWorkspace(ctx.tx, workspaceId)).archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
      return fn(ctx);
    });
  const categoryOf = (tx: SqlExecutor, where: string, id: Id) =>
    tx.all<{ workspace_id: Id; id: Id; label: string; applies_to: AppliesTo; active: number; purchase_type: number | null; income_type: number | null }>(
      `SELECT f.workspace_id, o.id, o.label, o.applies_to, o.deactivated_at IS NULL AS active, x.purchase_type, x.income_type FROM fields f JOIN field_options o ON o.field_id = f.id LEFT JOIN option_fiscal x ON x.option_id = o.id
       WHERE ${where} = ? AND f.role = 'category' AND o.merged_into_id IS NULL ORDER BY o.sort_order, o.id`, [id]);

  return {
    profile: (workspaceId, date) => read(workspaceId, (tx) => profileOn(tx, workspaceId, date ?? today())),
    profileHistory: (workspaceId) => read(workspaceId, (tx) => profileHistory(tx, workspaceId)),
    saveProfile: (workspaceId, input, opts = {}) => write(workspaceId, 'fiscal.saveProfile', (ctx) => saveProfile(ctx, workspaceId, input, opts.from)),

    categories: (workspaceId) =>
      read(workspaceId, async (tx) => (await categoryOf(tx, 'f.workspace_id', workspaceId)).map((r) => ({ optionId: r.id, label: r.label, appliesTo: r.applies_to, active: Number(r.active) === 1, purchaseType: r.purchase_type, incomeType: r.income_type }))),

    newReceipts: (workspaceId, optionIds) =>
      read(workspaceId, async (tx) => {
        const count = async (where: string, params: Record<string, string>) =>
          Number((await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM transactions t WHERE t.workspace_id = :ws AND t.status = 'active' AND ${where}`, { ws: workspaceId, ...params }))!.n);
        const after = await count(receiptMissingSql('t', 'SELECT value FROM json_each(:ids)'), { ids: JSON.stringify(optionIds) });
        return after - (await count(receiptMissingSql('t'), {}));
      }),

    async setCategory(optionId, types) {
      const [option] = await categoryOf(deps.driver, 'o.id', optionId);
      if (option === undefined) throw new DomainError('not_found', { entity: 'category', id: optionId });
      for (const [field, max] of [['purchaseType', 11], ['incomeType', 6]] as const) {
        const v = types[field];
        if (v != null && (!Number.isInteger(v) || v < 1 || v > max)) throw new DomainError('invalid_amount', { field, amount: v });
      }
      return write(option.workspace_id, 'fiscal.setCategory', async (ctx) => {
        const old = (await categoryOf(ctx.tx, 'o.id', optionId))[0]!;
        const next = {
          purchase_type: types.purchaseType === undefined ? old.purchase_type : types.purchaseType,
          income_type: types.incomeType === undefined ? old.income_type : types.incomeType,
        };
        const changes = (['purchase_type', 'income_type'] as const).filter((k) => old[k] !== next[k]).map((k) => ({ entityId: optionId, path: k, old: old[k], new: next[k] }));
        if (changes.length > 0) {
          await ctx.tx.run(
            'INSERT INTO option_fiscal (option_id, purchase_type, income_type, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (option_id) DO UPDATE SET purchase_type = excluded.purchase_type, income_type = excluded.income_type, updated_at = excluded.updated_at',
            [optionId, next.purchase_type, next.income_type, ctx.clock.now().toISOString()]);
          ctx.touch('option_fiscal');
          await ctx.audit.record(ctx.tx, { workspaceId: option.workspace_id, action: 'config', entityType: 'field_option', entityId: optionId, accountId: null, batchId: null, message: 'audit.fiscal.category', params: { label: old.label }, changes });
        }
        return { optionId, label: old.label, appliesTo: old.applies_to, active: Number(old.active) === 1, purchaseType: next.purchase_type, incomeType: next.income_type };
      });
    },

    outlook: (workspaceId, input, month) => read(workspaceId, (tx) => wouldFile(tx, workspaceId, input, month)),
    monthToFile: (workspaceId) => read(workspaceId, (tx) => monthToFile(tx, workspaceId, today())),
    nextDue: (workspaceId) => read(workspaceId, (tx) => nextDue(tx, workspaceId, today())),
    documents: (workspaceId, month) => read(workspaceId, async (tx) => documentsOf(await loadMonthBook(tx, workspaceId, month, today()))),
    month: (workspaceId, month) => read(workspaceId, (tx) => fiscalMonth(tx, workspaceId, month, deps.clock)),

    preview: (workspaceId, form, month) =>
      read(workspaceId, async (tx) => {
        const b = await loadMonthBook(tx, workspaceId, month, today());
        const { file, ids, totals } = fileOfMonth(form, b);
        const docs = new Map(documentsOf(b).map((d) => [d.id, d]));
        return {
          ...fileOf(file, b.rows.refs), count: file.count, totals,
          lines: file.content.split('\r\n').slice(1).map((line, i) => ({ columns: line.split('|'), ref: b.rows.refs.get(ids[i]!) ?? null, doc: docs.get(ids[i]!) ?? null })),
        };
      }),
    export: (workspaceId, form, month) =>
      read(workspaceId, async (tx) => {
        const b = await loadMonthBook(tx, workspaceId, month, today());
        return fileOf(fileOfMonth(form, b).file, b.rows.refs);
      }),
    ir17: (workspaceId, month) => read(workspaceId, async (tx) => ir17Of(await loadMonthBook(tx, workspaceId, month, today()))),
    consumers: (workspaceId, month) => read(workspaceId, async (tx) => consumerSummary(month, (await loadMonthBook(tx, workspaceId, month, today())).rows.sales)),
    pack: (workspaceId, month) =>
      readTx(deps, async (tx) => {
        const ws = await requireWorkspace(tx, workspaceId);
        const b = await loadMonthBook(tx, workspaceId, month, today());
        return {
          workspaceId, currency: toCurrency(ws), month: await fiscalMonth(tx, workspaceId, month, deps.clock), purchases: purchasesFor(month, b.rows.purchases), sales: b.rows.sales,
          voided: b.rows.voided, foreign: b.rows.foreign, consumers: consumerSummary(month, b.rows.sales), ir17: ir17Of(b),
        };
      }),

    setCardWithheld: (workspaceId, month, amountMinor) => {
      if (!isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
      if (amountMinor !== null && !Money.isValidAmount(amountMinor)) throw new DomainError('invalid_amount', { field: 'cardWithheld', amount: amountMinor });
      return write(workspaceId, 'fiscal.setCardWithheld', async (ctx) => {
        const all = await readWsSetting(ctx.tx, workspaceId, 'taxes.cardWithheld');
        const before = all[month] ?? null;
        // Mueve el IT-1 de ese mes y el saldo a favor de los que siguen.
        const closed = await closedThrough(ctx.tx, workspaceId);
        const { to } = monthRange(month);
        if (before !== amountMinor && closed !== null && to <= closed) throw new DomainError('period_closed', { date: to, throughDate: closed });
        const next = { ...all };
        if (amountMinor === null) delete next[month];
        else next[month] = amountMinor;
        await writeWsSetting(ctx, workspaceId, 'taxes.cardWithheld', next);
        if (before !== amountMinor) {
          await ctx.audit.record(ctx.tx, {
            workspaceId, action: 'config', entityType: 'workspace', entityId: workspaceId, accountId: null, batchId: null, message: 'audit.fiscal.card', params: { month },
            changes: [{ entityId: workspaceId, path: `taxes.cardWithheld:${month}`, old: before, new: amountMinor }],
          });
        }
        return before;
      });
    },

    filings: (workspaceId, opts = {}) => read(workspaceId, (tx) => loadFilings(tx, workspaceId, opts)),

    async file(workspaceId, input) {
      const { obligation, period, status = 'filed' } = input;
      const filedAt = input.filedAt ?? today();
      const reference = (input.reference ?? '').trim();
      assertMaxLength(reference, MAX_LABEL_LENGTH, 'label');
      if (NAMES[obligation] === undefined || !STATUSES.includes(status)) throw new RangeError(`obligación inválida: ${String(obligation)}, ${String(status)}`);
      const monthly = /^\d{4}-\d{2}$/.test(period);
      if (!isIsoDate(monthly ? `${period}-01` : `${period}-01-01`) || period.slice(0, 7) > today().slice(0, period.length) || (isDeliverable(obligation) && !monthly)) throw new DomainError('invalid_date', { field: 'period' });
      if (!isIsoDate(filedAt) || filedAt > today() || filedAt.slice(0, period.length) < period) throw new DomainError('invalid_date', { field: 'filedAt' });
      if (input.newCreditMinor !== undefined && (obligation !== 'it1' || !Number.isSafeInteger(input.newCreditMinor) || input.newCreditMinor < 0)) throw new DomainError('invalid_amount', { field: 'newCreditMinor', amount: input.newCreditMinor });
      return write(workspaceId, 'fiscal.file', async (ctx) => {
        let figures: Record<string, Minor> | null = null;
        let hash: string | null = null;
        // También de lo que no tocaba: si luego aparece algo en ese mes, se sabe que ya toca.
        if (isDeliverable(obligation)) {
          const b = await loadMonthBook(ctx.tx, workspaceId, period, today());
          hash = contentHash(obligation, b);
          figures = figuresOf(obligation, b, obligation === 'it1' ? (await carriedInto(ctx.tx, workspaceId, b)).amountMinor : 0);
          if (figures !== null && input.newCreditMinor !== undefined) figures = { ...figures, newCreditMinor: input.newCreditMinor };
        }
        const row: FilingRecord = {
          id: ctx.ids.next(), workspace_id: workspaceId, obligation, period, status, filed_at: filedAt, reference, content_hash: hash, voided_at: null, void_reason: null,
          created_at: ctx.clock.now().toISOString(), figures: figures === null ? null : JSON.stringify(figures),
        };
        await ctx.tx.run(insertSql('filings'), recordValues('filings', row));
        ctx.touch('filings');
        await recordFiling(ctx, row, 'audit.filing.file');
        return toFiling(row);
      });
    },

    async unfile(id, why) {
      const reason = why.trim();
      if (reason === '') throw new DomainError('reason_required');
      assertMaxLength(reason, MAX_NOTES_LENGTH, 'notes');
      const load = async (tx: SqlExecutor) => {
        const r = await tx.get<FilingRecord>(`SELECT ${selectColumns('filings')} FROM filings WHERE id = ?`, [id]);
        if (r === undefined) throw new DomainError('not_found', { entity: 'filing', id });
        if (r.voided_at !== null) throw new DomainError('already_voided', { id });
        return r;
      };
      return write((await load(deps.driver)).workspace_id, 'fiscal.unfile', async (ctx) => {
        const r = await load(ctx.tx);
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE filings SET voided_at = ?, void_reason = ? WHERE id = ?', [now, reason, id]);
        ctx.touch('filings');
        await ctx.audit.record(ctx.tx, {
          workspaceId: r.workspace_id, action: 'void', entityType: 'filing', entityId: id, accountId: null, batchId: null, message: 'audit.filing.void',
          params: { obligation: NAMES[r.obligation as ObligationKey], period: r.period, reason }, changes: [{ entityId: id, path: 'voided_at', old: null, new: now }],
        });
        return toFiling({ ...r, voided_at: now, void_reason: reason });
      });
    },

    async restoreFiling(id) {
      const load = async (tx: SqlExecutor) => {
        const r = await tx.get<FilingRecord>(`SELECT ${selectColumns('filings')} FROM filings WHERE id = ?`, [id]);
        if (r === undefined) throw new DomainError('not_found', { entity: 'filing', id });
        return r;
      };
      return write((await load(deps.driver)).workspace_id, 'fiscal.restoreFiling', async (ctx) => {
        const r = await load(ctx.tx);
        // Lo quitado no se toca nunca más: vuelve una copia, con la fecha en que se anotó para que ocupe su mismo sitio.
        const live = await ctx.tx.get('SELECT 1 FROM filings WHERE workspace_id = ? AND obligation = ? AND period = ? AND created_at = ? AND voided_at IS NULL', [r.workspace_id, r.obligation, r.period, r.created_at]);
        if (r.voided_at === null || live !== undefined) throw new DomainError('not_voided', { id });
        const row: FilingRecord = { ...r, id: ctx.ids.next(), voided_at: null, void_reason: null };
        await ctx.tx.run(insertSql('filings'), recordValues('filings', row));
        ctx.touch('filings');
        await recordFiling(ctx, row, 'audit.filing.restore');
        return toFiling(row);
      });
    },

    readEcf: (workspaceId, text) => read(workspaceId, (tx) => readEcf(tx, workspaceId, text, today())),
    saveEcf: (workspaceId, input) => saveEcf(deps, { transactions, vouchers }, workspaceId, input),

    sequences: (workspaceId) => read(workspaceId, (tx) => loadSequences(tx, workspaceId, today())),
    addSequence: (workspaceId, input) => write(workspaceId, 'fiscal.addSequence', (ctx) => addSequence(ctx, workspaceId, input)),
    closeSequence: (workspaceId, prefix, from) => write(workspaceId, 'fiscal.closeSequence', (ctx) => closeSequence(ctx, workspaceId, prefix, from)),
    voidUnused: (workspaceId, input) =>
      write(workspaceId, 'fiscal.voidUnused', (ctx) =>
        voidUnused(ctx, workspaceId, input, async (list) => {
          const at = ctx.clock.now().toISOString();
          const records = list.map((v) => ({ ...voucherRecord(ctx, workspaceId, { ...v, docDate: input.date, source: 'unused' }, at), voided_at: at, void_code: input.code }));
          await ctx.tx.runMany(insertSql('vouchers'), records.map((r) => recordValues('vouchers', r)));
          ctx.touch('vouchers');
          await advanceSequences(ctx, workspaceId, records);
          await ctx.audit.record(ctx.tx, {
            workspaceId, action: 'void', entityType: 'voucher', entityId: records[0]!.id, accountId: null, batchId: null, message: 'audit.fiscal.unused',
            params: { count: records.length, from: records[0]!.number!, to: records.at(-1)!.number! }, changes: records.map((r) => ({ entityId: r.id, path: 'voided_at', old: null, new: at })),
          });
        })),
  };
}
