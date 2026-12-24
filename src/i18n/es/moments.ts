// Lo que se dice cuando algo termina o cuadra: lo oye el lector de pantalla y, si la persona ya cambió de pantalla, sale
// en un aviso. Una frase, el hecho y nada más.
export default {
  record_saved: 'Anotado',
  batch_balanced: 'Cuadra',
  import_done: '{n, plural, one {# movimiento anotado} other {# movimientos anotados}}',
  import_matched: '{n, plural, one {# movimiento anotado} other {# movimientos anotados}}. El archivo y el libro suman lo mismo.',
  backup_verified: 'Respaldo comprobado',
  book_verified: 'El libro cuadra',
  backup_first: 'Respaldo comprobado. Guárdalo fuera de este equipo.',
  debt_cleared: '{name} está al día',
  debt_cleared_owe: 'Ya no le debes a {name}',
  debt_cleared_one: 'Pagada la deuda «{name}»',
  debt_cleared_one_owe: 'Terminaste de pagar «{name}»',
  invoice_paid: 'Factura n.º {number} cobrada',
  debt_settled: 'Saldada',
  goal_reached: 'Meta completa: {name}',
  setup_done: 'Todo listo para anotar',
  cash_matched: 'La caja cuadra',
  statement_balanced: 'Diferencia cero',
  statement_done: '{name} conciliada hasta el {date}',
  month_ready: 'Nada por arreglar en {name}',
  month_closed: 'Cerrado: {name}',
} as const;
