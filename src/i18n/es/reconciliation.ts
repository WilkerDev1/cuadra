// Textos de la conciliación (docs/ARCHITECTURE.md 3.12): uno por cada código que devuelve el núcleo. Los de la
// pantalla se añaden aquí.
export default {
  // ── Por qué se propone una pareja ──
  'reconciliation.reason.same_amount': 'Mismo monto',
  'reconciliation.reason.sum': 'Suman lo mismo ({count})',
  'reconciliation.reason.same_day': 'Mismo día',
  'reconciliation.reason.days_later': '{days, plural, one {El banco lo pasó # día después} other {El banco lo pasó # días después}}',
  'reconciliation.reason.days_earlier': '{days, plural, one {El banco lo pasó # día antes} other {El banco lo pasó # días antes}}',
  'reconciliation.reason.same_reference': 'Misma referencia: {text}',
  'reconciliation.reason.same_text': 'Coincide «{text}»',
  'reconciliation.reason.several_alike': '{count, plural, one {Hay # más que serviría igual} other {Hay # más que servirían igual}}',

  // ── Se parece, pero no suma lo mismo ──
  'reconciliation.near.opposite': 'Está anotado al revés: entrada por salida',
  'reconciliation.near.digits': 'Parece el mismo con una cifra cambiada',
  'reconciliation.near.close': 'Se parece, pero el monto es otro',

  // ── Qué hacer con una línea ──
  'reconciliation.propose.match': 'Ya está anotado',
  'reconciliation.propose.schedule': 'Registrar el fijo «{description}»',
  'reconciliation.propose.debt': 'Anotar un abono de «{name}»',
  'reconciliation.propose.transfer': 'Anotar la transferencia «{description}»',
  'reconciliation.propose.movement': 'Anotar «{description}»',

  // ── De qué está hecha la diferencia ──
  'reconciliation.part.lines_pending': '{count, plural, one {# línea del banco sin resolver} other {# líneas del banco sin resolver}}',
  'reconciliation.part.lines_ignored': '{count, plural, one {# línea que dejaste fuera} other {# líneas que dejaste fuera}}',
  'reconciliation.part.amounts_differ': '{count, plural, one {# movimiento cambió de monto} other {# movimientos cambiaron de monto}}',
  'reconciliation.part.opening_gap': 'El banco empieza con otro saldo',
  'reconciliation.part.file_gap': 'El archivo del banco no suma lo que dice',
  'reconciliation.part.unmarked': 'Lo que falta por marcar',
  'reconciliation.hint.mark': 'Este movimiento es justo la diferencia. ¿Lo pasó el banco?',
  'reconciliation.hint.unmark': 'Sin este movimiento, cuadra. ¿Seguro que lo pasó el banco?',
  'reconciliation.hint.opposite': 'Si este movimiento está al revés, cuadra.',

  // ── Al leer el archivo ──
  'reconciliation.note.repeated_dropped': '{count, plural, one {# línea venía repetida y se quitó} other {# líneas venían repetidas y se quitaron}}',
  'reconciliation.note.repeated_kept': '{count, plural, one {# línea es igual a otra. Se dejó por si son dos} other {# líneas son iguales a otras. Se dejaron por si son distintas}}',
  'reconciliation.note.rows_skipped': '{count, plural, one {# fila no se entendió} other {# filas no se entendieron}}',
  'reconciliation.note.signs_guessed': 'El archivo no dice qué entra y qué sale. Se dedujo por las palabras: revísalo',
  'reconciliation.note.balance_mismatch': 'El saldo inicial y las líneas no dan el saldo final del archivo',
  'reconciliation.note.columns_unknown': 'Falta decir qué columna es cada cosa',
} as const;
