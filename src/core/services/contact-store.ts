// Lectura de contactos que comparten la ficha, las facturas y las deudas (ARCHITECTURE.md 3.14). Interno: la interfaz
// usa el servicio (contacts.ts).
//
// Un contacto ES una opción del campo con papel `contact`; `contacts` le cuelga la ficha. Quien nunca la llenó no tiene
// fila y se lee con todo vacío. Una opción fundida en otra se lee por la otra.
import type { SqlExecutor } from '../ports';
import type { Contact, ContactKind, Id, TaxIdKind } from '../types';

export type ContactRow = {
  id: Id;
  workspace_id: Id;
  label: string;
  deactivated_at: string | null;
  kind: string | null;
  legal_name: string | null;
  tax_id_kind: string | null;
  tax_id: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  credit_days: number | null;
  credit_limit_minor: number | null;
};
/** Alias fijos: o = field_options, f = fields, c = contacts (LEFT JOIN). */
export const CONTACT_COLUMNS = `o.id, f.workspace_id, o.label, o.deactivated_at, c.kind, c.legal_name, c.tax_id_kind, c.tax_id, c.phone, c.email, c.address, c.notes,
  c.credit_days, c.credit_limit_minor`;
export const CONTACT_TABLES = "field_options o JOIN fields f ON f.id = o.field_id AND f.role = 'contact' LEFT JOIN contacts c ON c.option_id = o.id";

export const toContact = (r: ContactRow): Contact => ({
  id: r.id,
  workspaceId: r.workspace_id,
  name: r.label,
  active: r.deactivated_at === null,
  kind: (r.kind ?? 'other') as ContactKind,
  legalName: r.legal_name ?? '',
  taxId: r.tax_id === null ? null : { kind: r.tax_id_kind as TaxIdKind, value: r.tax_id },
  phone: r.phone ?? '',
  email: r.email ?? '',
  address: r.address ?? '',
  notes: r.notes ?? '',
  creditDays: r.credit_days === null ? null : Number(r.credit_days),
  creditLimitMinor: r.credit_limit_minor === null ? null : Number(r.credit_limit_minor),
});

/** El contacto, o el que lo sustituye si se fundió. null si no existe o no es un contacto. */
export async function loadContact(tx: Pick<SqlExecutor, 'get'>, id: Id): Promise<Contact | null> {
  const row = await tx.get<ContactRow>(
    `SELECT ${CONTACT_COLUMNS} FROM ${CONTACT_TABLES} WHERE o.id = COALESCE((SELECT merged_into_id FROM field_options WHERE id = :id), :id)`,
    { id },
  );
  return row === undefined ? null : toContact(row);
}

/** Un contacto y los que se fundieron en él. `param` es el nombre del parámetro con su id. */
export const sameContactSql = (param: string): string => `(SELECT id FROM field_options WHERE id = :${param} OR merged_into_id = :${param})`;
