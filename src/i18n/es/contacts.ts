// Contactos (dueño: núcleo, core/contacts.ts). Las pantallas añaden aquí las suyas.
export default {
  // ── Por qué dos pueden ser el mismo (possibleDuplicates) ──
  'contacts.duplicate.tax_id': 'Mismo documento',
  'contacts.duplicate.phone': 'Mismo teléfono',
  'contacts.duplicate.email': 'Mismo correo',
  'contacts.duplicate.name': 'Nombre parecido',
  // ── Estado de cuenta (statementText) ──
  'contacts.statement.title': 'Estado de cuenta de {name}',
  'contacts.statement.total_owed': 'Pendiente al {date}: {amount}',
  'contacts.statement.total_owe': 'Por pagar al {date}: {amount}',
  'contacts.statement.total_credit': 'A favor al {date}: {amount}',
  'contacts.statement.total_nothing': 'Sin saldo pendiente al {date}',
  'contacts.statement.pending': 'Lo que falta:',
  'contacts.statement.due': 'vence el {date}',
  'contacts.statement.was_due': 'venció el {date}',
  'contacts.statement.lines': 'Movimientos de la cuenta:',
  'contacts.statement.opening': 'Saldo anterior: {amount}',
  'contacts.statement.balance': 'queda {amount}',
  'contacts.statement.invoice': 'Factura n.º {number}',
  'contacts.statement.credit_note': 'Nota de crédito n.º {number}',
  'contacts.statement.charge': 'Cargo',
  'contacts.statement.payment': 'Pago',
  'contacts.statement.forgiven': 'Saldo perdonado',
  'contacts.statement.settled': 'Cuenta saldada',
} as const;
