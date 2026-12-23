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
import { addDays, FixedClock } from '../dates';
import { countPlanTransactions, recordedOn, type DemoItem, type DemoPlan, type DemoProfileId, type DemoValue } from '../demo/plan';
import { DEMO_PROFILES, isDemoProfileId, type DemoProfile } from '../demo/profiles';
import { DomainError } from '../errors';
import type { ChangeListener, EventBus, TableName } from '../events';
import { Money } from '../money';
import type { Clock } from '../ports';
import { resolveTemplateRecipe } from '../recipes';
import type { Field, FieldValue, Id, IsoDate, Mutation, Tax, Warning, Workspace } from '../types';
import type { CoreDeps } from '../uow';
import { createAccountsService } from './accounts';
import { createAuditWriter } from './audit';
import { createBatchesService } from './batches';
import { createDebtsService } from './debts';
import { extraUnits, seedClosing, seedCount, seedInvoices, seedProfileData, seedShares, seedStatement, type ExtrasContext } from './demo-extras';
import { fieldValue, lookup, taxOn, toValues, type Keys } from './demo-keys';
import { createFieldsService } from './fields';
import { createImportCsvService, type Cell, type ColumnMapping } from './importCsv';
import { createReconciliationService } from './reconciliation';
import { createSansService } from './sans';
import { createSchedulesService } from './schedules';
import { createSubscriptionsService } from './subscriptions';
import { createCardsService } from './cards';
import { createSettingsService } from './settings';
import { createTemplatesService } from './templates';
import { createTransactionsService, type CreateManyDraft } from './transactions';
import { createViewsService } from './views';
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
  /** 0–1 de toda la carga (en seedAll, los cuatro perfiles; en seed, el perfil). Nunca baja. */
  fraction: number;
}

export interface DemoSeedOptions {
  seed?: number;
  months?: number;
  /** Se llama tras cada guardado (bloque, lote, paso): sirve para una barra de progreso. */
  onProgress?: (p: DemoProgress) => void;
}

export interface DemoService {
  profiles(): DemoProfile[];
  /** Plan puro (sin escribir): para la vista previa y las pruebas de determinismo. Pide los libros al usarlo. */
  plan(profile: DemoProfileId, opts?: { seed?: number; months?: number; anchor?: IsoDate }): Promise<DemoPlan>;
  /** Crea un espacio nuevo is_demo=1 con ~14 meses que terminan en clock.today(). */
  seed(profile: DemoProfileId, opts?: DemoSeedOptions): Promise<Mutation<DemoSeedResult>>;
  /** Los cuatro perfiles, en orden (colmado, despacho, personal, iglesia). Si uno falla no queda ninguno. */
  seedAll(opts?: DemoSeedOptions): Promise<Array<Mutation<DemoSeedResult>>>;
}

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
    const transactions = createTransactionsService(scripted);
    const batches = createBatchesService(scripted);
    const importCsv = createImportCsvService(scripted);
    const views = createViewsService(scripted);
    const settings = createSettingsService(scripted);
    const debts = createDebtsService(scripted);
    const schedules = createSchedulesService(scripted);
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
      for (const [fieldKey, opts] of Object.entries(p.extraOptions)) {
        const fieldId = lookup(keys.fields, fieldKey, 'field');
        for (const o of opts) {
          const created = await fields.addOption(fieldId, { label: o.label, ...(o.appliesTo === undefined ? {} : { appliesTo: o.appliesTo }) });
          keys.options[`${fieldKey}.${o.key}`] = created.value.id;
        }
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
      // Lo de un conteo de caja se anota antes de contar, aunque su semana no haya acabado.
      const counts = [...p.counts].sort((a, b) => (a.date < b.date ? -1 : 1));
      let recordBy: IsoDate = p.anchor;
      const flush = async () => {
        if (block.length === 0) return;
        const first = block[0]!.date;
        const last = block[block.length - 1]!.date;
        const rows = block.reduce((n, it) => n + (it.t === 'transfer' ? 2 : 1), 0);
        // 20:00 y pico del día en que se anota el bloque (el domingo de su semana, o hoy): la historia del plan
        // empieza después (recordedOn).
        const sunday = recordedOn(block[block.length - 1]!, p.anchor);
        clock.at(sunday < recordBy ? sunday : recordBy, 8 * 60 + (minute++ % 50));
        const r = await transactions.createMany({
          workspaceId,
          batch: { source: 'demo', accountId: null, label: first === last ? `Anotado el ${ddmm(first)}` : `Anotado del ${ddmm(first)} al ${ddmm(last)}` },
          drafts: block.map((it) => draftOf(keys, it, taxes)),
          audit: { action: 'demo_seed', message: 'audit.demo.seed', params: { profile: p.profile, name: info.name, transactions: rows } },
        });
        block.forEach((it, i) => {
          if (it.ref !== undefined) refs.set(it.ref, r.value.ids[i] as Id);
        });
        transactionCount += rows;
        batchCount += 1;
        done += rows;
        block = [];
        report('movements', done, total);
      };

      const countUpTo = async (before: IsoDate | null) => {
        while (counts.length > 0 && (before === null || counts[0]!.date < before)) {
          const c = counts.shift()!;
          recordBy = c.date;
          await flush();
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
          if (block.length > 0 && (week !== blockWeek || block.length >= DEMO_BLOCK_MAX)) await flush();
          blockWeek = week;
          block.push(it);
          continue;
        }
        const accountId = lookup(keys.accounts, it.account, 'account');
        if (it.t === 'capture') {
          clock.at(it.date, 9 * 60 + (minute++ % 50)); // al cerrar la caja
          const r = await batches.capture({
            workspaceId,
            accountId,
            kind: it.kind,
            date: it.date,
            label: it.label,
            controlTotalMinor: it.controlTotalMinor,
            acceptControlMismatch: it.mismatchNote !== undefined,
            rows: it.rows.map((row) => withNotes({ amount: row.amountMinor, description: row.description, values: toValues(keys, row.values) }, row.notes)),
          });
          if (r.status !== 'saved' || r.rowErrors.length > 0) throw new Error(`demo: la captura «${it.label}» no se guardó (${r.status})`);
          if (it.ref !== undefined) refs.set(it.ref, r.batchId);
        } else {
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
          const preview = await importCsv.preview(workspaceId, accountId, raw, mapping, { fileTotalInMinor: inMinor, fileTotalOutMinor: outMinor });
          const include = preview.rows.filter((r) => r.draft !== null && r.status !== 'error' && r.status !== 'opening_suspect').map((r) => r.index);
          if (include.length !== it.rows.length || preview.fileTotalDifference.inMinor !== 0 || preview.fileTotalDifference.outMinor !== 0) {
            const issues = preview.rows.filter((r) => r.status === 'error').slice(0, 3).map((r) => r.issues.join('+'));
            throw new Error(`demo: «${it.fileName}» se leyó con ${include.length} de ${it.rows.length} filas (${issues.join(', ')})`);
          }
          const committed = await importCsv.commit(workspaceId, accountId, preview, { include, fileName: it.fileName, mapping });
          if (it.ref !== undefined) refs.set(it.ref, committed.value.batchId);
        }
        transactionCount += it.rows.length;
        batchCount += 1;
        done += it.rows.length;
        report('movements', done, total);
      }
      await countUpTo(null);
      await flush();

      // ── Historia ──
      const ref = (r: string): Id => {
        const id = refs.get(r);
        if (id === undefined) throw new DomainError('not_found', { entity: 'demo_ref', ref: r, workspaceId });
        return id;
      };
      let n = 0;
      for (const s of p.steps) {
        clock.at(s.at, 3 * 60 + (n % 120)); // por la tarde
        switch (s.t) {
          case 'edit': {
            const patchValues: Record<Id, FieldValue | null> = {};
            for (const [k, v] of Object.entries(s.patch.values ?? {})) {
              if (v === null) patchValues[lookup(keys.fields, k, 'field')] = null;
              else {
                const fv = fieldValue(keys, k, v);
                patchValues[fv.fieldId] = fv.value;
              }
            }
            await transactions.update(ref(s.ref), {
              ...(s.patch.amountMinor === undefined ? {} : { amountMinor: s.patch.amountMinor }),
              ...(s.patch.description === undefined ? {} : { description: s.patch.description }),
              ...(s.patch.notes === undefined ? {} : { notes: s.patch.notes }),
              ...(s.patch.date === undefined ? {} : { date: s.patch.date }),
              ...(s.patch.values === undefined ? {} : { values: patchValues }),
            });
            break;
          }
          case 'void':
            await transactions.void(ref(s.ref), s.reason);
            break;
          case 'restore':
            await transactions.restore(ref(s.ref));
            break;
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
      for (const s of p.schedules) {
        const made = await schedules.create({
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
        });
        if (s.subscription !== undefined) {
          await subscriptions.mark(made.value.id);
          if (s.subscription.trialEndsOn !== undefined) await subscriptions.setTrial(made.value.id, s.subscription.trialEndsOn);
        }
        done += 1;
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
        const { statement } = (await reconciliation.start({ accountId, closingMinor: 0, throughDate: lastMonth })).value;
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

  async function seedMany(profiles: readonly DemoProfileId[], opts: DemoSeedOptions): Promise<Array<Mutation<DemoSeedResult>>> {
    for (const profile of profiles) if (!isDemoProfileId(profile)) throw new DomainError('not_found', { entity: 'demo_profile', profile });
    const plans = await Promise.all(profiles.map((profile) => plan(profile, opts)));
    const grand = plans.reduce((s, p) => s + planUnits(p), 0);
    const out: Array<Mutation<DemoSeedResult>> = [];
    let before = 0;
    let last = 0;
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

  return {
    profiles: () => DEMO_PROFILES.map((x) => ({ ...x })),
    plan,
    async seed(profile, opts = {}) {
      const [r] = await seedMany([profile], opts);
      return r as Mutation<DemoSeedResult>;
    },
    seedAll: (opts = {}) => seedMany(DEMO_PROFILES.map((p) => p.id), opts),
  };
}
