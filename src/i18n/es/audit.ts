// Mensajes del historial (dueño: núcleo). Cada acción guarda `message` (una de estas claves) y `params`;
// la pantalla de historial los traduce con t(entry.message, params). Los montos viajan en unidad menor
// (amountMinor, sumMinor…) y NO se interpolan aquí: la UI los formatea con Money.format junto al texto.
// Las acciones del inicio de sesión local usan sus propias claves auth.audit.* (src/i18n/es/auth.ts).
export default {
  // ── Movimientos ──
  'audit.tx.create': 'Se anotó el n.º {seq}: {description}',
  'audit.tx.edit': 'Se editó el n.º {seq}: {description}',
  'audit.tx.void': 'Se anuló el n.º {seq}: {description}',
  'audit.tx.void_reason': 'Se escribió por qué se anuló el n.º {seq}: {description}',
  'audit.tx.move': 'El n.º {seq} de «{from}» pasó a «{to}» con el n.º {toSeq}: {description}',
  'audit.tx.restore': 'Se restauró el n.º {seq}: {description}',
  'audit.transfer.create': 'Se anotó la transferencia n.º {seq}: {description}',
  'audit.transfer.edit': 'Se editó la transferencia n.º {seq}: {description}',
  'audit.transfer.void': 'Se anuló la transferencia n.º {seq}: {description}',
  'audit.transfer.restore': 'Se restauró la transferencia n.º {seq}: {description}',
  'audit.opening.create': 'Se puso el saldo inicial al {date}',
  'audit.opening.edit': 'Se cambió el saldo inicial',
  'audit.opening.void': 'Se anuló el saldo inicial',
  'audit.opening.restore': 'Se restauró el saldo inicial',

  // ── Suscripciones ──
  'audit.subscription.create': 'Se anotó la suscripción «{description}»',
  'audit.subscription.mark': '«{description}» ahora se lleva como suscripción',
  'audit.subscription.unmark': '«{description}» dejó de llevarse como suscripción',
  'audit.subscription.trial': 'Se cambió hasta cuándo es gratis «{description}»',
  'audit.subscription.cancel': 'Se marcó como cancelada «{description}» desde el {on}',
  'audit.subscription.resume': 'Volvió la suscripción «{description}»',

  'audit.profile.change': 'Se cambió para qué se usa «{name}»',

  // ── San ──
  'audit.san.create': 'Se anotó el san «{name}», de {numbers} números',
  'audit.san.edit': 'Se cambió el san «{name}»',
  'audit.san.member': 'En el san «{name}», el número {number} es de {member}',
  'audit.san.paid': 'En el san «{name}», el número {number} puso la ronda {round}',
  'audit.san.unpaid': 'En el san «{name}», se quitó la marca del número {number} en la ronda {round}',
  'audit.san.put': 'Se puso una cuota en el san «{name}»',
  'audit.san.receive': 'Se cobró la mano del san «{name}»',
  'audit.san.put_undo': 'Se deshizo una cuota del san «{name}»',
  'audit.san.receive_undo': 'Se deshizo el cobro de la mano del san «{name}»',
  'audit.san.close': 'Se cerró el san «{name}»',
  'audit.san.write_off': 'Se cerró el san «{name}» y se dio por perdido lo pendiente',
  'audit.san.reopen': 'Se volvió a abrir el san «{name}»',

  // ── Tarjetas y cuentas partidas ──
  'audit.card.terms': 'Se puso el corte de «{name}»: corta el {closingDay} y se paga antes del {dueDay}',
  'audit.card.clear': 'Se quitó el corte de «{name}»',
  'audit.transferTax': 'Se anotó «{description}» con el impuesto de la transferencia',
  'audit.share.mine': 'Se partió «{description}» con {names}',
  'audit.share.theirs': 'Se anotó mi parte de «{description}», que pagó {names}',

  // ── Compras divididas ──
  'audit.split.create': 'Se anotó el n.º {seq}, dividido en {parts} partes: {description}',
  'audit.split.split': 'Se dividió el n.º {seq} en {parts} partes: {description}',
  'audit.split.change': 'Se cambió el reparto del n.º {seq}: {description}',
  'audit.split.join': 'Se juntaron las partes del n.º {seq}: {description}',
  'audit.split.edit': 'Se editó la compra dividida del n.º {seq}: {description}',
  'audit.split.void': 'Se anuló la compra dividida del n.º {seq}: {description}',
  'audit.split.restore': 'Se restauró la compra dividida del n.º {seq}: {description}',

  // ── Lotes, importación y datos de ejemplo ──
  'audit.batch.capture': '{count, plural, one {Se guardó un lote de # movimiento} other {Se guardó un lote de # movimientos}}',
  'audit.batch.append': '{count, plural, one {Se añadió # movimiento al lote «{label}»} other {Se añadieron # movimientos al lote «{label}»}}',
  'audit.batch.import': '{count, plural, one {Se importó # movimiento} other {Se importaron # movimientos}}',
  'audit.batch.void': '{count, plural, one {Se anuló el lote «{label}» (# movimiento)} other {Se anuló el lote «{label}» (# movimientos)}}',
  'audit.batch.restore': '{count, plural, one {Se restauró el lote «{label}» (# movimiento)} other {Se restauró el lote «{label}» (# movimientos)}}',
  'audit.bulk.reclassify': '{count, plural, one {Se cambió # movimiento} other {Se cambiaron # movimientos}} a «{what}»',
  'audit.bulk.date': '{count, plural, one {Se cambió la fecha de # movimiento} other {Se cambió la fecha de # movimientos}} al {date}',
  'audit.bulk.account': '{count, plural, one {# movimiento pasó} other {# movimientos pasaron}} a «{to}»',
  'audit.bulk.taxes': '{count, plural, one {Se cambiaron los impuestos de # movimiento} other {Se cambiaron los impuestos de # movimientos}}: {what}',
  'audit.bulk.void': '{count, plural, one {Se anuló # movimiento a la vez} other {Se anularon # movimientos a la vez}}',
  'audit.bulk.revert': '{count, plural, one {Se deshizo un cambio en # movimiento} other {Se deshizo un cambio en # movimientos}}',
  'audit.import.commit': '{imported, plural, one {Se importó # movimiento de «{fileName}»} other {Se importaron # movimientos de «{fileName}»}}',
  'audit.demo.seed': 'Se cargaron los datos de ejemplo «{name}» ({transactions} movimientos)',

  // ── Respaldo ──
  'audit.backup.restore': 'Se restauró un respaldo del {backupCreatedAt}',
  'audit.workspace.import': 'Se importó el espacio «{sourceName}» desde un respaldo como «{name}»',
  'audit.workspace.import_paused': 'Se importó el espacio «{sourceName}» desde un respaldo como «{name}», con sus fijos automáticos en pausa',

  // ── Contador ──
  'audit.question.ask': 'Se preguntó: {text}',
  'audit.question.answer': 'Se contestó «{text}»: {answer}',
  'audit.question.close': '{count, plural, one {Se cerró una pregunta} other {Se cerraron # preguntas}}',
  'audit.question.reopen': 'Se volvió a abrir una pregunta',
  'audit.question.unanswer': 'Se quitó la respuesta a «{text}»',
  'audit.review.open': 'Se abrió el libro de «{name}» para revisarlo',
  'audit.review.renew': 'Llegó un libro más nuevo de «{name}»',
  'audit.review.reapply': '{count, plural, one {Llegó un libro más nuevo y se volvió a poner # cambio} other {Llegó un libro más nuevo y se volvieron a poner # cambios}}',
  'audit.review.apply': '{applied, plural, =0 {Se revisó lo que devolvió {from} sin aplicar nada} one {Se aplicó # cambio de {from}} other {Se aplicaron # cambios de {from}}}',

  // ── Espacios ──
  'audit.workspace.create': 'Se creó el espacio «{name}»',
  'audit.workspace.edit': 'Se cambió la configuración del espacio «{name}»',
  'audit.workspace.periods': 'Se cambió cuándo empiezan los periodos de «{name}»',
  'audit.workspace.signals': 'Se cambió desde qué monto avisan las señales de «{name}»',
  'audit.workspace.rename': 'El espacio ahora se llama «{name}»',
  'audit.workspace.archive': 'Se archivó el espacio «{name}»',
  'audit.workspace.unarchive': 'Se recuperó el espacio «{name}»',
  'audit.workspace.purge': 'Se borró definitivamente el espacio «{name}» ({transactions} movimientos)',
  'audit.template.apply': 'Se creó «{name}» con la plantilla {templateName}',

  // ── Cuentas ──
  'audit.account.create': 'Se creó la cuenta «{name}»',
  'audit.account.edit': 'Se cambió la cuenta «{name}»',
  'audit.account.rename': 'La cuenta «{oldName}» ahora se llama «{name}»',
  'audit.account.archive': 'Se archivó la cuenta «{name}»',
  'audit.account.unarchive': 'Se recuperó la cuenta «{name}»',

  // ── Campos y opciones ──
  'audit.field.create': 'Se creó el campo «{label}»',
  'audit.field.edit': 'Se cambió el campo «{label}»',
  'audit.field.rename': 'El campo «{oldLabel}» ahora se llama «{label}»',
  'audit.field.deactivate': 'Se desactivó el campo «{label}»',
  'audit.field.reactivate': 'Se reactivó el campo «{label}»',
  'audit.field.delete': 'Se borró el campo sin usar «{label}»',
  'audit.option.create': 'Se añadió la opción «{label}» a {fieldLabel}',
  'audit.option.edit': 'Se cambió la opción «{label}»',
  'audit.option.rename': 'La opción «{oldLabel}» ahora se llama «{label}»',
  'audit.option.deactivate': 'Se desactivó la opción «{label}»',
  'audit.option.reactivate': 'Se reactivó la opción «{label}»',
  'audit.option.delete': 'Se borró la opción sin usar «{label}»',
  'audit.contact.unmerge': '«{name}» volvió a ir aparte de «{target}»',
  'audit.option.merge': '{movedCount, plural, =0 {«{sourceLabel}» se fusionó con «{targetLabel}»} one {«{sourceLabel}» se fusionó con «{targetLabel}» (# movimiento)} other {«{sourceLabel}» se fusionó con «{targetLabel}» (# movimientos)}}',

  // ── Vistas guardadas ──
  'audit.view.create': 'Se guardó la vista «{name}»',
  'audit.view.edit': 'Se cambió la vista «{name}»',
  'audit.view.duplicate': 'Se duplicó una vista como «{name}»',
  'audit.view.remove': 'Se quitó la vista «{name}»',
  'audit.view.restore': 'Volvió la vista «{name}»',

  // ── Fijos ──
  'audit.schedule.create': 'Se creó el fijo «{description}»',
  'audit.schedule.edit': 'Se cambió el fijo «{description}»',
  'audit.schedule.pause': 'Se puso en pausa el fijo «{description}»',
  'audit.schedule.resume': '{skipped, plural, =0 {Se reanudó el fijo «{description}»} one {Se reanudó el fijo «{description}» (se omitió # fecha de la pausa)} other {Se reanudó el fijo «{description}» (se omitieron # fechas de la pausa)}}',
  'audit.schedule.end': 'Se terminó el fijo «{description}»',
  'audit.schedule.post': 'Se registró el n.º {seq} de un fijo: {description}',
  'audit.schedule.link': 'El n.º {seq} se enlazó con el fijo «{description}»',
  'audit.schedule.auto': 'Se registró solo el n.º {seq}: {description}',
  'audit.schedule.post_many': '{count, plural, one {Se registró # fecha de los fijos} other {Se registraron # fechas de los fijos}}',
  'audit.schedule.skip': 'Se omitió «{description}» del {dueDate}',
  'audit.schedule.skip_many': '{count, plural, one {Se omitió # fecha de los fijos} other {Se omitieron # fechas de los fijos}}',
  'audit.schedule.unskip': 'Se recuperó «{description}» del {dueDate}',
  'audit.schedule.undo': '{count, plural, one {Se deshizo «{description}» del {dueDate}: vuelve a estar pendiente} other {Se deshicieron # fechas de los fijos: vuelven a estar pendientes}}',
  'audit.schedule.undo_create': 'Se deshizo: «{description}» ya no está entre los fijos',
  'audit.schedule.undo_resume': 'Se deshizo: el fijo «{description}» sigue en pausa',
  'audit.schedule.undo_reopen': 'Se deshizo: «{description}» sigue terminado',
  'audit.schedule.reopen': '{skipped, plural, =0 {Se volvió a poner el fijo «{description}»} one {Se volvió a poner el fijo «{description}» (se omitió # fecha)} other {Se volvió a poner el fijo «{description}» (se omitieron # fechas)}}',

  // ── Deudas ──
  'audit.debt.create': 'Se anotó la deuda «{name}»',
  'audit.debt.edit': 'Se cambió la deuda «{name}»',
  'audit.debt.charge': 'Se sumó un cargo a la deuda «{name}»',
  'audit.debt.payment': 'Se anotó un abono a la deuda «{name}»',
  'audit.debt.link_charge': 'Se enlazó el n.º {seq} como cargo de la deuda «{name}»',
  'audit.debt.link_payment': 'Se enlazó el n.º {seq} como abono de la deuda «{name}»',
  'audit.debt.void_charge': 'Se anuló un cargo de la deuda «{name}»',
  'audit.debt.void_payment': 'Se anuló un abono de la deuda «{name}»',
  'audit.debt.restore_charge': 'Volvió a contar un cargo de la deuda «{name}»',
  'audit.debt.restore_payment': 'Volvió a contar un abono de la deuda «{name}»',
  'audit.debt.paid': 'Se saldó la deuda «{name}»',
  'audit.debt.forgiven': 'Se perdonó la deuda «{name}»',
  'audit.debt.reopen': 'Se reabrió la deuda «{name}»',
  'audit.debt.apply_payment': 'Se cambió a qué facturas fue un abono de «{name}»',

  // ── Facturas, cotizaciones y notas de crédito ──
  'audit.invoice.create': 'Se empezó una factura para «{name}»',
  'audit.invoice.edit': 'Se cambió el borrador de factura de «{name}»',
  'audit.invoice.discard': 'Se descartó el borrador de factura de «{name}»',
  'audit.invoice.undiscard': 'Se recuperó el borrador de factura de «{name}»',
  'audit.invoice.issue': 'Se emitió la factura n.º {number} a «{name}»',
  'audit.invoice.collect': 'Se cobró la factura n.º {number} de «{name}»',
  'audit.invoice.void': 'Se anuló la factura n.º {number} de «{name}»: {reason}',
  'audit.quote.create': 'Se empezó una cotización para «{name}»',
  'audit.quote.edit': 'Se cambió el borrador de cotización de «{name}»',
  'audit.quote.discard': 'Se descartó el borrador de cotización de «{name}»',
  'audit.quote.undiscard': 'Se recuperó el borrador de cotización de «{name}»',
  'audit.quote.issue': 'Se emitió la cotización n.º {number} a «{name}»',
  'audit.quote.void': 'Se anuló la cotización n.º {number} de «{name}»: {reason}',
  'audit.contact.create': 'Se añadió a «{name}»',
  'audit.contact.retire': 'Se retiró a «{name}»',
  'audit.contact.edit': 'Se cambiaron los datos de «{name}»',
  'audit.credit.create': 'Se empezó una nota de crédito para «{name}»',
  'audit.credit.edit': 'Se cambió el borrador de nota de crédito de «{name}»',
  'audit.credit.discard': 'Se descartó el borrador de nota de crédito de «{name}»',
  'audit.credit.undiscard': 'Se recuperó el borrador de nota de crédito de «{name}»',
  'audit.credit.issue': 'Se emitió la nota de crédito n.º {number} a «{name}»',
  'audit.credit.void': 'Se anuló la nota de crédito n.º {number} de «{name}»: {reason}',

  // ── Impuestos ──
  'audit.tax.set_default': 'Se eligieron los impuestos de «{label}»',
  'audit.tax.clear_default': '«{label}» ya no propone impuestos',
  'audit.tax.enable': 'Se activaron los impuestos',
  'audit.tax.create': 'Se creó el impuesto «{name}»',
  'audit.tax.edit': 'Se cambió el impuesto «{name}»',
  'audit.tax.rate': 'Desde el {from}, «{oldName}» pasa a ser «{name}»',
  'audit.tax.deactivate': 'Se desactivó el impuesto «{name}»',
  'audit.tax.reactivate': 'Se reactivó el impuesto «{name}»',

  // ── Datos fiscales, numeración y lo que se presenta ──
  'audit.fiscal.profile': 'Se cambiaron los datos fiscales',
  'audit.fiscal.profile_from': 'Se cambiaron los datos fiscales desde el {from}',
  'audit.fiscal.category': 'Se eligió a qué va «{label}» en los envíos a la DGII',
  'audit.fiscal.sequence': 'Se registraron los comprobantes del {from} al {to}',
  'audit.fiscal.sequence_close': 'Se dejó de usar un rango de comprobantes {prefix}',
  'audit.fiscal.unused': '{count, plural, one {Se anuló # comprobante sin usar} other {Se anularon # comprobantes sin usar}}, del {from} al {to}',
  'audit.fiscal.card': 'Se anotó el ITBIS que retuvo la tarjeta en {month}',
  'audit.filing.file': 'Se marcó como presentado: {obligation} de {period}',
  'audit.filing.restore': 'Volvió la marca de presentado de {obligation} de {period}',
  'audit.filing.void': 'Se quitó la marca de presentado de {obligation} de {period}: {reason}',

  // ── Verificación ──
  'audit.integrity.start': '{movements, plural, =0 {Se activó la verificación} one {Se activó la verificación con # movimiento} other {Se activó la verificación con # movimientos}}',
  'audit.code.issue': 'Se emitió el código {display} para «{title}»',

  // ── Cierres, arqueo y señales ──
  'audit.closing.close': 'Se cerró el periodo hasta el {through}',
  'audit.closing.reopen': 'Se reabrió el periodo cerrado hasta el {through}: {reason}',
  'audit.cash.match': 'Se contó «{name}» y cuadró',
  'audit.cash.count': 'Se contó «{name}» y no cuadró',
  'audit.cash.adjusted': 'Se contó «{name}» y se anotó el ajuste n.º {seq}',
  'audit.cash.sold': 'Se contó «{name}» y se anotó la venta del día, n.º {seq}',
  'audit.statement.start': 'Se empezó a conciliar «{name}» hasta el {through}',
  'audit.statement.record': '{count, plural, one {Se anotó # movimiento desde el estado de cuenta de «{name}»} other {Se anotaron # movimientos desde el estado de cuenta de «{name}»}}',
  'audit.statement.takeBack': '{count, plural, one {Se deshizo # movimiento anotado desde el estado de cuenta de «{name}»} other {Se deshicieron # movimientos anotados desde el estado de cuenta de «{name}»}}',
  'audit.statement.group': 'Se emparejaron {count} líneas del banco con un movimiento en «{name}»',
  'audit.statement.ignore': '{count, plural, one {Se dejó fuera # línea del banco} other {Se dejaron fuera # líneas del banco}} en «{name}»: {reason}',
  'audit.statement.done': 'Se concilió «{name}» hasta el {through}',
  'audit.statement.reopen': 'Se reabrió la conciliación de «{name}» hasta el {through}',
  'audit.statement.discard': 'Se descartó la conciliación de «{name}» hasta el {through}',
  'audit.signal.review': 'Se marcó una señal como revisada',
  'audit.signal.review_note': 'Se marcó una señal como revisada: {note}',
  'audit.signal.unreview': 'Una señal volvió a quedar sin revisar',

  // ── Comprobantes ──
  'audit.voucher.add': 'Se puso el comprobante {number}',
  'audit.voucher.none': 'Se dijo que no tiene comprobante',
  'audit.voucher.edit': 'Se cambió el comprobante {number}',
  'audit.voucher.link': 'El comprobante {number} respalda algo más',
  'audit.voucher.unlink': 'El comprobante {number} dejó de respaldar algo',
  'audit.voucher.void': 'Se anuló el comprobante {number}: {reason}',

  // ── Libros ──
  'audit.books.create': 'Se creó la cuenta {code} {name} del catálogo',
  'audit.books.edit': 'Se cambió la cuenta {code} {name} del catálogo',
  'audit.books.archive': 'Se archivó la cuenta {code} {name} del catálogo',
  'audit.books.unarchive': 'Se recuperó la cuenta {code} {name} del catálogo',
  'audit.books.link': '«{label}» ahora va a la cuenta {code} {name}',
  'audit.books.entry': 'Se anotó el asiento n.º {number}: {memo}',
  'audit.books.void': 'Se anuló el asiento n.º {number}: {reason}',

  // ── Presupuesto ──
  'audit.budget.set': 'Se puso un tope a «{label}»',
  'audit.budget.clear': 'Se quitó el tope de «{label}»',
  'audit.budget.set_goal': 'Se puso una meta a «{label}»',
  'audit.budget.clear_goal': 'Se quitó la meta de «{label}»',
  'audit.budget.set_many': 'Se cambió el presupuesto de {count, plural, one {# categoría} other {# categorías}}',

  // ── Apartados ──
  'audit.goal.create': 'Se creó el apartado «{name}»',
  'audit.goal.edit': 'Se cambió el apartado «{name}»',
  'audit.goal.put': 'Se metió dinero en el apartado «{name}»',
  'audit.goal.take': 'Se sacó dinero del apartado «{name}»',
  'audit.goal.put_many': '{count, plural, one {Se metió dinero en # apartado} other {Se metió dinero en # apartados}}',
  'audit.allocation.apply': 'Se repartió lo que había para gastar',
  'audit.allocation.undo': 'Se deshizo un reparto',
  'audit.goal.close': 'Se cerró el apartado «{name}»',
  'audit.goal.reopen': 'Se reabrió el apartado «{name}»',

  'audit.attachment.add': '{count, plural, one {Se adjuntó «{name}» al n.º {seq}: {description}} other {Se adjuntaron # archivos al n.º {seq}: {description}}}',
  'audit.attachment.remove': 'Se quitó «{name}» del n.º {seq}: {description}',
  'audit.attachment.restore': 'Se recuperó «{name}» en el n.º {seq}: {description}',

  // ── Ajustes ──
  'audit.settings': 'Se cambiaron los ajustes',
} as const;
