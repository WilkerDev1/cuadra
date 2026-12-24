// Qué hace el asistente con cada cosa que Cuadra sabe hacer. Está entero por tipo: un servicio o un método nuevo que no
// se decida aquí no compila. Lo de escribir (parte 4 del plan) ya tiene dicho a qué herramienta va.
//
// De aquí sale también lo que las herramientas de leer pueden tocar: `ReadCuadra` solo tiene los métodos con `lee`, y
// `readerOf` construye en ejecución un objeto que no tiene ninguno más.
import type { ComposedCuadra, Cuadra } from '../index';

/** Con cualquiera de los dos: aquí solo se sacan los métodos de leer. */
export type AnyCuadra = Cuadra | ComposedCuadra;

export const READ_TOOLS = [
  'contexto_del_libro',
  'buscar_movimientos',
  'resumir_dinero',
  'mirar_adelante',
  'ver_pendientes',
  'consultar_personas',
  'consultar_impuestos',
  'consultar_contabilidad',
  'ver_historial',
  'calcular',
] as const;
export type ReadTool = (typeof READ_TOOLS)[number];

export const WRITE_TOOLS = [
  'anotar_movimientos',
  'corregir_movimientos',
  'guardar_persona',
  'deudas_y_cobros',
  'sanes',
  'facturar',
  'fijos_y_suscripciones',
  'planificar',
  // Aún no está en el catálogo: espera a Papeles. Hasta entonces, el estado de cuenta se trae en Traer y en Conciliar.
  'traer_estado_de_cuenta',
  'contar_caja',
  'organizar_libro',
  'responder_al_contador',
] as const;
export type WriteTool = (typeof WRITE_TOOLS)[number];

interface Read {
  readonly do: 'lee';
  /** Todas las que lo llaman. Una prueba comprueba que de verdad lo hacen. */
  readonly tools: readonly ReadTool[];
}
export type Decision =
  | Read
  | { readonly do: 'escribe'; readonly tool: WriteTool; readonly prepares?: true }
  /** Lo hace la persona: la herramienta `abrir_en_pantalla` la lleva hasta allí. */
  | { readonly do: 'pantalla'; readonly why: string }
  | { readonly do: 'fuera'; readonly why: string };

const lee = (...tools: [ReadTool, ...ReadTool[]]): Read => ({ do: 'lee', tools });
/** También lo que solo se lee para preparar lo que va a escribir esa herramienta. */
const escribe = (tool: WriteTool) => ({ do: 'escribe', tool }) as const;
/** No cambia nada: la herramienta lo lee antes de proponer, y por eso lo tiene a mano. */
const prepara = (tool: WriteTool) => ({ do: 'escribe', tool, prepares: true }) as const;
const pantalla = (why: string) => ({ do: 'pantalla', why }) as const;
const fuera = (why: string) => ({ do: 'fuera', why }) as const;

type Plain = (...args: never[]) => unknown;
export type Coverage = { readonly [S in keyof Cuadra]: Cuadra[S] extends Plain ? Decision : { readonly [M in keyof Cuadra[S]]: Decision } };

// Motivos que se repiten.
const ORDEN = fuera('Colocar cosas en la pantalla no cambia el libro.');
const SESION = fuera('La contraseña y el bloqueo son de la persona.');
const CONEXION = fuera('Quién puede leer el libro desde fuera lo decide la persona en Ajustes, nunca una IA.');
const ACEPTAR = fuera('Lo que espera en una tarjeta lo acepta o lo descarta la persona: quien propone no puede.');
const RESPALDO = fuera('Un respaldo tiene el libro entero: lo guarda y lo recupera la persona.');
const BORRAR = fuera('Borrar para siempre no se ofrece: aquí se anula o se desactiva.');
const EJEMPLO = fuera('Los libros de ejemplo son para conocer Cuadra.');
const DE_OTRO_MODO = (how: string) => fuera(`La misma cifra sale de otro método: ${how}.`);
const ARCHIVAR = pantalla('Archivar saca la cuenta del total: lo hace la persona.');
const CONTABLE = pantalla('El catálogo contable y sus enlaces los cambia la persona.');
const DELICADO = pantalla('Es un paso delicado o que ve alguien de fuera: lo da la persona.');
const FISCAL = pantalla('Lo que se declara a la DGII lo decide y lo marca la persona.');
const MIENTRAS_ESCRIBE = fuera('Ayuda al formulario mientras la persona escribe.');
const ATAJOS = fuera('Una vista guardada es un atajo de la pantalla: aquí el filtro se dice con palabras.');

export const COVERAGE = {
  workspaces: {
    list: fuera('Dice todos los libros del aparato. Los que se le dieron se leen uno a uno con workspaces.get.'),
    get: lee(...READ_TOOLS),
    create: pantalla('Una conexión trabaja en los libros que se le dieron: otro lo abre la persona.'),
    update: pantalla('El nombre y los datos del libro los cambia la persona.'),
    reorder: ORDEN,
    archive: DELICADO,
    unarchive: DELICADO,
    purge: BORRAR,
  },
  accounts: {
    list: lee('contexto_del_libro', 'buscar_movimientos', 'resumir_dinero', 'mirar_adelante', 'ver_historial', 'consultar_personas', 'ver_pendientes'),
    overview: lee('contexto_del_libro'),
    get: DE_OTRO_MODO('accounts.list'),
    archiveCheck: ARCHIVAR,
    create: escribe('organizar_libro'),
    update: escribe('organizar_libro'),
    reorder: ORDEN,
    archive: ARCHIVAR,
    unarchive: escribe('organizar_libro'),
  },
  transactions: {
    get: DE_OTRO_MODO('queries.listTransactions, que además comprueba que sea de ese libro'),
    splitOf: lee('buscar_movimientos'),
    history: lee('ver_historial'),
    check: escribe('anotar_movimientos'),
    create: escribe('anotar_movimientos'),
    createTransfer: escribe('anotar_movimientos'),
    createSplit: escribe('anotar_movimientos'),
    setOpening: escribe('organizar_libro'),
    update: escribe('corregir_movimientos'),
    void: escribe('corregir_movimientos'),
    restore: escribe('corregir_movimientos'),
    setVoidReason: escribe('corregir_movimientos'),
    moveToAccount: escribe('corregir_movimientos'),
    split: escribe('corregir_movimientos'),
    unsplit: escribe('corregir_movimientos'),
    duplicate: MIENTRAS_ESCRIBE,
    suggestDescriptions: MIENTRAS_ESCRIBE,
    habits: MIENTRAS_ESCRIBE,
    fillContext: prepara('anotar_movimientos'),
    createMany: escribe('anotar_movimientos'),
  },
  batches: {
    capture: escribe('anotar_movimientos'),
    previewCapture: escribe('anotar_movimientos'),
    save: escribe('anotar_movimientos'),
    preview: escribe('anotar_movimientos'),
    repeat: escribe('anotar_movimientos'),
    recurring: escribe('anotar_movimientos'),
    list: fuera('El lote en que entró un movimiento sale en su detalle.'),
    get: fuera('El lote en que entró un movimiento sale en su detalle.'),
    void: escribe('corregir_movimientos'),
    restore: escribe('corregir_movimientos'),
  },
  bulk: {
    reclassify: escribe('corregir_movimientos'),
    move: escribe('corregir_movimientos'),
    revert: fuera('Deshacer lo hace la persona desde el Historial.'),
    similar: MIENTRAS_ESCRIBE,
  },
  fields: {
    list: lee('contexto_del_libro', 'buscar_movimientos', 'resumir_dinero', 'consultar_personas', 'ver_historial'),
    formSchema: escribe('anotar_movimientos'),
    dimensions: DE_OTRO_MODO('fields.list'),
    usage: fuera('Cuántos movimientos usan algo: se ve en Ajustes antes de quitarlo.'),
    optionUses: fuera('Cuántos movimientos usan cada opción: se ve en Ajustes.'),
    similarOptions: MIENTRAS_ESCRIBE,
    create: escribe('organizar_libro'),
    update: escribe('organizar_libro'),
    reorder: ORDEN,
    deactivate: escribe('organizar_libro'),
    reactivate: escribe('organizar_libro'),
    delete: BORRAR,
    addOption: escribe('organizar_libro'),
    updateOption: escribe('organizar_libro'),
    reorderOptions: ORDEN,
    deactivateOption: escribe('organizar_libro'),
    reactivateOption: escribe('organizar_libro'),
    retireOption: fuera('Es la vuelta atrás de crear una opción: la usa deshacer.'),
    deleteOption: BORRAR,
    mergeOptions: pantalla('Juntar dos personas o categorías cambia todo lo que tenían: lo confirma la persona.'),
  },
  queries: {
    listTransactions: lee('buscar_movimientos', 'contexto_del_libro', 'resumir_dinero', 'ver_historial'),
    summarize: lee('resumir_dinero'),
    listByDay: DE_OTRO_MODO('queries.listTransactions, y por día queries.summarize'),
    totals: DE_OTRO_MODO('queries.listTransactions y queries.summarize'),
    balances: lee('contexto_del_libro'),
    balanceSeries: fuera('Dibuja la línea del saldo. Cuánto había un día lo da accounts.list con su fecha.'),
    home: DE_OTRO_MODO('accounts.overview y queries.summarize'),
    dashboard: DE_OTRO_MODO('accounts.overview, queries.summarize y attention.list'),
  },
  reports: {
    build: fuera('Es el papel para imprimir: sus cifras salen de queries.summarize y accounts.list.'),
    preset: fuera('Es el papel para imprimir.'),
    issueCode: pantalla('El código de verificación va en un papel que se entrega.'),
  },
  views: {
    list: prepara('organizar_libro'),
    get: ATAJOS,
    save: escribe('organizar_libro'),
    update: escribe('organizar_libro'),
    duplicate: ATAJOS,
    remove: escribe('organizar_libro'),
    restore: fuera('Es la vuelta atrás de quitar una vista: la usa deshacer.'),
    reorder: ORDEN,
  },
  audit: { list: lee('ver_historial'), count: lee('ver_historial'), forEntity: lee('ver_historial') },
  settings: {
    allWs: lee(...READ_TOOLS),
    get: fuera('Los ajustes del aparato son de la persona.'),
    set: fuera('Los ajustes del aparato son de la persona.'),
    all: fuera('Los ajustes del aparato son de la persona.'),
    getWs: DE_OTRO_MODO('settings.allWs'),
    setWs: pantalla('Los ajustes del libro los cambia la persona en Ajustes.'),
    patchWs: pantalla('Los ajustes del libro los cambia la persona en Ajustes.'),
  },
  templates: {
    list: fuera('Las plantillas son para empezar un libro, y eso lo hace la persona.'),
    get: fuera('Las plantillas son para empezar un libro, y eso lo hace la persona.'),
    preview: fuera('Las plantillas son para empezar un libro, y eso lo hace la persona.'),
    applyWithKeys: fuera('Las plantillas son para empezar un libro, y eso lo hace la persona.'),
    apply: fuera('Las plantillas son para empezar un libro, y eso lo hace la persona.'),
    validate: fuera('Lee un archivo de plantilla que elige la persona.'),
    parse: fuera('Lee un archivo de plantilla que elige la persona.'),
    exportFromWorkspace: DELICADO,
    serialize: fuera('Lee un archivo de plantilla que elige la persona.'),
  },
  questions: {
    list: lee('ver_pendientes'),
    get: DE_OTRO_MODO('questions.list'),
    counts: DE_OTRO_MODO('questions.list'),
    ask: escribe('responder_al_contador'),
    answer: escribe('responder_al_contador'),
    retract: pantalla('Es el «Deshacer» de una respuesta: lo pulsa quien la dio.'),
    close: escribe('responder_al_contador'),
    reopen: escribe('responder_al_contador'),
  },
  importCsv: {
    parse: escribe('traer_estado_de_cuenta'),
    decode: escribe('traer_estado_de_cuenta'),
    fromRows: escribe('traer_estado_de_cuenta'),
    pastedTable: escribe('traer_estado_de_cuenta'),
    suggestMapping: escribe('traer_estado_de_cuenta'),
    looksLikeStatement: escribe('traer_estado_de_cuenta'),
    preview: escribe('traer_estado_de_cuenta'),
    previewText: escribe('traer_estado_de_cuenta'),
    commit: escribe('traer_estado_de_cuenta'),
    template: fuera('Es el archivo vacío que baja la persona para llenarlo a mano.'),
  },
  schedules: {
    agenda: DE_OTRO_MODO('forecast.get, que es la lista de Por venir y no trae lo que está en pausa'),
    settled: DE_OTRO_MODO('queries.listTransactions con el periodo'),
    list: lee('mirar_adelante'),
    get: lee('mirar_adelante'),
    create: escribe('fijos_y_suscripciones'),
    update: escribe('fijos_y_suscripciones'),
    pause: escribe('fijos_y_suscripciones'),
    resume: escribe('fijos_y_suscripciones'),
    end: escribe('fijos_y_suscripciones'),
    reopen: escribe('fijos_y_suscripciones'),
    post: escribe('fijos_y_suscripciones'),
    link: escribe('fijos_y_suscripciones'),
    linkCandidates: prepara('fijos_y_suscripciones'),
    postMany: escribe('fijos_y_suscripciones'),
    skip: escribe('fijos_y_suscripciones'),
    skipMany: escribe('fijos_y_suscripciones'),
    unskip: escribe('fijos_y_suscripciones'),
    undo: fuera('Deshacer lo hace la persona desde el Historial.'),
    runDue: fuera('Lo llama la app al abrir: anota lo que ya era automático.'),
    suggest: escribe('fijos_y_suscripciones'),
    dismiss: ORDEN,
    noted: prepara('fijos_y_suscripciones'),
  },
  subscriptions: {
    overview: lee('mirar_adelante'),
    suggest: escribe('fijos_y_suscripciones'),
    accept: escribe('fijos_y_suscripciones'),
    dismiss: ORDEN,
    keep: ORDEN,
    create: escribe('fijos_y_suscripciones'),
    mark: escribe('fijos_y_suscripciones'),
    unmark: escribe('fijos_y_suscripciones'),
    setTrial: escribe('fijos_y_suscripciones'),
    cancel: escribe('fijos_y_suscripciones'),
    resume: escribe('fijos_y_suscripciones'),
  },
  profile: {
    start: fuera('Son las preguntas para empezar un libro, y eso lo hace la persona.'),
    get: fuera('Lo que se contestó al empezar. Lo que cambió con ello ya se ve en cuentas, categorías y módulos.'),
    tasks: fuera('Es la lista para terminar de montar el libro en Inicio.'),
    dismiss: ORDEN,
    addFixed: escribe('fijos_y_suscripciones'),
    preview: pantalla('Los ajustes del libro los cambia la persona en Ajustes.'),
    change: pantalla('Los ajustes del libro los cambia la persona en Ajustes.'),
  },
  sans: {
    list: lee('consultar_personas'),
    get: lee('consultar_personas'),
    totals: lee('consultar_personas'),
    create: escribe('sanes'),
    update: escribe('sanes'),
    setMember: escribe('sanes'),
    setPaid: escribe('sanes'),
    put: escribe('sanes'),
    receive: escribe('sanes'),
    undoMove: pantalla('Quitar una cuota o una mano ya anotada lo hace la persona en la pantalla del san.'),
    close: escribe('sanes'),
    reopen: escribe('sanes'),
  },
  cards: { list: lee('contexto_del_libro'), get: DE_OTRO_MODO('cards.list'), setTerms: escribe('planificar') },
  payday: { get: lee('mirar_adelante') },
  allocation: {
    propose: escribe('planificar'),
    apply: escribe('planificar'),
    undo: fuera('Deshacer lo hace la persona desde el Historial.'),
    dismiss: ORDEN,
  },
  smallSpend: { get: lee('resumir_dinero'), setCap: pantalla('Es un ajuste que no deja historial: el monto de lo pequeño lo pone la persona.') },
  share: { split: escribe('deudas_y_cobros') },
  transferTax: { pay: escribe('anotar_movimientos') },
  debts: {
    list: lee('consultar_personas'),
    outlook: fuera('El camino a cero lo dibuja la pantalla de Deudas; ninguna herramienta lo lee todavía.'),
    get: lee('consultar_personas'),
    totals: lee('consultar_personas'),
    create: escribe('deudas_y_cobros'),
    chargeContact: escribe('deudas_y_cobros'),
    update: escribe('deudas_y_cobros'),
    addCharge: escribe('deudas_y_cobros'),
    addPayment: escribe('deudas_y_cobros'),
    voidEntry: escribe('deudas_y_cobros'),
    restoreEntry: fuera('Es la vuelta atrás de anular una línea: la usa deshacer.'),
    settle: escribe('deudas_y_cobros'),
    reopen: escribe('deudas_y_cobros'),
  },
  taxes: {
    list: lee('consultar_impuestos', 'calcular', 'buscar_movimientos'),
    position: DE_OTRO_MODO('fiscal.month, que dice de dónde sale la diferencia con la hoja'),
    documents: DE_OTRO_MODO('fiscal.documents'),
    suggest: prepara('anotar_movimientos'),
    defaults: escribe('anotar_movimientos'),
    enable: FISCAL,
    create: FISCAL,
    update: FISCAL,
    changeRate: FISCAL,
    deactivate: FISCAL,
    reactivate: FISCAL,
    setDefaults: FISCAL,
  },
  contacts: {
    list: lee('consultar_personas'),
    get: lee('consultar_personas'),
    statement: lee('consultar_personas'),
    outlook: DE_OTRO_MODO('contacts.list y debts.list, que suman lo mismo y dicen qué vence'),
    habits: fuera('Es el resumen de costumbre de la ficha; lo que debe y sus movimientos salen de contacts.get.'),
    duplicates: pantalla('Juntar dos personas o categorías cambia todo lo que tenían: lo confirma la persona.'),
    unmerge: pantalla('Juntar dos personas o categorías cambia todo lo que tenían: lo confirma la persona.'),
    create: escribe('guardar_persona'),
    update: escribe('guardar_persona'),
  },
  invoices: {
    list: lee('consultar_personas'),
    get: lee('consultar_personas'),
    aging: lee('consultar_personas'),
    outlook: DE_OTRO_MODO('invoices.aging'),
    document: fuera('Es el papel para imprimir: lo que dice sale de invoices.get.'),
    defaults: prepara('facturar'),
    suggestLines: prepara('facturar'),
    create: escribe('facturar'),
    update: escribe('facturar'),
    discard: pantalla('Descartar un borrador lo hace la persona: desde aquí no tendría vuelta.'),
    restoreDraft: pantalla('Recuperar un borrador descartado lo hace la persona en Facturas.'),
    fromQuote: escribe('facturar'),
    duplicate: escribe('facturar'),
    creditNote: escribe('facturar'),
    collect: pantalla('Cobrar una factura en concreto lo hace la persona. Un abono a quien la debe va en deudas_y_cobros y cubre lo más viejo.'),
    applyPayment: fuera('Repartir de nuevo un cobro entre facturas: hoy no lo hace ninguna herramienta. Un abono cubre lo más viejo.'),
    issue: DELICADO,
    void: DELICADO,
    correct: DELICADO,
  },
  vouchers: {
    list: lee('buscar_movimientos'),
    get: DE_OTRO_MODO('vouchers.list'),
    companions: escribe('corregir_movimientos'),
    attach: escribe('corregir_movimientos'),
    link: escribe('corregir_movimientos'),
    unlink: escribe('corregir_movimientos'),
    update: escribe('corregir_movimientos'),
    void: DELICADO,
  },
  fiscal: {
    monthToFile: lee('consultar_impuestos'),
    month: lee('consultar_impuestos'),
    documents: lee('consultar_impuestos'),
    nextDue: lee('consultar_impuestos'),
    profile: DE_OTRO_MODO('fiscal.month'),
    profileHistory: FISCAL,
    saveProfile: FISCAL,
    outlook: FISCAL,
    categories: FISCAL,
    newReceipts: FISCAL,
    setCategory: FISCAL,
    preview: FISCAL,
    export: FISCAL,
    ir17: DE_OTRO_MODO('fiscal.month, con lo retenido a otros'),
    consumers: FISCAL,
    pack: FISCAL,
    setCardWithheld: FISCAL,
    filings: DE_OTRO_MODO('fiscal.month, con lo presentado de cada cosa'),
    file: FISCAL,
    unfile: FISCAL,
    restoreFiling: FISCAL,
    readEcf: escribe('anotar_movimientos'),
    saveEcf: escribe('anotar_movimientos'),
    sequences: FISCAL,
    addSequence: FISCAL,
    closeSequence: FISCAL,
    voidUnused: FISCAL,
  },
  forecast: { get: lee('mirar_adelante'), monthly: lee('mirar_adelante') },
  budgets: { month: lee('mirar_adelante'), set: escribe('planificar'), setMany: escribe('planificar'), propose: escribe('planificar') },
  goals: {
    overview: lee('mirar_adelante'),
    get: lee('mirar_adelante'),
    list: DE_OTRO_MODO('goals.overview'),
    create: escribe('planificar'),
    update: escribe('planificar'),
    reorder: ORDEN,
    put: escribe('planificar'),
    take: escribe('planificar'),
    putMany: escribe('planificar'),
    propose: escribe('planificar'),
    close: escribe('planificar'),
    reopen: escribe('planificar'),
  },
  attachments: {
    list: lee('buscar_movimientos'),
    counts: lee('buscar_movimientos', 'consultar_personas'),
    read: fuera('Los bytes de una foto no salen: la persona la ve en el movimiento.'),
    add: escribe('anotar_movimientos'),
    remove: escribe('corregir_movimientos'),
    restore: escribe('corregir_movimientos'),
    usage: fuera('Cuánto ocupan las fotos es cosa del aparato.'),
  },
  relations: { of: lee('buscar_movimientos') },
  integrity: {
    ensureSealed: fuera('La cadena del historial la cuida la app.'),
    verify: pantalla('Verificar el libro entero es largo y su resultado lo mira la persona.'),
    issueCode: pantalla('El código de verificación va en un papel que se entrega.'),
    issued: pantalla('Qué papeles ya se entregaron se ve en Informes y en Libros, junto a cada uno.'),
    verifyCode: pantalla('Verificar el libro entero es largo y su resultado lo mira la persona.'),
  },
  closings: {
    current: lee('contexto_del_libro', 'ver_pendientes'),
    suggest: lee('ver_pendientes'),
    list: fuera('Hasta qué día está cerrado sale en el contexto; quién cerró o reabrió, en el historial.'),
    get: DE_OTRO_MODO('closings.current'),
    year: pantalla('El año dibujado mes a mes; hasta qué día está cerrado ya sale en el contexto.'),
    preview: DE_OTRO_MODO('monthClose.review'),
    close: DELICADO,
    reopen: DELICADO,
  },
  monthClose: { review: lee('ver_pendientes') },
  clients: { portfolio: fuera('Mira todos los libros del aparato, también los que no se le dieron a esta conexión.') },
  cash: {
    last: DE_OTRO_MODO('accounts.overview'),
    list: lee('ver_pendientes'),
    get: fuera('El último conteo sale con su cuenta; los de antes, en ver_pendientes.'),
    compare: prepara('contar_caja'),
    expected: fuera('Lo que dice el libro sale con la cuenta y al comparar lo contado.'),
    explain: prepara('contar_caja'),
    deposit: fuera('A dónde llevar lo que sobra lo sugiere la pantalla: llevarlo es una transferencia.'),
    count: escribe('contar_caja'),
  },
  reconciliation: {
    status: DE_OTRO_MODO('accounts.overview'),
    history: fuera('Hasta cuándo está conciliada cada cuenta sale en el contexto.'),
    preview: escribe('traer_estado_de_cuenta'),
    start: escribe('traer_estado_de_cuenta'),
    get: escribe('traer_estado_de_cuenta'),
    current: lee('ver_pendientes'),
    candidates: escribe('traer_estado_de_cuenta'),
    match: escribe('traer_estado_de_cuenta'),
    unmatch: escribe('traer_estado_de_cuenta'),
    mark: escribe('traer_estado_de_cuenta'),
    unmark: escribe('traer_estado_de_cuenta'),
    markBefore: escribe('traer_estado_de_cuenta'),
    ignore: escribe('traer_estado_de_cuenta'),
    unignore: escribe('traer_estado_de_cuenta'),
    record: escribe('traer_estado_de_cuenta'),
    takeBack: fuera('Deshacer lo que se anotó al conciliar lo hace la persona, en Conciliar o en el Historial.'),
    update: escribe('traer_estado_de_cuenta'),
    finish: DELICADO,
    reopen: DELICADO,
    discard: DELICADO,
  },
  signals: {
    list: lee('ver_pendientes'),
    review: pantalla('Una señal la da por revisada quien la miró.'),
    unreview: pantalla('Una señal la da por revisada quien la miró.'),
  },
  attention: {
    list: lee('ver_pendientes'),
    waiting: fuera('Cuenta lo de todos los libros del aparato, también los que no se le dieron a esta conexión.'),
    snooze: ORDEN,
    closing: DE_OTRO_MODO('monthClose.review'),
  },
  notices: { rings: fuera('Son los avisos del aparato. Lo mismo, pero de este libro, sale de attention.list y forecast.get.') },
  books: {
    catalog: lee('consultar_contabilidad'),
    ledger: lee('consultar_contabilidad'),
    trialBalance: lee('consultar_contabilidad'),
    incomeStatement: lee('consultar_contabilidad'),
    balanceSheet: lee('consultar_contabilidad'),
    cashFlow: lee('consultar_contabilidad'),
    check: lee('consultar_contabilidad'),
    fiscalYear: lee('consultar_contabilidad'),
    journal: DE_OTRO_MODO('books.ledger, cuenta a cuenta'),
    pack: DE_OTRO_MODO('cada estado por separado'),
    links: CONTABLE,
    suggestCode: CONTABLE,
    createAccount: CONTABLE,
    updateAccount: CONTABLE,
    archiveAccount: CONTABLE,
    unarchiveAccount: CONTABLE,
    link: CONTABLE,
    issueCode: pantalla('El código de verificación va en un papel que se entrega.'),
    adjust: pantalla('Un asiento de ajuste lo hace quien lleva la contabilidad.'),
    voidAdjustment: pantalla('Un asiento de ajuste lo hace quien lleva la contabilidad.'),
    adjustments: pantalla('Un asiento de ajuste lo hace quien lleva la contabilidad.'),
    adjustment: pantalla('Un asiento de ajuste lo hace quien lleva la contabilidad.'),
    draftFrom: pantalla('Un asiento de ajuste lo hace quien lleva la contabilidad.'),
  },
  search: {
    find: DE_OTRO_MODO('transactions.list con texto, que busca con la misma regla'),
    lookup: fuera('Trae lo último que se abrió en este aparato.'),
    frequent: fuera('Son los atajos de Buscar antes de escribir.'),
    namesakes: fuera('Solo sirve para dibujar lo marcado en Buscar.'),
  },
  usage: { byModule: fuera('Sirve para avisar antes de apagar un módulo, y eso lo hace la persona.') },
  auth: {
    status: SESION, snapshot: SESION, setup: SESION, unlock: SESION, unlockWithRecoveryKey: SESION, lock: SESION, confirmPassword: SESION, changePassword: SESION,
    regenerateRecoveryKey: SESION, disable: SESION, lend: SESION, takeBack: SESION, forgotPin: SESION, setAutoLock: SESION, touch: SESION, checkIdle: SESION,
    fileKey: SESION, encrypt: SESION, decrypt: SESION, subscribe: SESION,
  },
  connections: {
    list: CONEXION, outgoing: CONEXION, add: CONEXION, setSpaces: CONEXION, remove: CONEXION, resolve: CONEXION, contact: CONEXION, record: CONEXION, subscribe: CONEXION,
    markWritten: CONEXION, renewKey: CONEXION, setGrant: CONEXION, setLimit: CONEXION, startEditing: CONEXION, stopEditing: CONEXION, levelOf: CONEXION,
  },
  agentProposals: {
    list: ACEPTAR, get: ACEPTAR, review: ACEPTAR, accept: ACEPTAR, discard: ACEPTAR, save: ACEPTAR, recording: ACEPTAR, setReply: ACEPTAR, recent: ACEPTAR, spent: ACEPTAR, usualLimit: ACEPTAR, restore: ACEPTAR, entered: ACEPTAR,
  },
  backup: {
    export: RESPALDO, copyBefore: RESPALDO, read: RESPALDO, markVerified: RESPALDO, inspect: RESPALDO, restoreAll: RESPALDO, copies: RESPALDO, copyFile: RESPALDO,
    restoreCopy: RESPALDO, deleteCopy: RESPALDO, importWorkspace: RESPALDO,
  },
  reviews: {
    kindOf: RESPALDO, checkBook: RESPALDO, openBook: RESPALDO, copyOf: RESPALDO, copies: RESPALDO, draft: RESPALDO, export: RESPALDO, read: RESPALDO, apply: RESPALDO,
  },
  demo: { profiles: EJEMPLO, plan: EJEMPLO, seed: EJEMPLO, seedAll: EJEMPLO, build: EJEMPLO, pending: EJEMPLO, resume: EJEMPLO },
  rhythm: {
    of: DE_OTRO_MODO('queries.summarize, que agrupa por día, semana o mes'),
    split: DE_OTRO_MODO('queries.summarize'),
  },
  compose: fuera('No es una herramienta: es por donde pasa todo lo que escriba una.'),
  undo: {
    action: fuera('Deshacer lo hace la persona desde el Historial.'),
    group: fuera('Deshacer lo hace la persona desde el Historial.'),
    outlook: fuera('Deshacer lo hace la persona desde el Historial: es lo que le dice antes.'),
  },
  subscribe: fuera('Avisa a la pantalla de lo que cambió.'),
  info: {
    driver: fuera('Con qué se guarda es cosa del aparato.'),
    schemaVersion: fuera('Con qué se guarda es cosa del aparato.'),
  },
} as const satisfies Coverage;

type Covered = typeof COVERAGE;
type ReadsOf<S extends keyof Covered> = { [M in keyof Covered[S]]: Covered[S][M] extends Read | { readonly prepares: true } ? M : never }[keyof Covered[S]];
/** Lo que una herramienta tiene en la mano: solo los métodos con `lee` y los de preparar, que tampoco cambian nada. */
export type ReadCuadra = { readonly [S in keyof Covered as [ReadsOf<S>] extends [never] ? never : S]: S extends keyof Cuadra ? Pick<Cuadra[S], ReadsOf<S> & keyof Cuadra[S]> : never };

const isRead = (d: unknown): d is Read => typeof d === 'object' && d !== null && (d as Partial<Read>).do === 'lee';

/** Cada servicio con sus métodos de leer y nada más: ni por descuido se llega a uno que escriba. */
export function readerOf(cuadra: AnyCuadra): ReadCuadra {
  const services = cuadra as unknown as Record<string, Record<string, (...args: unknown[]) => unknown>>;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [service, methods] of Object.entries(COVERAGE as Record<string, Record<string, unknown>>)) {
    const reads = Object.keys(methods).filter((m) => isRead(methods[m]) || (methods[m] as { prepares?: true }).prepares === true);
    if (reads.length > 0) out[service] = Object.freeze(Object.fromEntries(reads.map((m) => [m, (...args: unknown[]) => services[service]![m]!(...args)])));
  }
  return Object.freeze(out) as unknown as ReadCuadra;
}

/** «servicio.método» de lo que se lee solo para preparar una escritura. */
export const PREPARES: readonly string[] = Object.entries(COVERAGE as Record<string, Record<string, unknown>>).flatMap(([service, methods]) =>
  Object.entries(methods).flatMap(([method, d]) => ((d as { prepares?: true }).prepares === true ? [`${service}.${method}`] : [])),
);

/** «servicio.método» de lo que se lee, con las herramientas que lo llaman. */
export const READS: ReadonlyMap<string, readonly ReadTool[]> = new Map(
  Object.entries(COVERAGE as Record<string, Record<string, unknown>>).flatMap(([service, methods]) =>
    Object.entries(methods).flatMap(([method, d]) => (isRead(d) ? [[`${service}.${method}`, d.tools] as const] : [])),
  ),
);
