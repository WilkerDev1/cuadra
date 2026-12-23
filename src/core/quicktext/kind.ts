// Entrada, salida o transferencia según el verbo. «me pagaron» entra; «pagué» sale; «pasé de Caja a Banco» transfiere.
import { extendBack, overlaps, spanOf } from './text';
import type { Span } from './types';

export type VerbKind = 'income' | 'expense' | 'move' | 'deposit' | 'withdraw';

export interface VerbHit extends Span {
  kind: VerbKind;
  /** 3: una acción dicha en primera persona o sin duda. 2: un nombre («pago», «venta»). 1: un indicio. */
  strength: 1 | 2 | 3;
  /** Sobra en el concepto: «pagué luz» → «Luz»; «Compra de fundas» se queda entera. */
  drop: boolean;
  /** Verbos de pagar o abonar: con una tarjeta delante, pagan la tarjeta. */
  settles?: boolean;
}

const RULES: ReadonlyArray<readonly [RegExp, VerbKind, VerbHit['strength'], boolean, boolean?]> = [
  // Lo que otros hacen conmigo va antes que el verbo suelto.
  [/(?:me|nos) (?:han? )?(?:pagaron|pago|pagado|depositaron|deposito|depositado|transfirieron|transfirio|transferido|enviaron|envio|enviado|mandaron|mando|mandado|pasaron|paso|pasado|dieron|dio|dado|devolvieron|devolvio|devuelto|prestaron|presto|prestado|abonaron|abono|abonado|regalaron|regalo|regalado|entro|entraron|compraron|compro|reembolsaron|reembolso|reintegraron|reintegro|giraron|donaron|dono|cayo|cayeron|llego|llegaron|ingresaron)/, 'income', 3, true],
  [/(?:me|nos) (?:han? )?(?:cobraron|cobro|cobrado|descontaron|desconto|descontado|debitaron|debito|debitado|cargaron|cargado|robaron|multaron|costo|salio en|quitaron)/, 'expense', 3, true],
  [/(?:pagos?|abonos?|transferencias?|depositos?|giros?|remesas?|creditos?) (?:recibid[ao]s?|de clientes?|a (?:tu|su|mi) favor)/, 'income', 3, false],
  [/(?:transferencias?|pagos?|giros?) (?:enviad[ao]s?|realizad[ao]s?|efectuad[ao]s?)/, 'expense', 3, false],
  [/(?:reembolsos?|devolucion(?:es)?|reversos?|reintegros?)/, 'income', 2, false],
  [/(?:pague|pagamos|abone|abonamos|salde|saldamos|cancele|cancelamos)/, 'expense', 3, true, true],
  [/(?:compre|compramos|gaste|gastamos|inverti|invertimos|done|donamos|regale|regalamos|consumi|consumimos|preste|prestamos dinero|envie|enviamos|mande|mandamos|di|dimos|perdi|perdimos|eche|recargue|contrate)/, 'expense', 3, true],
  [/(?:vendi|vendimos|cobramos|recibi|recibimos|recibiste|has recibido|ha recibido|gane|ganamos|entro|entraron|ingrese)/, 'income', 3, true],
  [/cobre/, 'income', 2, true],
  [/(?:deposite|depositamos)/, 'deposit', 3, true],
  [/(?:retire|retiramos|saque|sacamos)/, 'withdraw', 3, true],
  [/retiros?/, 'withdraw', 2, false],
  [/(?:pase|pasamos|transferi|transferimos|movi|movimos|traspase|traspasamos)/, 'move', 3, true],
  [/(?:transferencias?|traspasos?)/, 'move', 2, false],
  [/(?:gastos?|salidas?|egresos?)(?=$|[^a-z])/, 'expense', 2, true],
  [/(?:ingresos?|entradas?)(?! (?:al?|para|del?) )(?=$|[^a-z])/, 'income', 2, true],
  [/pagos?/, 'expense', 2, false, true],
  [/(?:compras?|consumos?|cargos?|debitos?|debitad[ao]|propinas?|facturas?)/, 'expense', 2, false],
  [/(?:ventas?|cobros?|aportes?|donacion(?:es)? recibidas?|ofrendas?|diezmos?|acreditad[ao]|acreditamos)/, 'income', 2, false],
];

/** Pronombres y muletillas que se van con el verbo: «hoy le pagué», «ya me pagaron». */
const LEAD = /(?:(?<![a-z])(?:ya|yo|me|nos|le|les|se|que) )+$/;
const NOT_DONE = /(?<![a-z])(?:no|nunca|sin|falta|faltan|hay que|tengo que|debo)(?: (?:me|nos|le|les|se|lo|la|han?|he|hemos))* ?$/;

/** `denied`: hay un verbo negado o pendiente («no pagué», «falta pagar»). */
export function scanVerbs(folded: string, within: Span): { hits: VerbHit[]; denied: boolean } {
  const text = folded.slice(within.start, within.end);
  const hits: VerbHit[] = [];
  const denied: Span[] = [];
  for (const [re, kind, strength, drop, settles] of RULES) {
    for (const m of text.matchAll(new RegExp(`(?<![a-z0-9])${re.source}(?![a-z0-9])`, 'g'))) {
      const s = spanOf(m, within.start);
      if (hits.some((h) => overlaps(h, s)) || denied.some((d) => overlaps(d, s))) continue;
      // «no pagué», «falta pagar»: no ha ocurrido, el verbo no decide nada.
      if (NOT_DONE.test(folded.slice(within.start, s.start))) {
        denied.push(s);
        continue;
      }
      hits.push({ ...(drop ? extendBack(folded, s, LEAD, within.start) : s), kind, strength, drop, ...(settles === true ? { settles } : {}) });
    }
  }
  return { hits: hits.sort((a, b) => a.start - b.start), denied: denied.length > 0 };
}

/** Los verbos que mandan: los de más fuerza. Si se contradicen, ninguno (`null`). */
export function pickVerb(hits: readonly VerbHit[]): VerbHit | null {
  if (hits.length === 0) return null;
  const top = Math.max(...hits.map((h) => h.strength));
  const strong = hits.filter((h) => h.strength === top);
  const kinds = new Set(strong.map((h) => h.kind));
  return kinds.size > 1 ? null : strong[0]!;
}
