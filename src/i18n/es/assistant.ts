// Lo que propone o hace otra IA: la tarjeta, la hoja de cada una y la franja. Quien lee puede no saber qué es un MCP.
export default {
  someone: 'Un asistente',

  // El botón dice lo que hace
  'do.add': 'Anotar {amount}',
  'do.fix': 'Corregir a {amount}',
  'do.void': 'Anular {amount}',
  'do.voidIt': 'Anular',
  'do.saveOne': 'Guardar el cambio',
  'do.saveMany': 'Guardar los cambios',
  'do.phone': 'Guardar el teléfono',
  'do.create': 'Crear',
  'do.accept': 'Aceptar',
  'do.addMany': 'Anotar los {n}',
  'do.acceptMany': 'Aceptar los {n} cambios',
  changeIt: 'Cambiar {name}',
  discard: 'Descartar',
  remove: 'Quitar',
  undo: 'Deshacer',

  'debt.owed': 'Te debe',
  'debt.owe': 'Le debes',
  changed: 'Cambió desde que se propuso',
  same: 'Ya está así',
  changedNow: 'El libro cambió mientras lo mirabas. Míralo otra vez.',
  parts: 'Partes',
  noCategory: 'Sin categoría',
  ink: 'Anotado',
  'ink.edit': 'Guardado',
  'ink.void': 'Anulado',
  undone: 'Deshecho',
  discarded: 'Descartado: {name}',
  discardedMany: '{n} cambios descartados',

  // Varias a la vez
  title: 'Propuestas',
  'of.title': 'Lo que propone {name}',
  acceptAll: 'Aceptar {n, plural, one {el cambio} other {los # cambios}}',
  seeDoubts: 'Ver {n, plural, one {el que tiene dudas} other {los # con dudas}}',
  many: '{n, plural, one {# cambio} other {# cambios}}',
  clear: 'Nada por aceptar',
  reviewAll: 'Revisar los {n} cambios',
  loadError: 'No se pudo leer lo propuesto.',
  retry: 'Reintentar',

  // Lo que hizo
  did: 'Lo que hizo',
  'did.title': 'Lo que hizo {name}',
  'did.line': '{name} hizo {n, plural, one {# cambio} other {# cambios}}',
  'did.see': 'Ver',
  'did.undoAll': 'Deshacer todo',
  'did.undoAll.title': '¿Deshacer lo de estas {n} veces?',
  'did.before': 'Antes',
  'did.none': 'No ha cambiado nada',

  // La franja
  editing: '{name} está editando',
  'editing.left': '{n, plural, one {# minuto} other {# minutos}}',
  'editing.stop': 'Parar',
  'editing.stopIt': 'Parar a {name}',
  'editing.stopped': '{name} ya no puede editar',
} as const;
