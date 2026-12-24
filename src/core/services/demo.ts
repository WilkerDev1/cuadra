// Datos de ejemplo (ARCHITECTURE.md 3.5, 6). El plan determinista sale de src/core/demo; este servicio lo
// escribe SOLO con los servicios públicos del núcleo, para que lotes, importaciones e historial sean
// exactamente los que dejaría una persona usando la app:
//
//   1. templates.applyWithKeys: el espacio is_demo con cuentas, campos, vistas y saldos iniciales.
//   2. Estructura extra: accounts.create, fields.create y fields.addOption.
//   3. Movimientos en orden de fechas: batches.capture para cada tabla de captura (con su total de
//      control), importCsv.fromRows → preview → commit para cada hoja de Excel, y transactions.createMany
//      por bloques semanales (≤ 400 borradores) con el resto.
//   4. La historia: ediciones, anulaciones, restauraciones, lote anulado, fusión, renombre, campo
//      desactivado y cuenta archivada, con su acción de historial real.
//   5. Vistas guardadas extra y, si no había ninguno, un respaldo verificado hace 41 días (vencido).
//
// Todo corre con un reloj guionizado: cada acción queda fechada el día en que ocurre en el plan. Los
// eventos de cambio se acumulan y salen UNO por espacio al terminar (la UI no recalcula a cada bloque);
// el progreso se informa con onProgress. Si algo falla, el espacio se borra entero (workspaces.purge).
//
// Anotar así miles de movimientos tarda, sobre todo en un teléfono. Con un `demoBuilder` (un worker), cada libro se
// arma con los mismos servicios en una base aparte y entra entero en una sola transacción, con sus ids, su cadena y
// sus sellos (como al abrir la copia de un cliente). En cuanto entra el primero se puede usar; los que faltan quedan
// anotados en `sys.demo.pending`, que se actualiza en la misma transacción: cerrar a medias no deja nada a medio
// llenar, y al volver a abrir llegan (resume).
import { addDays, FixedClock } from '../dates';
import { countPlanTransactions, recordedOn, type DemoItem, type DemoPlan, type DemoProfileId, type DemoValue } from '../demo/plan';
import { DEMO_PROFILES, isDemoProfileId, type DemoProfile } from '../demo/profiles';
import { DomainError } from '../errors';
import { TABLE_NAMES, type ChangeListener, type EventBus, type TableName } from '../events';
import { chainHash, chainHead, groupBy, sealOf, type SealedMovement, type SealedTax, type SealedValue, type SealPair } from '../integrity/seal';
import { Money } from '../money';
import { runSeries, type Clock, type SqlExecutor, type SqlStep, type SqlValue } from '../ports';
import { resolveTemplateRecipe } from '../recipes';
import { COLUMNS, fieldValueToRecord, multiInsertColumnsSteps, multiInsertSteps, recordValues, toJson, type AuditChangeRecord, type AuditLogRecord } from '../sql/rows';
import type { Field, FieldValue, Id, IsoDate, Mutation, Tax, Timestamp, Transaction, Warning, Workspace } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { createAccountsService } from './accounts';
import { createAuditWriter, type AuditRecordInput } from './audit';
import { BACKUP_TABLES, DEMO_PENDING_KEY, enterMaintenance, insertRows, leaveMaintenance, LOCAL_ONLY_SQL, readTables, type BackupFile, type BackupTable } from './backup';
import { captureAuditEntry, createBatchesService, parseCaptureInContext, type CaptureInput } from './batches';
import { createDebtsService } from './debts';
import { extraUnits, seedClosing, seedCount, seedInvoices, seedProfileData, seedShares, seedStatement, type ExtrasContext } from './demo-extras';
import { fieldValue, lookup, taxOn, toValues, type Keys } from './demo-keys';
import { createFieldsService, insertOptionsTx } from './fields';
import { createImportCsvService, type Cell, type ColumnMapping } from './importCsv';
import { createReconciliationService } from './reconciliation';
import { createSansService } from './sans';
import { insertSchedule } from './schedules';
import { createSubscriptionsService } from './subscriptions';
import { createCardsService } from './cards';
import { createSettingsService } from './settings';
import { createTemplatesService } from './templates';
import {
  applyChangeInTx,
  batchAuditEntry,
  buildRestoreChange,
  buildUpdateChange,
  buildVoidChange,
  loadOne,
  prepareBatchInContext,
  type ChangeBuilder,
  type CreateManyDraft,
  type CreateManyInput,
} from './transactions';
import { loadWorkspaceContext } from './validation';
import { createViewsService } from './views';
import { insertVouchers, type NewVoucher } from './voucher-store';
import { createWorkspacesService } from './workspaces';

export type { DemoProfileId } from '../demo/plan';
export type { DemoProfile } from '../demo/profiles';

export interface DemoSeedResult {
  workspace: Workspace;
  /** Filas de `transactions` creadas (saldos iniciales y los dos lados de cada transferencia incluidos). */
  transactions: number;
  /** Lotes creados: tablas de captura, importaciones y bloques de la demo. */
  batches: number;
  /** Pasos de la historia aplicados (ediciones, anulaciones, fusiones…). */
  steps: number;
  /** Vistas guardadas que añadió la demo (además de las de la plantilla). */
  views: number;
}

export type DemoPhase = 'structure' | 'movements' | 'history' | 'done';

export interface DemoProgress {
  profile: DemoProfileId;
  phase: DemoPhase;
  /** Unidades hechas y totales de ESTE perfil (movimientos + pasos de historia + vistas + fijos y deudas). */
  done: number;
  total: number;
  /**
   * 0–1 de lo que falta para poder entrar. Nunca baja. Sin constructor es toda la carga (en seedAll, los cuatro
   * perfiles; en seed, el perfil); con él, el primer libro, que es lo único que se espera.
   */
  fraction: number;
}

export interface DemoSeedOptions {
  seed?: number;
  months?: number;
  /** El «hoy» del plan; por defecto, el del reloj. */
  anchor?: IsoDate;
  /** Se llama tras cada guardado (bloque, lote, paso): sirve para una barra de progreso. */
  onProgress?: (p: DemoProgress) => void;
  /** Cada libro, en cuanto está entero y se puede abrir; el primero, antes que ninguno. */
  onBook?: (made: Mutation<DemoSeedResult>) => void;
}

/** Un libro de ejemplo ya armado en otra base: sus filas (o su imagen SQLite entera), listas para entrar de una vez. */
export interface DemoBook {
  result: Mutation<DemoSeedResult>;
  tables: BackupFile['tables'];
  /** Imagen SQLite lista para adjuntar con `withAttachedImage` (WASM): evita leer y volver a enlazar filas por JS. */
  image?: Uint8Array;
  /** Tablas de `BACKUP_TABLES` que contienen al menos una fila en `image` (permite omitir las vacías al copiar). */
  nonEmptyTables?: readonly BackupTable[];
  /** La marca de «último respaldo comprobado» que deja la carga; solo se pone si el libro de destino no tiene una. */
  backupVerified: { value: string; updatedAt: Timestamp } | null;
}

export interface DemoBuildRequest {
  profile: DemoProfileId;
  /** El «hoy» del plan: el mismo para todos los libros de una carga, aunque alguno llegue otro día. */
  anchor: IsoDate;
  now: Timestamp;
  seed?: number;
  months?: number;
}

/** Arma un libro aparte: una base en blanco donde llama a `demo.build`. */
export type DemoBuilder = (request: DemoBuildRequest, onProgress: (p: DemoProgress) => void) => Promise<DemoBook>;

export interface DemoService {
  profiles(): DemoProfile[];
  /** Plan puro (sin escribir): para la vista previa y las pruebas de determinismo. Pide los libros al usarlo. */
  plan(profile: DemoProfileId, opts?: { seed?: number; months?: number; anchor?: IsoDate }): Promise<DemoPlan>;
  /** Crea un espacio nuevo is_demo=1 con ~14 meses que terminan en clock.today(). */
  seed(profile: DemoProfileId, opts?: DemoSeedOptions): Promise<Mutation<DemoSeedResult>>;
  /**
   * Los cuatro perfiles, en orden (colmado, despacho, personal, iglesia). Anotados aquí, si uno falla no queda
   * ninguno. Con constructor, los que ya entraron se quedan (puede que alguien los esté usando) y los demás no llegan.
   */
  seedAll(opts?: DemoSeedOptions): Promise<Array<Mutation<DemoSeedResult>>>;
  /** Para el constructor: lo anota en esta base, que debe estar en blanco, y devuelve sus filas (o la imagen SQLite). */
  build(profile: DemoProfileId, opts?: DemoSeedOptions & { image?: boolean }): Promise<DemoBook>;
  /** Los que todavía están por llegar, en el orden en que llegan. */
  pending(): Promise<DemoProfile[]>;
  /** Al abrir: trae lo que se quedó a medias; sin constructor, lo olvida. No falla. */
  resume(): Promise<void>;
}

/** Lo anotado en `sys.demo.pending`. */
interface Pending {
  profiles: DemoProfileId[];
  anchor: IsoDate;
  seed?: number;
  months?: number;
}

async function readPending(db: SqlExecutor): Promise<Pending | null> {
  const row = await db.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = ?", [DEMO_PENDING_KEY]);
  if (row === undefined) return null;
  const pending = JSON.parse(row.value) as Pending;
  return { ...pending, profiles: pending.profiles.filter(isDemoProfileId) };
}

async function writePending(db: SqlExecutor, pending: Pending, now: Timestamp): Promise<void> {
  if (pending.profiles.length === 0) {
    await db.run("DELETE FROM settings WHERE scope_id = '' AND key = ?", [DEMO_PENDING_KEY]);
    return;
  }
  await db.run(
    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?)
     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [DEMO_PENDING_KEY, JSON.stringify(pending), now],
  );
}

const requestOf = (profile: DemoProfileId, p: Pending, now: Timestamp): DemoBuildRequest => ({
  profile,
  anchor: p.anchor,
  now,
  ...(p.seed === undefined ? {} : { seed: p.seed }),
  ...(p.months === undefined ? {} : { months: p.months }),
});

/** Lo que este libro cambia en lo anotado: deja la cola (el primero de una carga) o se saca de ella (los demás). */
type Turn = { queue: Pending } | { claim: DemoProfileId } | null;

/** Bloques de movimientos sueltos: uno por semana, como mucho este número de borradores. */
export const DEMO_BLOCK_MAX = 400;

/**
 * Reloj que el servicio mueve paso a paso (fechas del plan); hora local fija dentro del día. Nunca pasa de
 * `limit` (el "ahora" real): lo de hoy que se anotaría "al cerrar la caja" queda un minuto antes de ahora.
 */
class ScriptClock implements Clock {
  private readonly inner = new FixedClock();
  constructor(private readonly limit: Date) {}
  at(date: IsoDate, minutes: number): void {
    this.inner.setToday(date); // mediodía local
    this.inner.advance(minutes * 60_000);
    const cap = this.limit.getTime() - 60_000;
    if (this.inner.now().getTime() > cap) this.inner.set(new Date(cap));
  }
  now(): Date {
    return this.inner.now();
  }
  today(): IsoDate {
    return this.inner.today();
  }
}

/** Bus que no avisa a nadie: junta las tablas tocadas para emitir UN evento al final. */
class BufferBus implements EventBus {
  readonly tables = new Set<TableName>();
  readonly size = 0;
  subscribe(_listener: ChangeListener): () => void {
    return () => undefined;
  }
  emit(e: { tables: readonly TableName[] }): void {
    for (const t of e.tables) this.tables.add(t);
  }
}

const ddmm = (d: IsoDate): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Lunes de la semana de `d` (clave del bloque semanal). */
function weekOf(d: IsoDate): string {
  const date = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

const withNotes = <T extends object>(draft: T, notes: string | undefined): T => (notes === undefined ? draft : { ...draft, notes });

function draftOf(keys: Keys, it: Extract<DemoItem, { t: 'tx' | 'transfer' }>, taxes: readonly Tax[]): CreateManyDraft {
  if (it.t === 'transfer') {
    return withNotes(
      {
        kind: 'transfer' as const,
        fromAccountId: lookup(keys.accounts, it.from, 'account'),
        toAccountId: lookup(keys.accounts, it.to, 'account'),
        amountMinor: it.amountMinor,
        date: it.date,
        description: it.description,
        values: toValues(keys, it.values),
      },
      it.notes,
    );
  }
  return withNotes(
    {
      accountId: lookup(keys.accounts, it.account, 'account'),
      kind: it.kind,
      amountMinor: it.amountMinor,
      date: it.date,
      description: it.description,
      values: toValues(keys, it.values),
      ...(it.taxes === undefined ? {} : { taxes: it.taxes.map((code) => ({ taxId: taxOn(taxes, code, it.date) })) }),
    },
    it.notes,
  );
}

/**
 * Hoja tipo Excel de un estado de cuenta: preámbulo del banco, una fila vacía, cabeceras y una fila por
 * movimiento con Débito/Crédito en texto es-DO ("12,500.00") y una columna por campo con valores.
 */
export function buildStatementSheet(
  it: Extract<DemoItem, { t: 'import' }>,
  fields: readonly Field[],
  currency: Workspace['currency'],
  /** Opción de lista por clave del plan → su id (para escribir la etiqueta actual en la celda). */
  optionId: (fieldKey: string, optionKey: string) => Id,
): { rows: Cell[][]; headers: string[]; fieldColumns: Array<{ field: Field; column: number }>; notesColumn: number | null } {
  const used = new Set(it.rows.flatMap((r) => Object.keys(r.values)));
  const cols = fields.filter((f) => used.has(f.key));
  const hasNotes = it.rows.some((r) => r.notes !== undefined);
  const headers = ['Fecha', 'Descripción', ...(hasNotes ? ['Notas'] : []), 'Débito', 'Crédito', ...cols.map((f) => f.label)];
  const base = hasNotes ? 3 : 2;
  const fmt = (minor: number) => Money.format(minor, { locale: 'es-DO', currency, display: 'none' });
  const cell = (f: Field, v: DemoValue | undefined): Cell => {
    if (v === undefined) return '';
    switch (f.type) {
      case 'list':
        return f.options.find((o) => o.id === optionId(f.key, String(v)))?.label ?? String(v);
      case 'bool':
        return v === true ? 'Sí' : 'No';
      case 'number':
        return typeof v === 'number' ? v : String(v);
      default:
        return String(v);
    }
  };
  const rows: Cell[][] = [...it.preamble.map((line) => [line]), [], headers];
  for (const r of it.rows) {
    rows.push([
      ddmm(r.date),
      r.description,
      ...(hasNotes ? [r.notes ?? ''] : []),
      r.kind === 'expense' ? fmt(r.amountMinor) : '',
      r.kind === 'income' ? fmt(r.amountMinor) : '',
      ...cols.map((f) => cell(f, r.values[f.key])),
    ]);
  }
  return { rows, headers, fieldColumns: cols.map((field, i) => ({ field, column: base + 2 + i })), notesColumn: hasNotes ? 2 : null };
}

export function createDemoService(deps: CoreDeps): DemoService {
  const workspaces = createWorkspacesService(deps);

  const plan: DemoService['plan'] = async (profile, opts = {}) => {
    const { planDemo } = await import('../demo');
    return planDemo(profile, {
      anchor: opts.anchor ?? deps.clock.today(),
      ...(opts.seed === undefined ? {} : { seed: opts.seed }),
      ...(opts.months === undefined ? {} : { months: opts.months }),
    });
  };

  const planUnits = (p: DemoPlan): number => countPlanTransactions(p) + p.steps.length + p.views.length + p.debts.length + p.schedules.length + p.cards.length + p.reconciled.length + extraUnits(p);

  let scratchTxDeferred = false;

  async function seedPlan(
    p: DemoPlan,
    report: (phase: DemoPhase, done: number, total: number) => void,
  ): Promise<Mutation<DemoSeedResult>> {
    const info = DEMO_PROFILES.find((x) => x.id === p.profile) as DemoProfile;
    const clock = new ScriptClock(deps.clock.now());
    const bus = new BufferBus();
    const scripted: CoreDeps = { ...deps, clock, events: bus, audit: createAuditWriter({ clock, ids: deps.ids }) };
    const templates = createTemplatesService(scripted);
    const accounts = createAccountsService(scripted);
    const fields = createFieldsService(scripted);
    const batches = createBatchesService(scripted);
    const importCsv = createImportCsvService(scripted);
    const views = createViewsService(scripted);
    const settings = createSettingsService(scripted);
    const debts = createDebtsService(scripted);
    const subscriptions = createSubscriptionsService(scripted);
    const sans = createSansService(scripted);
    const cards = createCardsService(scripted);
    const reconciliation = createReconciliationService(scripted);
    const total = planUnits(p);
    let done = 0;

    clock.at(p.start, -4 * 60); // 08:00 del primer día
    const applied = await templates.applyWithKeys(p.templateId, {
      name: p.workspace.name,
      ...(p.workspace.ownerName === undefined ? {} : { ownerName: p.workspace.ownerName }),
      openingBalances: p.openings,
      isDemo: true,
      ...(Object.keys(p.modules).length === 0 ? {} : { setup: { modules: p.modules } }),
    });
    const ws = applied.value.workspace;
    const workspaceId = ws.id;
    try {
      // ── Estructura extra ──
      const keys: Keys = {
        accounts: { ...applied.value.keyMap.accounts },
        fields: { ...applied.value.keyMap.fields },
        options: { ...applied.value.keyMap.options },
        types: {},
      };
      let transactionCount = Object.keys(p.openings).length;
      for (const a of p.extraAccounts) {
        const created = await accounts.create({ workspaceId, name: a.name, type: a.type, ...(a.icon === undefined ? {} : { icon: a.icon }), ...(a.opening ? { opening: a.opening } : {}) });
        keys.accounts[a.key] = created.value.id;
        if (a.opening) transactionCount += 1;
      }
      for (const f of p.extraFields) {
        const created = await fields.create({
          workspaceId,
          key: f.key,
          label: f.label,
          type: f.type,
          ...(f.appliesTo === undefined ? {} : { appliesTo: f.appliesTo }),
          ...(f.role === undefined ? {} : { role: f.role }),
          ...(f.options === undefined ? {} : { options: f.options.map((o) => ({ label: o.label })) }),
        });
        keys.fields[f.key] = created.value.id;
        for (const o of f.options ?? []) {
          const opt = created.value.options.find((x) => x.label === o.label);
          if (opt === undefined) throw new DomainError('not_found', { entity: 'option', field: f.key, key: o.key });
          keys.options[`${f.key}.${o.key}`] = opt.id;
        }
      }
      const extraOptionEntries = Object.entries(p.extraOptions).filter(([, opts]) => opts.length > 0);
      if (extraOptionEntries.length > 0) {
        await deps.driver.transaction(async (tx) => {
          const allFields = await tx.all<{ id: Id; label: string; type: string; role: string | null }>(
            'SELECT id, label, type, role FROM fields WHERE workspace_id = ?',
            [workspaceId],
          );
          const fieldById = new Map(allFields.map((f) => [f.id, f]));
          let head = await chainHead(tx, workspaceId);
          const auditLogRows: SqlValue[][] = [];
          const auditChangeRows: SqlValue[][] = [];
          const auditChainRows: SqlValue[][] = [];
          const now = clock.now().toISOString();
          for (const [fieldKey, opts] of extraOptionEntries) {
            const fieldId = lookup(keys.fields, fieldKey, 'field');
            const field = fieldById.get(fieldId);
            if (field === undefined) throw new DomainError('not_found', { entity: 'field', id: fieldId });
            if (field.type !== 'list') throw new DomainError('options_require_list_field', { fieldId, type: field.type });
            const inserted = await insertOptionsTx(
              { tx, clock, ids: deps.ids },
              fieldId,
              opts.map((o) => ({ label: o.label, ...(o.appliesTo === undefined ? {} : { appliesTo: o.appliesTo }) })),
            );
            for (let i = 0; i < opts.length; i++) {
              const record = inserted[i]!;
              keys.options[`${fieldKey}.${opts[i]!.key}`] = record.id;
              const actionId = deps.ids.next();
              const auditRecord: AuditLogRecord = {
                id: actionId,
                workspace_id: workspaceId,
                at: now,
                action: 'create',
                entity_type: 'option',
                entity_id: record.id,
                account_id: null,
                batch_id: null,
                message: field.role === 'contact' ? 'audit.contact.create' : 'audit.option.create',
                params: toJson(
                  field.role === 'contact'
                    ? { name: record.label }
                    : { label: record.label, fieldId, fieldLabel: field.label },
                ),
                meta: null,
              };
              const changeRecord: AuditChangeRecord = {
                action_id: actionId,
                ord: 0,
                entity_id: record.id,
                path: '*',
                old_value: null,
                new_value: toJson({ fieldId, label: record.label, color: record.color, appliesTo: record.applies_to }),
              };
              auditLogRows.push(recordValues('audit_log', auditRecord));
              auditChangeRows.push(recordValues('audit_log_changes', changeRecord));
              const pos = (head?.pos ?? 0) + 1;
              const prevHash = head?.hash ?? '';
              const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, [changeRecord], []);
              auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
              head = { pos, hash };
            }
          }
          await runSeries(tx, [
            ...multiInsertSteps('audit_log', auditLogRows, 200),
            ...multiInsertSteps('audit_log_changes', auditChangeRows, 200),
            ...multiInsertSteps('audit_chain', auditChainRows, 200),
          ]);
        });
        bus.emit({ tables: ['field_options', 'audit_log'] });
      }
      for (const f of await fields.list(workspaceId, { includeInactive: true })) keys.types[f.key] = f.type;
      const optionOf = (fieldKey: string, optionKey: string): Id => lookup(keys.options, `${fieldKey}.${optionKey}`, 'option');
      done = transactionCount;
      const extras: ExtrasContext = {
        deps: scripted,
        clock,
        plan: p,
        keys,
        workspaceId,
        step: (units) => {
          done += units;
          report('history', done, total);
        },
      };
      const taxes = await seedProfileData(extras);
      report('structure', done, total);

      // ── Movimientos ──
      const refs = new Map<string, Id>();
      let batchCount = 0;
      let block: Array<Extract<DemoItem, { t: 'tx' | 'transfer' }>> = [];
      let blockWeek = '';
      let minute = 0;
      // Las capturas y bloques seguidos comparten una sola transacción: validan y construyen con las mismas funciones
      // de batches.ts y transactions.ts, calculan los sellos y la cadena reales con seal.ts, y entran en bloque.
      type QueuedBatch =
        | { kind: 'capture'; date: IsoDate; minutes: number; input: CaptureInput; ref?: string; rows: number }
        | { kind: 'block'; date: IsoDate; minutes: number; input: CreateManyInput; refIndexes: Array<{ index: number; ref: string }>; rows: number };
      let queued: QueuedBatch[] = [];

      const flushRun = async () => {
        if (queued.length === 0) return;
        const run = queued;
        queued = [];
        await deps.driver.transaction(async (tx) => {
          const wsCtx = await loadWorkspaceContext(tx, workspaceId, { withVolume: true });
          let head = await chainHead(tx, workspaceId);
          const batchRows: SqlValue[][] = [];
          const txRows: SqlValue[][] = [];
          const fvOptRows: SqlValue[][] = [];
          const fvOtherRows: SqlValue[][] = [];
          const taxRows: SqlValue[][] = [];
          const allVouchers: NewVoucher[] = [];
          const auditLogRows: SqlValue[][] = [];
          const auditSealRows: SqlValue[][] = [];
          const auditChainRows: SqlValue[][] = [];
          const touchedAccounts = new Set<Id>();

          const recordSealedBatch = (
            prepared: ReturnType<typeof prepareBatchInContext>,
            auditEntry: AuditRecordInput,
            at: string,
          ) => {
            batchRows.push(recordValues('batches', prepared.batchRecord));
            for (const r of prepared.records) txRows.push(recordValues('transactions', r));
            for (const v of prepared.fieldValues) {
              if (
                v.value_option_id !== null &&
                v.value_text === null &&
                v.value_number === null &&
                v.value_date === null &&
                v.value_bool === null
              ) {
                fvOptRows.push([v.transaction_id, v.field_id, v.value_option_id]);
              } else {
                fvOtherRows.push(recordValues('transaction_field_values', v));
              }
            }
            for (const x of prepared.taxes) taxRows.push(recordValues('transaction_taxes', x));
            for (const v of prepared.vouchers) allVouchers.push({ ...v, at });
            for (const accId of prepared.touchedAccounts) touchedAccounts.add(accId);

            const actionId = deps.ids.next();
            const auditRecord: AuditLogRecord = {
              id: actionId,
              workspace_id: auditEntry.workspaceId,
              at,
              action: auditEntry.action,
              entity_type: auditEntry.entityType,
              entity_id: auditEntry.entityId,
              account_id: auditEntry.accountId,
              batch_id: auditEntry.batchId,
              message: auditEntry.message,
              params: auditEntry.params === null ? null : toJson(auditEntry.params),
              meta: null,
            };
            auditLogRows.push(recordValues('audit_log', auditRecord));

            const fvByTx = groupBy(prepared.fieldValues, (v) => v.transaction_id);
            const taxByTx = groupBy(prepared.taxes, (x) => x.transaction_id);
            const seals: SealPair[] = prepared.records.map((r) => {
              const vals: SealedValue[] = fvByTx.get(r.id) ?? [];
              const txs: SealedTax[] = (taxByTx.get(r.id) ?? []).map((x) => [x.tax_id, x.base_minor, x.amount_minor]);
              const seal = sealOf(r, vals, txs);
              auditSealRows.push([r.id, actionId, seal]);
              return [r.id, seal];
            });
            const pos = (head?.pos ?? 0) + 1;
            const prevHash = head?.hash ?? '';
            const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, [], seals);
            auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
            head = { pos, hash };
          };

          for (const item of run) {
            clock.at(item.date, item.minutes);
            const at = clock.now().toISOString();
            if (item.kind === 'capture') {
              const parsed = parseCaptureInContext(wsCtx, deps.locale, item.input);
              if (parsed.valid.length === 0 || parsed.rowErrors.length > 0) {
                throw new Error(`demo: la captura «${item.input.label ?? ''}» tiene errores (${parsed.rowErrors.length})`);
              }
              const mismatch = parsed.control !== null && parsed.control !== parsed.sumMinor;
              if (mismatch && item.input.acceptControlMismatch !== true) {
                throw new Error(`demo: la captura «${item.input.label ?? ''}» no se guardó (control_mismatch)`);
              }
              const prepared = prepareBatchInContext(wsCtx, deps.ids, clock, {
                workspaceId,
                batch: {
                  source: 'capture',
                  accountId: item.input.accountId,
                  label: (item.input.label ?? '').trim(),
                  controlTotalMinor: parsed.control,
                  controlMismatchAccepted: mismatch,
                },
                drafts: parsed.valid.map((v) => v.draft),
              });
              if (item.ref !== undefined) refs.set(item.ref, prepared.batchId);
              recordSealedBatch(prepared, captureAuditEntry(workspaceId, item.input.accountId, prepared.batchId, item.input, parsed, mismatch), at);
            } else {
              const prepared = prepareBatchInContext(wsCtx, deps.ids, clock, item.input);
              for (const { index, ref } of item.refIndexes) refs.set(ref, prepared.ids[index] as Id);
              recordSealedBatch(prepared, batchAuditEntry(item.input, prepared), at);
            }
            transactionCount += item.rows;
            batchCount += 1;
            done += item.rows;
            if (batchCount % 16 === 0) report('movements', done, total);
          }

          const now = clock.now().toISOString();
          await enterMaintenance(tx, now);
          const steps: SqlStep[] = [
            ...multiInsertSteps('batches', batchRows, 500),
            ...[...touchedAccounts].map((id) => ({
              sql: 'UPDATE accounts SET next_seq = ? WHERE id = ?',
              params: [Number(wsCtx.accounts.get(id)!.next_seq), id] as SqlValue[],
            })),
            ...multiInsertSteps('transactions', txRows, 500),
            ...multiInsertColumnsSteps('transaction_field_values', ['transaction_id', 'field_id', 'value_option_id'], fvOptRows, 1000),
            ...multiInsertSteps('transaction_field_values', fvOtherRows, 500),
            ...multiInsertSteps('transaction_taxes', taxRows, 500),
          ];
          for (let at = 0; at < steps.length; at += 20) await runSeries(tx, steps.slice(at, at + 20));

          if (allVouchers.length > 0) {
            await insertVouchers({ tx, clock, ids: deps.ids, touch: (...t) => bus.emit({ tables: t }) }, workspaceId, allVouchers, { shared: false });
          }

          const auditSteps: SqlStep[] = [
            ...multiInsertSteps('audit_log', auditLogRows, 500),
            ...multiInsertSteps('audit_seals', auditSealRows, 500),
            ...multiInsertSteps('audit_chain', auditChainRows, 500),
            { sql: "DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'" },
          ];
          for (let at = 0; at < auditSteps.length; at += 20) await runSeries(tx, auditSteps.slice(at, at + 20));
        });
        bus.emit({
          tables: ['batches', 'accounts', 'transactions', 'transaction_field_values', 'transaction_taxes', 'audit_log'],
        });
        report('movements', done, total);
      };

      // Lo de un conteo de caja se anota antes de contar, aunque su semana no haya acabado.
      const counts = [...p.counts].sort((a, b) => (a.date < b.date ? -1 : 1));
      let recordBy: IsoDate = p.anchor;
      const flush = () => {
        if (block.length === 0) return;
        const first = block[0]!.date;
        const last = block[block.length - 1]!.date;
        const rows = block.reduce((n, it) => n + (it.t === 'transfer' ? 2 : 1), 0);
        // 20:00 y pico del día en que se anota el bloque (el domingo de su semana, o hoy): la historia del plan
        // empieza después (recordedOn).
        const sunday = recordedOn(block[block.length - 1]!, p.anchor);
        const date = sunday < recordBy ? sunday : recordBy;
        const minutes = 8 * 60 + (minute++ % 50);
        const refIndexes: Array<{ index: number; ref: string }> = [];
        block.forEach((it, index) => {
          if (it.ref !== undefined) refIndexes.push({ index, ref: it.ref });
        });
        queued.push({
          kind: 'block',
          date,
          minutes,
          rows,
          refIndexes,
          input: {
            workspaceId,
            batch: { source: 'demo', accountId: null, label: first === last ? `Anotado el ${ddmm(first)}` : `Anotado del ${ddmm(first)} al ${ddmm(last)}` },
            drafts: block.map((it) => draftOf(keys, it, taxes)),
            audit: { action: 'demo_seed', message: 'audit.demo.seed', params: { profile: p.profile, name: info.name, transactions: rows } },
          },
        });
        block = [];
      };

      const countUpTo = async (before: IsoDate | null) => {
        while (counts.length > 0 && (before === null || counts[0]!.date < before)) {
          const c = counts.shift()!;
          recordBy = c.date;
          flush();
          await flushRun();
          recordBy = p.anchor;
          const made = await seedCount({ ...extras, step: () => undefined }, c);
          transactionCount += made;
          done += made + 1;
          report('movements', done, total);
        }
      };

      for (const it of p.items) {
        await countUpTo(it.date);
        if (it.t === 'tx' || it.t === 'transfer') {
          const week = weekOf(it.date);
          if (block.length > 0 && (week !== blockWeek || block.length >= DEMO_BLOCK_MAX)) flush();
          blockWeek = week;
          block.push(it);
          continue;
        }
        const accountId = lookup(keys.accounts, it.account, 'account');
        if (it.t === 'capture') {
          queued.push({
            kind: 'capture',
            date: it.date,
            minutes: 9 * 60 + (minute++ % 50), // al cerrar la caja
            rows: it.rows.length,
            ...(it.ref === undefined ? {} : { ref: it.ref }),
            input: {
              workspaceId,
              accountId,
              kind: it.kind,
              date: it.date,
              label: it.label,
              controlTotalMinor: it.controlTotalMinor,
              acceptControlMismatch: it.mismatchNote !== undefined,
              rows: it.rows.map((row) => withNotes({ amount: row.amountMinor, description: row.description, values: toValues(keys, row.values) }, row.notes)),
            },
          });
          continue;
        }
        await flushRun();
        clock.at(it.date, 4 * 60 + (minute++ % 50));
        // La hoja se arma con las etiquetas de ESE momento (una opción renombrada después sale con el nombre viejo).
        const sheet = buildStatementSheet(it, await fields.list(workspaceId), ws.currency, optionOf);
        const raw = importCsv.fromRows(sheet.rows);
        const at = (h: string) => sheet.headers.indexOf(h);
        const mapping: ColumnMapping = {
          date: { column: at('Fecha'), format: 'dd/MM/yyyy' },
          amount: { mode: 'split', inColumn: at('Crédito'), outColumn: at('Débito') },
          amountLocale: 'es-DO',
          description: { column: at('Descripción') },
          ...(sheet.notesColumn === null ? {} : { notes: { column: sheet.notesColumn } }),
          fields: Object.fromEntries(sheet.fieldColumns.map((c) => [c.field.id, { column: c.column }])),
          createMissingOptions: false,
        };
        const inMinor = Money.sum(it.rows.filter((r) => r.kind === 'income').map((r) => r.amountMinor));
        const outMinor = Money.sum(it.rows.filter((r) => r.kind === 'expense').map((r) => r.amountMinor));
        const preview = await importCsv.preview(workspaceId, accountId, raw, mapping, { propose: false });
        const include = preview.rows.filter((r) => r.draft !== null && r.status !== 'error' && r.status !== 'opening_suspect').map((r) => r.index);
        if (include.length !== it.rows.length || preview.fileTotals.inMinor !== inMinor || preview.fileTotals.outMinor !== outMinor) {
          const issues = preview.rows.filter((r) => r.status === 'error').slice(0, 3).map((r) => r.issues.join('+'));
          throw new Error(`demo: «${it.fileName}» se leyó con ${include.length} de ${it.rows.length} filas (${issues.join(', ')})`);
        }
        const committed = await importCsv.commit(workspaceId, accountId, preview, { include, fileName: it.fileName, mapping });
        if (it.ref !== undefined) refs.set(it.ref, committed.value.batchId);
        transactionCount += it.rows.length;
        batchCount += 1;
        done += it.rows.length;
        report('movements', done, total);
      }
      await countUpTo(null);
      flush();
      await flushRun();
      // Los índices de transactions se usan mucho en los pasos siguientes (ediciones, deudas, facturas, conciliación,
      // cierre y verificación de capacidad): crearlos ya en bloque evita escaneos completos en todo lo que sigue.
      if (scratchTxDeferred) {
        await runSeries(
          deps.driver,
          SCRATCH_TX_INDEX_DDL.map((idx) => ({ sql: idx.create })),
        );
      }

      // ── Historia ──
      const ref = (r: string): Id => {
        const id = refs.get(r);
        if (id === undefined) throw new DomainError('not_found', { entity: 'demo_ref', ref: r, workspaceId });
        return id;
      };
      const sealedOfTx = (t: Transaction): SealedMovement => ({
        id: t.id,
        workspace_id: t.workspaceId,
        account_id: t.accountId,
        seq: t.seq,
        kind: t.kind,
        direction: t.direction,
        amount_minor: t.amountMinor,
        date: t.date,
        description: t.description,
        notes: t.notes,
        status: t.status,
        void_reason: t.voidReason,
        voided_at: t.voidedAt,
        voided_with_batch: 0,
        batch_id: t.batchId,
        transfer_group_id: t.transferGroupId,
        recorded_at: t.recordedAt,
      });
      type QueuedTxStep = {
        at: IsoDate;
        minutes: number;
        id: Id;
        verb: 'edit' | 'void' | 'restore';
        build: ChangeBuilder;
      };
      let txStepQueue: QueuedTxStep[] = [];
      const flushTxSteps = async () => {
        if (txStepQueue.length === 0) return;
        const batch = txStepQueue;
        txStepQueue = [];
        await deps.driver.transaction(async (tx) => {
          const wsCtx = await loadWorkspaceContext(tx, workspaceId, { withVolume: true });
          let head = await chainHead(tx, workspaceId);
          clock.at(batch[0]!.at, batch[0]!.minutes);
          await enterMaintenance(tx, clock.now().toISOString());
          const auditLogRows: SqlValue[][] = [];
          const auditChangeRows: SqlValue[][] = [];
          const auditSealRows: SqlValue[][] = [];
          const auditChainRows: SqlValue[][] = [];
          const uowLike = {
            tx,
            clock,
            ids: deps.ids,
            audit: scripted.audit,
            setWorkspaceId: () => undefined,
            touch: (...t: TableName[]) => bus.emit({ tables: t }),
            warn: () => undefined,
            fact: () => undefined,
          };
          for (const st of batch) {
            clock.at(st.at, st.minutes);
            const loaded = await loadOne(tx, st.id);
            const applied = await applyChangeInTx(uowLike, loaded, wsCtx, st.id, st.verb, st.build, { skipWarnings: true });
            done += 1;
            report('history', done, total);
            if (applied.auditEntry === null) continue;
            const entry = applied.auditEntry;
            const actionId = deps.ids.next();
            const auditRecord: AuditLogRecord = {
              id: actionId,
              workspace_id: entry.workspaceId,
              at: clock.now().toISOString(),
              action: entry.action,
              entity_type: entry.entityType,
              entity_id: entry.entityId,
              account_id: entry.accountId,
              batch_id: entry.batchId,
              message: entry.message,
              params: entry.params === null ? null : toJson(entry.params),
              meta: null,
            };
            const changeRecords: AuditChangeRecord[] = entry.changes.map((c, ord) => ({
              action_id: actionId,
              ord,
              entity_id: c.entityId ?? null,
              path: c.path,
              old_value: toJson(c.old),
              new_value: toJson(c.new),
            }));
            const seals: SealPair[] = applied.touchedAfters.map((t) => {
              const vals: SealedValue[] = Object.entries(t.values).map(([fid, v]) => fieldValueToRecord(t.id, fid, v));
              const txs: SealedTax[] = t.taxes.map((x) => [x.taxId, x.baseMinor, x.amountMinor]);
              const seal = sealOf(sealedOfTx(t), vals, txs);
              auditSealRows.push([t.id, actionId, seal]);
              return [t.id, seal];
            });
            auditLogRows.push(recordValues('audit_log', auditRecord));
            for (const cr of changeRecords) auditChangeRows.push(recordValues('audit_log_changes', cr));
            const pos = (head?.pos ?? 0) + 1;
            const prevHash = head?.hash ?? '';
            const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, changeRecords, seals);
            auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
            head = { pos, hash };
          }
          const finalSteps: SqlStep[] = [
            ...multiInsertSteps('audit_log', auditLogRows, 200),
            ...multiInsertSteps('audit_log_changes', auditChangeRows, 200),
            ...multiInsertSteps('audit_seals', auditSealRows, 200),
            ...multiInsertSteps('audit_chain', auditChainRows, 200),
            { sql: "DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'" },
          ];
          await runSeries(tx, finalSteps);
        });
        bus.emit({ tables: ['transactions', 'transaction_field_values', 'transaction_taxes', 'audit_log'] });
        report('history', done, total);
      };

      let n = 0;
      for (const s of p.steps) {
        const minutes = 3 * 60 + (n % 120); // por la tarde
        if (s.t === 'edit') {
          const patchValues: Record<Id, FieldValue | null> = {};
          for (const [k, v] of Object.entries(s.patch.values ?? {})) {
            if (v === null) patchValues[lookup(keys.fields, k, 'field')] = null;
            else {
              const fv = fieldValue(keys, k, v);
              patchValues[fv.fieldId] = fv.value;
            }
          }
          const id = ref(s.ref);
          txStepQueue.push({
            at: s.at,
            minutes,
            id,
            verb: 'edit',
            build: buildUpdateChange(id, {
              ...(s.patch.amountMinor === undefined ? {} : { amountMinor: s.patch.amountMinor }),
              ...(s.patch.description === undefined ? {} : { description: s.patch.description }),
              ...(s.patch.notes === undefined ? {} : { notes: s.patch.notes }),
              ...(s.patch.date === undefined ? {} : { date: s.patch.date }),
              ...(s.patch.values === undefined ? {} : { values: patchValues }),
            }),
          });
          n += 1;
          continue;
        }
        if (s.t === 'void') {
          const id = ref(s.ref);
          txStepQueue.push({ at: s.at, minutes, id, verb: 'void', build: buildVoidChange(id, s.reason) });
          n += 1;
          continue;
        }
        if (s.t === 'restore') {
          const id = ref(s.ref);
          txStepQueue.push({ at: s.at, minutes, id, verb: 'restore', build: buildRestoreChange(id) });
          n += 1;
          continue;
        }
        await flushTxSteps();
        clock.at(s.at, minutes);
        switch (s.t) {
          case 'void_batch':
            await batches.void(ref(s.ref), s.reason);
            break;
          case 'rename_option':
            await fields.updateOption(lookup(keys.options, `${s.field}.${s.option}`, 'option'), { label: s.label });
            break;
          case 'merge_options':
            await fields.mergeOptions(lookup(keys.options, `${s.field}.${s.source}`, 'option'), lookup(keys.options, `${s.field}.${s.target}`, 'option'));
            break;
          case 'deactivate_field':
            await fields.deactivate(lookup(keys.fields, s.field, 'field'));
            break;
          case 'archive_account':
            await accounts.archive(lookup(keys.accounts, s.account, 'account'));
            break;
        }
        n += 1;
        done += 1;
        report('history', done, total);
      }
      await flushTxSteps();

      // ── Vistas guardadas extra y respaldo vencido ──
      clock.at(p.anchor, -2 * 60);
      for (const v of p.views) {
        await views.save({ workspaceId, name: v.name, recipe: resolveTemplateRecipe(v.recipe, keys), ...(v.pinned === undefined ? {} : { pinned: v.pinned }) });
        done += 1;
      }

      // ── Por venir: deudas (con sus pagos ya anotados) y fijos ──
      const debtIds: Record<string, Id> = {};
      const people = (await fields.list(workspaceId)).find((f) => f.role === 'contact');
      const personOf = async (name: string | undefined): Promise<Id | null> => {
        if (name === undefined || people === undefined) return null;
        return people.options.find((o) => o.label === name)?.id ?? (await fields.addOption(people.id, { label: name })).value.id;
      };
      const categoryOf = (key: string | undefined): Id | null => (key === undefined ? null : optionOf('categoria', key));
      // Lo que mueve dinero se anota el día en que pasó, no hoy: si no, sale como anotado con atraso.
      const recordAt = (date: IsoDate | undefined) => (date === undefined ? clock.at(p.anchor, -2 * 60) : clock.at(date, 5 * 60));
      for (const d of p.debts) {
        const charges = d.charges.map((c) =>
          c.account === undefined
            ? { amountMinor: c.amountMinor, date: c.date, categoryOptionId: categoryOf(c.category), ...(c.note === undefined ? {} : { note: c.note }) }
            : { accountId: lookup(keys.accounts, c.account, 'account'), amountMinor: c.amountMinor, date: c.date, ...(c.note === undefined ? {} : { note: c.note }) },
        );
        const [first, ...more] = charges;
        const when = (i: number) => (d.charges[i]?.account === undefined ? undefined : d.charges[i].date);
        recordAt(when(0));
        const debt = await debts.create({
          workspaceId,
          side: d.side,
          name: d.name,
          contactId: await personOf(d.person),
          ...(d.notes === undefined ? {} : { notes: d.notes }),
          ...(d.dueDate === undefined ? {} : { dueDate: d.dueDate }),
          ...(first === undefined ? {} : { initial: first }),
        });
        debtIds[d.key] = debt.value.id;
        for (const [i, c] of more.entries()) {
          recordAt(when(i + 1));
          await debts.addCharge(debt.value.id, c);
        }
        for (const pay of d.payments) {
          recordAt('ref' in pay ? undefined : pay.date);
          await debts.addPayment(
            debt.value.id,
            'ref' in pay
              ? { transactionId: ref(pay.ref), principalMinor: pay.principalMinor }
              : { accountId: lookup(keys.accounts, pay.account, 'account'), amountMinor: pay.amountMinor, date: pay.date, values: toValues(keys, pay.values) },
          );
        }
        const moved = d.charges.filter((c) => c.account !== undefined).length + d.payments.filter((x) => 'account' in x).length;
        transactionCount += moved;
        done += moved + 1;
      }
      recordAt(undefined);
      if (p.schedules.length > 0) {
        type QueuedSchedule = { input: Parameters<typeof insertSchedule>[2]; subscription?: (typeof p.schedules)[number]['subscription'] };
        const batchInsertSchedules = async (items: readonly QueuedSchedule[]): Promise<Array<{ id: Id; subscription: QueuedSchedule['subscription'] }>> => {
          const created: Array<{ id: Id; subscription: QueuedSchedule['subscription'] }> = [];
          await deps.driver.transaction(async (tx) => {
            const wsCtx = await loadWorkspaceContext(tx, workspaceId);
            let head = await chainHead(tx, workspaceId);
            const now = clock.now().toISOString();
            const auditLogRows: SqlValue[][] = [];
            const auditChangeRows: SqlValue[][] = [];
            const auditChainRows: SqlValue[][] = [];
            const uowLike = {
              tx,
              clock,
              ids: deps.ids,
              audit: scripted.audit,
              setWorkspaceId: () => undefined,
              touch: (...t: TableName[]) => bus.emit({ tables: t }),
              warn: () => undefined,
              fact: () => undefined,
            };
            for (const item of items) {
              const { schedule, changes } = await insertSchedule(uowLike, wsCtx, item.input);
              created.push({ id: schedule.id, subscription: item.subscription });
              const actionId = deps.ids.next();
              const auditRecord: AuditLogRecord = {
                id: actionId,
                workspace_id: workspaceId,
                at: now,
                action: 'create',
                entity_type: 'schedule',
                entity_id: schedule.id,
                account_id: schedule.accountId,
                batch_id: null,
                message: 'audit.schedule.create',
                params: toJson({ description: schedule.description, kind: schedule.kind, amountMinor: schedule.amountMinor }),
                meta: null,
              };
              const changeRecords: AuditChangeRecord[] = changes.map((c, ord) => ({
                action_id: actionId,
                ord,
                entity_id: c.entityId ?? null,
                path: c.path,
                old_value: toJson(c.old),
                new_value: toJson(c.new),
              }));
              auditLogRows.push(recordValues('audit_log', auditRecord));
              for (const cr of changeRecords) auditChangeRows.push(recordValues('audit_log_changes', cr));
              const pos = (head?.pos ?? 0) + 1;
              const prevHash = head?.hash ?? '';
              const hash = chainHash({ scope: workspaceId, pos, prevHash }, auditRecord, changeRecords, []);
              auditChainRows.push([actionId, workspaceId, pos, prevHash, hash]);
              head = { pos, hash };
            }
            await runSeries(tx, [
              ...multiInsertSteps('audit_log', auditLogRows, 200),
              ...multiInsertSteps('audit_log_changes', auditChangeRows, 200),
              ...multiInsertSteps('audit_chain', auditChainRows, 200),
            ]);
          });
          bus.emit({ tables: ['schedules', 'schedule_field_values', 'audit_log'] });
          return created;
        };

        let chunk: QueuedSchedule[] = [];
        const flushSchedules = async () => {
          if (chunk.length === 0) return;
          const made = await batchInsertSchedules(chunk);
          chunk = [];
          for (const m of made) {
            if (m.subscription !== undefined) {
              await subscriptions.mark(m.id);
              if (m.subscription.trialEndsOn !== undefined) await subscriptions.setTrial(m.id, m.subscription.trialEndsOn);
            }
          }
        };
        for (const s of p.schedules) {
          chunk.push({
            input: {
              workspaceId,
              kind: s.kind,
              accountId: lookup(keys.accounts, s.account, 'account'),
              ...(s.toAccount === undefined ? {} : { toAccountId: lookup(keys.accounts, s.toAccount, 'account') }),
              amountMinor: s.amountMinor,
              amountIsEstimate: s.estimate === true,
              description: s.description,
              values: toValues(keys, s.values),
              ...(s.debt === undefined ? {} : { debtId: lookup(debtIds, s.debt, 'debt') }),
              mode: s.mode,
              rule: s.rule,
            },
            subscription: s.subscription,
          });
          done += 1;
          if (s.subscription !== undefined) await flushSchedules();
        }
        await flushSchedules();
      }
      for (const c of p.cards) {
        await cards.setTerms(lookup(keys.accounts, c.account, 'account'), { closingDay: c.closingDay, dueDay: c.dueDay });
        done += 1;
      }
      for (const { account, members, ...san } of p.sans) {
        await sans.create({ workspaceId, ...san, accountId: lookup(keys.accounts, account, 'account'), members: members.flatMap((name, i) => (name === '' ? [] : [{ number: i + 1, name }])) });
        if (san.priorRounds > 0) {
          transactionCount += 1;
          done += 1;
        }
      }

      // ── Facturas y cuentas compartidas ──
      for (const extra of [await seedInvoices(extras, taxes), await seedShares(extras)]) {
        transactionCount += extra;
        done += extra;
      }

      // ── Conciliadas hasta el mes pasado, a mano: así «sin conciliar» enseña lo de este mes ──
      clock.at(p.anchor, -100);
      const lastMonth = addDays(`${p.anchor.slice(0, 8)}01`, -1);
      const reconciledAt = new Map<string, number>();
      for (const key of p.reconciled) {
        const accountId = lookup(keys.accounts, key, 'account');
        const { statement } = (await reconciliation.start({ accountId, closingMinor: 0, throughDate: lastMonth }, { propose: false })).value;
        const marked = await reconciliation.markBefore(statement.id);
        await reconciliation.update(statement.id, { closingMinor: marked.value.reconciledMinor });
        await reconciliation.finish(statement.id);
        reconciledAt.set(key, marked.value.reconciledMinor);
        done += 1;
      }
      // Y en alguna, el estado de este mes a medio emparejar. Lo demás que va encima, con el cierre al final.
      for (const s of p.statements) await seedStatement(extras, s, reconciledAt.get(s.account) ?? 0);
      await seedClosing(extras);
      report('history', done, total);
      if ((await settings.get('backup.lastVerifiedAt')) === null) {
        const at = new Date(clock.now().getTime() - p.backupVerifiedDaysAgo * 86_400_000).toISOString();
        await settings.set('backup.lastVerifiedAt', at);
      }

      const workspace = await workspaces.get(workspaceId);
      // Avisos: el saldo negativo FINAL de cada cuenta (cada bloque avisaría de lo intermedio).
      const warnings: Warning[] = (await createAccountsService(deps).list(workspaceId, { includeArchived: true }))
        .filter((a) => a.isNegative)
        .map((a) => ({ code: 'negative_balance', accountId: a.id, balanceAfterMinor: a.balanceMinor }));
      deps.events.emit({ workspaceId, tables: [...bus.tables], reason: 'demo.seed' });
      report('done', total, total);
      return {
        value: { workspace, transactions: transactionCount, batches: batchCount, steps: n, views: p.views.length },
        warnings,
        auditActionId: applied.auditActionId,
      };
    } catch (error) {
      await workspaces.purge(workspaceId, ws.name).catch(() => undefined);
      throw error;
    }
  }

  /** Anotándolos aquí, guardado a guardado. `from`: hasta dónde había llegado ya la barra. */
  async function seedHere(profiles: readonly DemoProfileId[], opts: DemoSeedOptions, from = 0): Promise<Array<Mutation<DemoSeedResult>>> {
    const plans = await Promise.all(profiles.map((profile) => plan(profile, opts)));
    const grand = plans.reduce((s, p) => s + planUnits(p), 0);
    const out: Array<Mutation<DemoSeedResult>> = [];
    let before = 0;
    let last = from;
    try {
      for (const p of plans) {
        const base = before;
        out.push(
          await seedPlan(p, (phase, done, total) => {
            last = Math.max(last, Math.min(1, (base + done) / grand));
            opts.onProgress?.({ profile: p.profile, phase, done, total, fraction: last });
          }),
        );
        before += planUnits(p);
      }
    } catch (error) {
      for (const r of out) await workspaces.purge(r.value.workspace.id, r.value.workspace.name).catch(() => undefined);
      throw error;
    }
    return out;
  }

  /** Copia todas las tablas del libro desde una imagen SQLite adjunta bajo `alias` dentro de la misma transacción. */
  async function copyFromAttached(
    tx: SqlExecutor,
    alias: string,
    workspaceId: Id,
    sortOrder: number,
    nonEmpty?: ReadonlySet<BackupTable>,
  ): Promise<void> {
    const steps: SqlStep[] = [];
    for (const table of BACKUP_TABLES) {
      if (nonEmpty !== undefined && !nonEmpty.has(table)) continue;
      const cols = COLUMNS[table];
      const colList = cols.join(', ');
      if (table === 'workspaces') {
        const selectList = cols.map((c) => (c === 'sort_order' ? '?' : c)).join(', ');
        steps.push({
          sql: `INSERT INTO main.workspaces (${colList}) SELECT ${selectList} FROM ${alias}.workspaces WHERE id = ?`,
          params: [sortOrder, workspaceId],
        });
      } else if (table === 'settings') {
        steps.push({
          sql: `INSERT INTO main.settings (${colList}) SELECT ${colList} FROM ${alias}.settings WHERE scope_id = ? AND ${LOCAL_ONLY_SQL}`,
          params: [workspaceId],
        });
      } else if (table === 'audit_chain') {
        steps.push({
          sql: `INSERT INTO main.audit_chain (${colList}) SELECT ${colList} FROM ${alias}.audit_chain WHERE scope = ?`,
          params: [workspaceId],
        });
      } else if (table === 'audit_log') {
        steps.push({
          sql: `INSERT INTO main.audit_log (${colList}) SELECT ${colList} FROM ${alias}.audit_log WHERE workspace_id = ?`,
          params: [workspaceId],
        });
      } else if (table === 'audit_log_changes') {
        steps.push({
          sql: `INSERT INTO main.audit_log_changes (${colList}) SELECT ${colList} FROM ${alias}.audit_log_changes WHERE action_id IN (SELECT id FROM ${alias}.audit_log WHERE workspace_id = ?)`,
          params: [workspaceId],
        });
      } else if (table === 'audit_seals') {
        steps.push({
          sql: `INSERT INTO main.audit_seals (${colList}) SELECT ${colList} FROM ${alias}.audit_seals WHERE action_id IN (SELECT id FROM ${alias}.audit_log WHERE workspace_id = ?)`,
          params: [workspaceId],
        });
      } else {
        steps.push({
          sql: `INSERT INTO main.${table} (${colList}) SELECT ${colList} FROM ${alias}.${table}`,
        });
      }
    }
    await runSeries(tx, steps);
  }

/** Índices de `transactions` que se quitan solo durante la carga masiva y se crean en bloque justo al terminarla. */
const SCRATCH_TX_INDEX_DDL: ReadonlyArray<{ name: string; create: string }> = [
  { name: 'tx_ws_date', create: 'CREATE INDEX IF NOT EXISTS tx_ws_date ON transactions (workspace_id, date, account_id, seq)' },
  { name: 'tx_ws_status', create: 'CREATE INDEX IF NOT EXISTS tx_ws_status ON transactions (workspace_id, status, date, recorded_at, id)' },
  { name: 'tx_ws_book', create: 'CREATE INDEX IF NOT EXISTS tx_ws_book ON transactions (workspace_id, account_id, date, status, kind, direction, amount_minor)' },
];

/** Índices secundarios no únicos que se quitan en la base scratch y se recrean si se adopta la imagen entera. */
const SCRATCH_INDEX_DDL: ReadonlyArray<{ name: string; create: string }> = [
  ...SCRATCH_TX_INDEX_DDL,
  { name: 'tfv_field_option', create: 'CREATE INDEX IF NOT EXISTS tfv_field_option ON transaction_field_values (field_id, value_option_id)' },
  { name: 'tfv_option', create: 'CREATE INDEX IF NOT EXISTS tfv_option ON transaction_field_values (value_option_id) WHERE value_option_id IS NOT NULL' },
  { name: 'audit_ws_at', create: 'CREATE INDEX IF NOT EXISTS audit_ws_at ON audit_log (workspace_id, at)' },
  { name: 'audit_entity', create: 'CREATE INDEX IF NOT EXISTS audit_entity ON audit_log (entity_type, entity_id, at)' },
  { name: 'audit_account', create: 'CREATE INDEX IF NOT EXISTS audit_account ON audit_log (account_id, at) WHERE account_id IS NOT NULL' },
  { name: 'audit_action', create: 'CREATE INDEX IF NOT EXISTS audit_action ON audit_log (workspace_id, action, at)' },
  { name: 'audit_changes_entity', create: 'CREATE INDEX IF NOT EXISTS audit_changes_entity ON audit_log_changes (entity_id) WHERE entity_id IS NOT NULL' },
];

  /** Mete un libro armado aparte, entero o nada. null: ya no se esperaba (otro lo trajo, o se restauró un respaldo). */
  async function install(book: DemoBook, turn: Turn): Promise<Mutation<DemoSeedResult> | null> {
    const workspaceId = book.result.value.workspace.id;
    const canReplace =
      book.image !== undefined &&
      deps.driver.replaceEmptyWithImage !== undefined &&
      !(turn !== null && 'claim' in turn);
    if (canReplace) {
      const busy = await deps.driver.get<{ busy: number }>('SELECT EXISTS(SELECT 1 FROM workspaces) OR EXISTS(SELECT 1 FROM audit_log) AS busy');
      if (Number(busy?.busy ?? 1) === 0) {
        const now = deps.clock.now().toISOString();
        const after = turn !== null && 'queue' in turn ? turn.queue : null;
        const replaced = await deps.driver.replaceEmptyWithImage!(book.image!, async (tx) => {
          await runSeries(tx, SCRATCH_INDEX_DDL.map((idx) => ({ sql: idx.create })));
          const fk = await tx.all('PRAGMA foreign_key_check');
          if (fk.length > 0) throw new DomainError('backup_invalid', { reason: 'foreign_keys', violations: fk.slice(0, 5) });
          if (after !== null) await writePending(tx, after, now);
        });
        if (replaced) {
          deps.events.emit({ workspaceId, tables: [...TABLE_NAMES], reason: 'demo.seed' });
          const { value } = book.result;
          return { ...book.result, value: { ...value, workspace: { ...value.workspace, sortOrder: 0 } } };
        }
      }
    }
    const useImage = book.image !== undefined && deps.driver.withAttachedImage !== undefined;
    const body = async (tx: SqlExecutor): Promise<number | null> => {
      let after = turn !== null && 'queue' in turn ? turn.queue : null;
      if (turn !== null && 'claim' in turn) {
        const pending = await readPending(tx);
        if (pending?.profiles.includes(turn.claim) !== true) return null;
        after = { ...pending, profiles: pending.profiles.filter((p) => p !== turn.claim) };
      }
      const now = deps.clock.now().toISOString();
      // No es un guardado de `mutate`: el libro ya se guardó, acción por acción, donde se armó. Aquí se copia tal cual.
      await enterMaintenance(tx, now);
      const next = Number((await tx.get<{ n: number }>('SELECT COALESCE(MAX(sort_order) + 1, 0) AS n FROM workspaces'))?.n ?? 0);
      if (useImage) {
        const nonEmpty = book.nonEmptyTables === undefined ? undefined : new Set(book.nonEmptyTables);
        await copyFromAttached(tx, 'demo_src', workspaceId, next, nonEmpty);
      } else {
        const { columns, rows } = book.tables.workspaces;
        const at = columns.indexOf('sort_order');
        const workspaces = { columns, rows: rows.map((r) => r.map((v: SqlValue, i) => (i === at ? next : v))) };
        for (const table of BACKUP_TABLES) {
          await insertRows(tx, table, table === 'workspaces' ? workspaces : book.tables[table], () =>
            Promise.reject(new DomainError('not_found', { entity: 'attachment' })));
        }
      }
      await leaveMaintenance(tx, [workspaceId], { foreignKeysDeferred: useImage });
      if (book.backupVerified !== null) {
        await tx.run(
          "INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'backup.lastVerifiedAt', ?, ?) ON CONFLICT (scope_id, key) DO NOTHING",
          [book.backupVerified.value, book.backupVerified.updatedAt],
        );
      }
      if (after !== null) await writePending(tx, after, now);
      return next;
    };
    const sortOrder = useImage
      ? await deps.driver.withAttachedImage!('demo_src', book.image!, body)
      : await deps.driver.transaction(body);
    if (sortOrder === null) return null;
    deps.events.emit({ workspaceId, tables: [...TABLE_NAMES], reason: 'demo.seed' });
    const { value } = book.result;
    return { ...book.result, value: { ...value, workspace: { ...value.workspace, sortOrder } } };
  }

  async function forgetPending(): Promise<void> {
    await deps.driver.run("DELETE FROM settings WHERE scope_id = '' AND key = ?", [DEMO_PENDING_KEY]);
    deps.events.emit({ workspaceId: null, tables: ['settings'], reason: 'demo.seed' });
  }

  let draining: Promise<void> | null = null;
  /** Trae de uno en uno lo que esté anotado. Si ya se está trayendo, es la misma espera. */
  function drain(builder: DemoBuilder, onBook?: (made: Mutation<DemoSeedResult>) => void): Promise<void> {
    draining ??= (async () => {
      for (;;) {
        const pending = await readPending(deps.driver);
        const profile = pending?.profiles[0];
        if (pending === null || profile === undefined) return;
        const book = await builder(requestOf(profile, pending, deps.clock.now().toISOString()), () => undefined);
        const made = await install(book, { claim: profile });
        if (made !== null) onBook?.(made);
      }
    })()
      .catch(async (error: unknown) => {
        // Si la base ya no está (la tomó otra pestaña), esto tampoco puede: queda anotado y lo trae quien la tenga.
        await forgetPending().catch(() => undefined);
        throw error;
      })
      .finally(() => {
        draining = null;
      });
    return draining;
  }

  async function seedMany(profiles: readonly DemoProfileId[], opts: DemoSeedOptions): Promise<Array<Mutation<DemoSeedResult>>> {
    for (const profile of profiles) if (!isDemoProfileId(profile)) throw new DomainError('not_found', { entity: 'demo_profile', profile });
    const builder = deps.demoBuilder;
    let reached = 0;
    if (builder !== undefined) {
      const [first, ...rest] = profiles as [DemoProfileId, ...DemoProfileId[]];
      const queue: Pending = {
        profiles: rest,
        anchor: opts.anchor ?? deps.clock.today(),
        ...(opts.seed === undefined ? {} : { seed: opts.seed }),
        ...(opts.months === undefined ? {} : { months: opts.months }),
      };
      let total = 1;
      const book = await builder(requestOf(first, queue, deps.clock.now().toISOString()), (p) => {
        total = p.total;
        // Lo que queda del final es meterlo en el libro.
        reached = Math.max(reached, 0.9 * Math.min(1, p.done / p.total));
        opts.onProgress?.({ ...p, fraction: reached });
      }).catch(() => null); // sin workers, o sin memoria para otro SQLite: se anota aquí, como siempre
      if (book !== null) {
        // Un libro suelto no toca lo que esté por llegar.
        const entered = (await install(book, rest.length === 0 ? null : { queue })) as Mutation<DemoSeedResult>;
        opts.onProgress?.({ profile: first, phase: 'done', done: total, total, fraction: 1 });
        const made = [entered];
        opts.onBook?.(entered);
        if (rest.length > 0) {
          await drain(builder, (r) => {
            made.push(r);
            opts.onBook?.(r);
          });
        }
        return made;
      }
    }
    const made = await seedHere(profiles, opts, reached);
    for (const r of made) opts.onBook?.(r);
    return made;
  }

  return {
    profiles: () => DEMO_PROFILES.map((x) => ({ ...x })),
    plan,
    async seed(profile, opts = {}) {
      const [r] = await seedMany([profile], opts);
      return r as Mutation<DemoSeedResult>;
    },
    seedAll: (opts = {}) => seedMany(DEMO_PROFILES.map((p) => p.id), opts),
    async build(profile, opts = {}) {
      // Base temporal en memoria que se descarta tras exportar: quitar índices secundarios que no se consultan aquí
      // evita mantener 10 árboles extra fila a fila (todas las restricciones UNIQUE y PK siguen activas).
      if (!deps.driver.info.persistent) {
        await deps.driver.exec(
          `PRAGMA foreign_keys = OFF;\n${SCRATCH_INDEX_DDL.map((idx) => `DROP INDEX IF EXISTS ${idx.name};`).join('\n')}`,
        );
        scratchTxDeferred = true;
      }
      try {
        const [result] = (await seedHere([profile], opts)) as [Mutation<DemoSeedResult>];
        if (opts.image === true) {
          const verified = await deps.driver.get<{ value: string; updated_at: Timestamp }>(
            "SELECT value, updated_at FROM settings WHERE scope_id = '' AND key = 'backup.lastVerifiedAt'",
          );
          const presence = await deps.driver.get<Record<string, number>>(
            `SELECT ${BACKUP_TABLES.map((t, i) => `EXISTS(SELECT 1 FROM ${t}) AS t${i}`).join(', ')}`,
          );
          const nonEmptyTables: BackupTable[] = [];
          if (presence !== undefined) {
            for (let i = 0; i < BACKUP_TABLES.length; i++) {
              if (Number(presence[`t${i}`] ?? 0) !== 0) nonEmptyTables.push(BACKUP_TABLES[i]!);
            }
          }
          const tables = {} as BackupFile['tables'];
          for (const table of BACKUP_TABLES) {
            tables[table] = { columns: table === 'attachment_blobs' ? ['sha256'] : [...COLUMNS[table]], rows: [] };
          }
          return {
            result,
            tables,
            image: await deps.driver.exportBytes(),
            nonEmptyTables,
            backupVerified: verified === undefined ? null : { value: verified.value, updatedAt: verified.updated_at },
          };
        }
        return readTx(deps, async (tx) => {
          const verified = await tx.get<{ value: string; updated_at: Timestamp }>(
            "SELECT value, updated_at FROM settings WHERE scope_id = '' AND key = 'backup.lastVerifiedAt'",
          );
          return {
            result,
            tables: await readTables(
              tx,
              { scope: 'workspace', workspaceId: result.value.workspace.id },
              { unordered: true, singleWorkspace: true },
            ),
            backupVerified: verified === undefined ? null : { value: verified.value, updatedAt: verified.updated_at },
          };
        });
      } finally {
        scratchTxDeferred = false;
        if (!deps.driver.info.persistent) {
          await deps.driver.exec('PRAGMA foreign_keys = ON').catch(() => undefined);
        }
      }
    },
    async pending() {
      const pending = await readPending(deps.driver);
      return DEMO_PROFILES.filter((p) => pending?.profiles.includes(p.id)).map((p) => ({ ...p }));
    },
    async resume() {
      if ((await readPending(deps.driver)) === null) return;
      if (deps.demoBuilder === undefined) return forgetPending();
      await drain(deps.demoBuilder).catch(() => undefined);
    },
  };
}
