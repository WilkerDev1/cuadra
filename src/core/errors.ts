// Errores de dominio (ARCHITECTURE.md 3.2). Un DomainError lleva un código estable que la UI traduce
// con t('errors.' + code) (src/i18n/es/errors.ts). Los RAISE(ABORT, '<codigo>') de los triggers llegan
// como DomainError gracias a los adaptadores de src/data.

/** Lista cerrada de códigos. Es un array para poder comprobar en ejecución si un texto es un código. */
export const ERROR_CODES = [
  'not_found',
  'workspace_archived',
  'account_archived',
  'workspace_mismatch',
  'invalid_amount',
  'invalid_date',
  'description_required',
  'opening_exists',
  'transfer_same_account',
  'transfer_requires_both_sides',
  'kind_change_forbidden',
  'account_change_forbidden',
  'already_voided',
  'not_voided',
  'field_inactive',
  'option_inactive',
  'field_in_use',
  'option_in_use',
  'role_in_use', // ya hay otro campo activo con ese papel: details.fieldId, details.label
  'field_type_immutable',
  'field_value_type_mismatch',
  'duplicate_label',
  'merge_same_option',
  'control_total_mismatch',
  'batch_empty',
  'backup_invalid',
  'backup_checksum',
  'backup_from_newer_version',
  'copy_failed', // no se pudo guardar la copia previa: no se tocó nada
  'db_from_newer_version',
  'migration_failed',
  'migration_checksum',
  'currency_locked',
  'confirmation_mismatch',
  'sqlite_too_old',
  'seq_not_reserved',
  'immutable_column',
  'delete_forbidden',
  'audit_append_only',
  // Añadidos al contrato de 3.2: los lanzan los triggers de 001_init.sql o el propio núcleo.
  'seq_decrease', // trigger accounts_next_seq_monotonic
  'options_require_list_field', // trigger options_only_on_list
  'invalid_recipe', // receta de vista guardada o de plantilla con forma inválida
  // Añadidos en la Oleada 2 (estructura, vistas y plantillas).
  'name_required', // nombre o etiqueta vacíos (espacio, cuenta, campo, opción, vista)
  'template_invalid', // archivo de plantilla con forma inválida (details.issues)
  'invalid_currency', // código ISO o decimales de moneda inválidos
  'invalid_setting', // ajuste desconocido o con un valor que no corresponde
  'merge_different_field', // fusionar opciones de campos distintos
  // Respaldo cifrado e inicio de sesión local (services/backup, services/auth, crypto).
  'password_required', // respaldo cifrado sin contraseña
  'wrong_password', // contraseña incorrecta o sobre cifrado manipulado (AES-GCM no distingue)
  'wrong_recovery_key',
  'too_many_attempts', // demasiados intentos: details.retryAt
  'auth_not_enabled',
  'auth_already_enabled',
  'auth_locked', // la operación exige la sesión abierta
  'password_too_short',
  'password_too_long',
  'profile_name_required',
  'invalid_auto_lock',
  'invalid_pin', // el PIN para prestar el aparato: 4 a 8 cifras
  'wrong_pin',
  'app_lent', // ya está prestado
  'crypto_unavailable', // sin crypto.subtle (contexto no seguro: http://ip-de-la-red)
  // 0.2: periodos cerrados, fijos y deudas.
  'fiscal_profile_invalid', // una respuesta del perfil fiscal no es de las posibles: details.field
  'fiscal_profile_missing',
  'fiscal_sequence_invalid', // details.reason: 'prefix' | 'range' | 'overlap' | 'date'
  'fiscal_sequence_unavailable', // details.reason: 'none' | 'exhausted' | 'expired', details.prefix
  'ecf_invalid', // details.reason: el de EcfProblem, 'no_link' o 'direction'
  'period_closed', // la fecha cae en un periodo cerrado: details.throughDate
  'closing_not_latest', // solo se reabre el último cierre: details.throughDate
  'closing_already_reopened',
  'closing_date_invalid', // cierre con fecha futura o no posterior al último: details.minDate, details.maxDate
  'reason_required', // reabrir un periodo exige un motivo
  'schedule_invalid', // regla de fijo incoherente: details.field
  'schedule_ended',
  'occurrence_resolved', // esa fecha del fijo ya se registró
  'occurrence_not_due', // esa fecha no pertenece al fijo
  'link_mismatch', // el movimiento no encaja con esa fecha del fijo: details.reason ('kind' | 'account' | 'date' | 'amount')
  'debt_settled',
  'debt_not_settled',
  'debt_side_mismatch', // el movimiento no va en el sentido de la deuda (abonar lo que debo es una salida)
  'debt_has_balance', // cerrar como pagada una deuda a la que le falta: details.balanceMinor
  'debt_transaction_linked', // el movimiento ya está en otra deuda
  // Uso profesional (esquema 4).
  'contact_exists', // ya hay un contacto con ese nombre o documento: details.contactId
  'tax_id_invalid', // RNC o cédula con dígito verificador que no cuadra
  'fiscal_number_invalid', // NCF o e-NCF con forma inválida
  'fiscal_number_used', // ese comprobante ya está en otro movimiento o factura: details.transactionId | invoiceId
  'tax_not_applicable', // el impuesto no va en ese sentido o supera el monto
  'invoice_issued', // un documento emitido no se edita: se anula
  'invoice_not_issued',
  'invoice_empty', // sin líneas o sin contacto: details.reason
  'invoice_has_payments', // tiene abonos: hay que anularlos antes
  'statement_open', // la cuenta ya tiene una conciliación abierta: details.statementId
  'statement_done',
  'statement_unbalanced', // terminar con diferencia: details.differenceMinor
  'statement_file_invalid', // no se reconoce el extracto: details.reason
  'movement_reconciled', // el movimiento ya está conciliado: details.statementId
  'movement_moved', // pasó a otra cuenta y el que lo sustituye sigue vivo: details.transactionId, seq, account, workspaceId
  'statement_line_settled', // dentro de compose no se rehace lo ya casado, omitido o marcado: details.lineId o details.transactionId
  'ledger_code_used',
  'ledger_code_invalid', // details.reason: 'format', o 'class' si no empieza por el número de su clase
  'ledger_class_mismatch', // una tarjeta va a un pasivo y el resto del dinero a un activo: details.expected
  'ledger_account_in_use', // tiene asientos o enlaces: no se archiva
  'ledger_account_locked', // las cuentas de dinero se mueven con movimientos, no con asientos
  'journal_unbalanced', // debe ≠ haber: details.differenceMinor
  'budget_invalid',
  'goal_exceeds_balance', // no se puede apartar más de lo disponible: details.availableMinor
  'goal_closed',
  'attachment_too_large', // details.maxBytes
  'attachment_type', // solo imágenes y PDF
  'split_mismatch', // las partes no suman el total: details.differenceMinor; o se tocó una suelta: details.reason, details.transactionIds
  // El dinero de cada día (esquema 6).
  'san_invalid', // el san no cuadra: details.field ('numbers', 'quotaMinor', 'mine', 'priorRounds', 'startDate')
  'account_held', // la cuenta guarda el dinero de un san: se cambia y se cierra desde el san
  'san_closed',
  'san_open_position', // cerrar un san con dinero pendiente: details.positionMinor
  'card_terms_invalid', // corte y límite, solo en una tarjeta y entre 1 y 31
  'share_invalid', // las partes de la cuenta pasan de lo que costó, o no hay con quién partirla
  'write_without_history', // se tocó un movimiento sin dejar acción en el historial (red de seguridad)
  // El contador y su cliente.
  'review_invalid', // el archivo no es una devolución que se pueda leer: details.reason
  'review_other_book', // su base no está en la cadena de ningún libro de este equipo
  'review_not_yours', // se abrió la devolución en la copia de donde salió: es para el cliente
  'review_applied', // ya se aplicó: details.at
  'review_empty', // no hay nada que devolver
  'book_is_yours', // ese libro ya está aquí y no es una copia para revisar
  'book_older', // la copia que hay es más nueva: details.bookAt
  'book_other_history', // mismo espacio, pero su historial no continúa el de la copia
  'book_without_chain', // el respaldo es anterior a la verificación: hay que guardarlo con la versión actual
  'question_closed',
  // Deshacer (undo.ts).
  'changed_later', // lo que se quiere deshacer cambió después: details.entityId, details.path, details.message
  'not_undoable', // no tiene vuelta atrás: details.reason ('person' | 'undo' | 'missing' | 'nothing' | 'differs'), details.message
  'text_too_long', // descripción, notas o etiqueta pasan del máximo: details.reason ('description' | 'notes' | 'label') y details.max
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const CODE_SET: ReadonlySet<string> = new Set(ERROR_CODES);

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && CODE_SET.has(value);
}

export class DomainError extends Error {
  override readonly name = 'DomainError';
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, details?: Record<string, unknown>) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

/** ¿Es un DomainError (opcionalmente, con este código)? Funciona aunque el error cruce un worker. */
export function isDomainError(error: unknown, code?: ErrorCode): error is DomainError {
  if (error instanceof DomainError) return code === undefined || error.code === code;
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { name?: unknown; code?: unknown };
  return e.name === 'DomainError' && isErrorCode(e.code) && (code === undefined || e.code === code);
}

/**
 * Busca un código conocido en un mensaje de SQLite. Acepta el código solo ('delete_forbidden') o al final
 * tras un prefijo del motor ('SQLITE_CONSTRAINT_TRIGGER: delete_forbidden'). Devuelve null si no hay.
 */
export function errorCodeFromMessage(message: string): ErrorCode | null {
  const trimmed = message.trim();
  if (isErrorCode(trimmed)) return trimmed;
  const last = /([a-z][a-z0-9_]*)\s*$/.exec(trimmed);
  const candidate = last?.[1];
  return candidate !== undefined && isErrorCode(candidate) ? candidate : null;
}
