// Un movimiento, dicho igual en todas las herramientas.
import type { EntityRef, Id, Transaction, TransactionRow } from '../../types';
import { optionById } from '../names';
import { count, day, own, phrase, quote, quoteOr, type Out, type OutObject, type Said } from '../out';
import type { RefKind } from '../refs';
import type { Desk } from '../tool';

type AnyMovement = Pick<Transaction, 'id' | 'date' | 'kind' | 'direction' | 'amountMinor' | 'accountId' | 'description' | 'notes' | 'status' | 'values' | 'counterpart'> & Partial<Pick<TransactionRow, 'runningMinor' | 'split'>>;

export const kindWord = (m: Pick<Transaction, 'kind' | 'direction'>): Said =>
  m.kind === 'income' ? own('entrada')
  : m.kind === 'expense' ? own('salida')
  : m.kind === 'opening' ? own('saldo inicial')
  : m.direction === 'out' ? own('sale hacia otra cuenta propia')
  : own('llega de otra cuenta propia');

export async function movementRows(desk: Desk, items: readonly AnyMovement[]): Promise<OutObject[]> {
  if (items.length === 0) return [];
  const [accounts, fields, files] = await Promise.all([desk.accounts(), desk.fields(), desk.cuadra.attachments.counts(items.map((m) => m.id))]);
  const accountNames = new Map(accounts.map((a) => [a.id, a.name]));
  const options = optionById(fields);
  const nameOf = (id: Id): Said => quote(accountNames.get(id) ?? '');
  return items.map((m) => {
    const named: Record<string, Said> = {};
    const others: Record<string, Out>[] = [];
    for (const f of fields) {
      const v = m.values[f.id];
      if (v === undefined) continue;
      const said = v.type === 'list' ? quote(options.get(v.optionId)?.label ?? '') : v.type === 'bool' ? (v.value ? own('sí') : own('no')) : quote(String(v.value));
      if (f.role === 'category') named['categoria'] = said;
      else if (f.role === 'contact') {
        named['persona'] = said;
        if (v.type === 'list') named['persona_ref'] = desk.ref('persona', options.get(v.optionId)?.mergedIntoId ?? v.optionId);
      } else others.push({ campo: quote(f.label), valor: said });
    }
    return {
      ref: desk.ref('movimiento', m.id),
      fecha: day(m.date),
      tipo: kindWord(m),
      monto: desk.money(m.amountMinor),
      cuenta: nameOf(m.accountId),
      ...(m.counterpart === null ? {} : { otra_cuenta: nameOf(m.counterpart.accountId) }),
      concepto: quote(m.description),
      nota: quoteOr(m.notes),
      ...named,
      ...(others.length === 0 ? {} : { campos: others }),
      ...(m.runningMinor === null || m.runningMinor === undefined ? {} : { saldo_de_la_cuenta_despues: desk.money(m.runningMinor) }),
      ...(m.split === null || m.split === undefined ? {} : { es_parte: phrase`${count(m.split.part)} de ${count(m.split.parts)} de un recibo de ${desk.money(m.split.totalMinor)}` }),
      ...((files.get(m.id) ?? 0) === 0 ? {} : { fotos_o_pdf: count(files.get(m.id)!) }),
      ...(m.status === 'voided' ? { anulado: true } : {}),
    };
  });
}

const REF_OF: Partial<Record<EntityRef['type'], RefKind>> = {
  movement: 'movimiento',
  account: 'cuenta',
  contact: 'persona',
  debt: 'deuda',
  invoice: 'factura',
  statement: 'conciliacion',
  goal: 'meta',
  ledger_account: 'cuenta_contable',
  category: 'categoria',
  schedule: 'fijo',
};
export const entityRef = (desk: Desk, ref: EntityRef | null): Said | undefined => {
  const kind = ref === null ? undefined : REF_OF[ref.type];
  return kind === undefined ? undefined : desk.ref(kind, ref!.id);
};
