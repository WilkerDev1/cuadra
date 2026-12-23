// Facturas, cotizaciones y notas de crédito (dueño: núcleo, docs/ARCHITECTURE.md 3.14). Las pantallas añaden aquí las suyas.
export default {
  // ── En qué está cada una (invoice-math.invoiceState) ──
  'invoices.state.draft': 'Borrador',
  'invoices.state.open': 'Por cobrar',
  'invoices.state.overdue': 'Vencida',
  'invoices.state.partial': 'Cobrada en parte',
  'invoices.state.paid': 'Cobrada',
  'invoices.state.uncollectible': 'Perdonada',
  'invoices.state.accepted': 'Aceptada',
  'invoices.state.expired': 'Venció',
  'invoices.state.voided': 'Anulada',
  // ── Antigüedad de lo que falta (invoice-math.AGING_BUCKETS) ──
  'invoices.aging.current': 'Al día',
  'invoices.aging.d30': '1 a 30 días',
  'invoices.aging.d60': '31 a 60 días',
  'invoices.aging.d90': '61 a 90 días',
  'invoices.aging.older': 'Más de 90 días',
  // ── Verificación del libro ──
  'invoices.problem.invoice': 'La factura n.º {number} se cambió o se borró por fuera de Cuadra',
  'invoices.problem.quote': 'La cotización n.º {number} se cambió o se borró por fuera de Cuadra',
  'invoices.problem.credit_note': 'La nota de crédito n.º {number} se cambió o se borró por fuera de Cuadra',
} as const;
