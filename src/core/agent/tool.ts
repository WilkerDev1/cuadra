// La forma de una herramienta y lo que tiene en la mano al correr. Es una por conjunto de verbos, no una por pantalla.
import type { AuditEntry, Account, AccountWithBalance, Currency, EntityRef, Field, Id, IsoDate, Minor, TxFilter, Workspace } from '../types';
import type { PeriodRules } from '../dates';
import type { Clock } from '../ports';
import type { PlanModule } from '../profile';
import { rulesOf, withRules, type SpaceClock } from '../services/space-clock';
import type { ReadCuadra } from './coverage';
import { money, own, phrase, wordOf, type OutObject, type Said } from './out';
import { RefBook, type RefKind } from './refs';
import type { InputOf, ObjectSchema } from './schema';

/** Los mismos de `app/registry/modules` (una prueba los compara). */
export type ModuleId = PlanModule;

/** Lo que la pantalla puede pintar junto a la respuesta, con sus identificadores de verdad. Nunca va al modelo. */
export type Piece = { kind: 'movements'; filter: TxFilter; label: Said } | { kind: 'entity'; ref: EntityRef };

/** Lo que el núcleo no puede decir porque vive en la app: las frases del historial y de los errores. */
export interface Phrases {
  /** «Se anotó Venta de pan por RD$350.00». Lleva dentro lo que escribió la persona: sale marcada. */
  change(entry: AuditEntry, ctx: { currency: Currency; fields: readonly Field[]; accounts: readonly Account[] }): { did: string; lines: readonly { label: string; old: string | null; new: string | null }[] };
  /** Lo que se le diría a la persona. Tampoco se da por propio: puede llevar un nombre dentro. */
  error(error: unknown): string;
  /** El nombre de un grupo conocido de gastos pequeños: «Café». */
  smallGroup(key: string): string;
}

export type FaultCode =
  | 'datos_invalidos'
  | 'no_existe'
  | 'ambiguo'
  | 'modulo_apagado'
  | 'libro_no_disponible'
  | 'bloqueada'
  | 'no_se_puede'
  | 'fallo';
/** Un error que el modelo puede corregir solo: qué dato, qué se esperaba y qué hay parecido. */
export class ToolFault extends Error {
  override readonly name = 'ToolFault';
  constructor(
    readonly code: FaultCode,
    readonly said: Said,
    readonly extra: { field?: Said; options?: readonly Said[] } = {},
  ) {
    super(code);
  }
}
export const badInput = (field: Said, said: Said): ToolFault => new ToolFault('datos_invalidos', said, { field });

export interface AgentTool<I extends ObjectSchema = ObjectSchema, N extends string = string> {
  readonly name: N;
  readonly title: string;
  readonly description: string;
  readonly input: I;
  readonly risk: 'read' | 'write' | 'screen';
  /** Solo se ofrece con alguno de estos puesto. Sin decirlo, siempre. */
  readonly modules?: readonly ModuleId[];
  /** Vale sin decir de qué libro cuando hay varios. */
  readonly anySpace?: boolean;
  /** Pasa a la forma de hoy una entrada que antes valía, antes de validarla. */
  readonly adapt?: (input: Readonly<Record<string, unknown>>) => Record<string, unknown>;
  run(desk: Desk, input: InputOf<I>): Promise<{ value: OutObject; show?: readonly Piece[] }>;
}
export const defineTool = <const I extends ObjectSchema, const N extends string>(tool: AgentTool<I, N>): AgentTool<I, N> => tool;

const MODULE_NAMES: Record<ModuleId, string> = {
  invoices: 'Facturas',
  taxes: 'Impuestos',
  books: 'Libros contables',
  budget: 'Presupuesto',
  goals: 'Metas',
  subscriptions: 'Suscripciones',
  small_spend: 'Gastos hormiga',
  san: 'San',
};
export const moduleName = (id: ModuleId): Said => wordOf(MODULE_NAMES, id);

/** Lo que sí se puede contestar sin el módulo, para que no se quede en «no hay cifras» si las hay en otro sitio. */
const INSTEAD: Partial<Record<ModuleId, string>> = {
  books: 'Lo que entró y salió está en resumir_dinero; es dinero movido, no la ganancia contable, y hay que decirlo.',
  invoices: 'Lo fiado y lo que deben está en consultar_personas, temas personas y deudas.',
  taxes: 'Poner o quitar el ITBIS a un monto lo hace calcular.',
};
/** Un tema de un módulo apagado: se dice cuál es y quién lo enciende, y no se inventa una cifra. */
export const moduleOff = (id: ModuleId): ToolFault =>
  new ToolFault(
    'modulo_apagado',
    phrase`Este libro no usa el módulo ${moduleName(id)}. Lo enciende la persona en Ajustes, Módulos. De ese módulo no hay cifras.${id in INSTEAD ? phrase` ${wordOf(INSTEAD as Record<ModuleId, string>, id)}` : own('')}`,
  );

/** La mesa de una llamada: un libro, sus ayudas y lo que ya se leyó de él. No guarda nada entre llamadas, salvo las referencias. */
export class Desk {
  readonly ws: Id;
  readonly currency: Currency;
  readonly archived: boolean;
  private readonly kept = new Map<string, Promise<unknown>>();
  constructor(
    readonly cuadra: ReadCuadra,
    readonly space: Workspace,
    /** Los libros que se le dieron a esta conversación o conexión. */
    readonly spaces: readonly Workspace[],
    readonly refs: RefBook,
    readonly modules: ReadonlySet<ModuleId>,
    readonly phrases: Phrases,
    private readonly baseClock: Clock,
  ) {
    this.ws = space.id;
    this.currency = space.currency;
    this.archived = space.archivedAt !== null;
  }

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let value = this.kept.get(key) as Promise<T> | undefined;
    if (value === undefined) this.kept.set(key, (value = load()));
    return value;
  }
  get today(): IsoDate {
    return this.baseClock.today();
  }
  /** Con las cuentas de un san y las archivadas: hacen falta para nombrar un movimiento viejo. */
  accounts(): Promise<AccountWithBalance[]> {
    return this.once('accounts', () => this.cuadra.accounts.list(this.ws, { includeArchived: true }));
  }
  fields(): Promise<Field[]> {
    return this.once('fields', () => this.cuadra.fields.list(this.ws, { includeInactive: true }));
  }
  rules(): Promise<PeriodRules> {
    return this.once('rules', async () => rulesOf((await this.cuadra.settings.allWs(this.ws)) as unknown as Record<string, unknown>));
  }
  /** El reloj con el mes y la semana de este libro: «este mes» es el de la pantalla. */
  async clock(): Promise<SpaceClock> {
    return withRules(this.baseClock, await this.rules());
  }

  money(minor: Minor): Said {
    return money(minor, this.currency);
  }
  moneyOr(minor: Minor | null | undefined): Said | undefined {
    return minor === null || minor === undefined ? undefined : this.money(minor);
  }
  ref(kind: RefKind, id: Id): Said {
    return this.refs.give(this.ws, kind, id);
  }
  refOr(kind: RefKind, id: Id | null | undefined): Said | undefined {
    return id === null || id === undefined ? undefined : this.ref(kind, id);
  }
  needs(id: ModuleId): void {
    if (!this.modules.has(id)) throw moduleOff(id);
  }
}
