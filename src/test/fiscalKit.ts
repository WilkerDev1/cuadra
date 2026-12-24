// Ayudas de PRUEBA para el mes fiscal. No lo importa ningún módulo de la app. RNC, nombres y números inventados.
import type { FiscalProfileInput } from '../core/services/fiscal-profile';
import type { FieldValues, Id, IsoDate, Minor } from '../core/types';
import { booksKit, type BooksKit } from './booksKit';

export const OWN = '999000004';

export interface FiscalKit extends BooksKit {
  /** Por clave: itbis_18, ret_itbis_30… */
  tax: Record<string, Id>;
  field: { contact: Id; reference: Id; payment: Id };
  /** Forma de pago, por clave. */
  pay: Record<string, Id>;
  contact(name: string, taxId?: string | null): Promise<Id>;
  /** Compra de contado. `net` sin ITBIS; con `taxes` lo que se paga ya va sin lo retenido. */
  buy(net: Minor, o?: Entry): Promise<Id>;
  /** Venta anotada, sin factura. */
  sell(net: Minor, o?: Entry): Promise<Id>;
}
export interface Entry {
  who?: Id;
  date?: IsoDate;
  voucher?: string;
  category?: string | null;
  account?: string;
  /** Claves de sus impuestos. Por defecto, ITBIS del 18 %. */
  taxes?: string[];
  pay?: string;
}

const RATE: Readonly<Record<string, readonly [of: 'net' | 'vat', bp: number]>> = {
  itbis_18: ['net', 1800], itbis_16: ['net', 1600], ret_itbis_30: ['vat', 3000], ret_itbis_100: ['vat', 10_000], ret_isr_10: ['net', 1000], ret_isr_2: ['net', 200], ret_isr_15: ['net', 1500], ret_isr_3: ['net', 300], ret_isr_27: ['net', 2700], ret_isr_5: ['net', 500],
};

export async function fiscalKit(o: { today?: IsoDate; seed?: number; profile?: FiscalProfileInput | null } = {}): Promise<FiscalKit> {
  const k = await booksKit({ today: o.today ?? '2026-06-30', ...(o.seed === undefined ? {} : { seed: o.seed }) });
  const c = k.cuadra;
  await c.taxes.enable(k.ws);
  const tax = Object.fromEntries((await c.taxes.list(k.ws, { includeInactive: true })).map((t) => [t.key!, t.id]));
  const fields = await c.fields.list(k.ws);
  const by = (role: string) => fields.find((f) => f.role === role)!;
  const field = { contact: by('contact').id, reference: by('reference').id, payment: by('payment_method').id };
  const pay = Object.fromEntries(by('payment_method').options.map((x) => [x.key!, x.id]));
  for (const [key, purchaseType] of [['mercancia', 9], ['alquiler', 3], ['contador', 2], ['electricidad', 2]] as const) await c.fiscal.setCategory(k.cat[key]!, { purchaseType });
  await c.fiscal.setCategory(k.cat['ventas']!, { incomeType: 1 });
  if (o.profile !== null) {
    await c.fiscal.saveProfile(k.ws, {
      legalName: 'Colmado de Ejemplo SRL', taxId: { kind: 'rnc', value: OWN }, person: 'company', regime: 'ordinary', size: 'small', billing: 'paper', hasEmployees: false, vatPayer: true, sells: 'goods', ...o.profile,
    });
  }

  async function entry(kind: 'income' | 'expense', net: Minor, e: Entry): Promise<Id> {
    const keys = e.taxes ?? ['itbis_18'];
    const half = (v: Minor, bp: number) => Math.floor((v * bp + 5000) / 10_000);
    const vat = keys.filter((x) => x.startsWith('itbis')).reduce((s, x) => s + half(net, RATE[x]![1]), 0);
    const inputs = keys.map((x) => {
      const [of, bp] = RATE[x]!;
      const baseMinor = of === 'net' ? net : vat;
      return { taxId: tax[x]!, baseMinor, amountMinor: x.startsWith('itbis') ? half(baseMinor, bp) : Math.ceil((baseMinor * bp - 5000) / 10_000) };
    });
    const withheld = inputs.filter((_, i) => keys[i]!.startsWith('ret_')).reduce((s, x) => s + x.amountMinor, 0);
    const category = e.category === undefined ? (kind === 'income' ? 'ventas' : 'mercancia') : e.category;
    const values: FieldValues = {
      ...(category === null ? {} : { [k.categoryField]: { type: 'list' as const, optionId: k.cat[category]! } }),
      ...(e.who === undefined ? {} : { [field.contact]: { type: 'list' as const, optionId: e.who } }),
      ...(e.voucher === undefined ? {} : { [field.reference]: { type: 'text' as const, value: e.voucher } }),
      ...(e.pay === undefined ? {} : { [field.payment]: { type: 'list' as const, optionId: pay[e.pay]! } }),
    };
    const { value } = await c.transactions.create({
      accountId: k.acc[e.account ?? 'banco']!, kind, amountMinor: net + vat - withheld, date: e.date ?? '2026-06-10', description: kind === 'income' ? 'Venta de ejemplo' : 'Compra de ejemplo', values,
      ...(inputs.length === 0 ? {} : { taxes: inputs }),
    });
    return value.id;
  }
  return {
    ...k, tax, field, pay,
    contact: async (name, taxId = null) => (await c.contacts.create({ workspaceId: k.ws, name, ...(taxId === null ? {} : { taxId }) }, { acceptTaxId: true })).value.id,
    buy: (net, e = {}) => entry('expense', net, e),
    sell: (net, e = {}) => entry('income', net, e),
  };
}

export const ncf = (type: string, n: number): string => `${type}${String(n).padStart(type.startsWith('E') ? 10 : 8, '0')}`;
