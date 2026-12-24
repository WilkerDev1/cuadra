// Topes al leer un archivo ajeno. Un extracto real no se acerca; un archivo hostil o equivocado se rechaza con un
// motivo claro en vez de dejar la pantalla colgada.
import { DomainError } from '../errors';

/** Bytes de un archivo, o caracteres de un texto. */
export const MAX_STATEMENT_BYTES = 12_000_000;
/** Líneas de un solo estado de cuenta. */
export const MAX_STATEMENT_LINES = 20_000;
/** Filas de la tabla, contando las que no son movimientos. */
export const MAX_STATEMENT_ROWS = 40_000;
export const MAX_REFERENCE_LENGTH = 80;
export const MAX_SKIPPED = 50;

/**
 * Por qué no se pudo leer. Va en `details.reason` de `statement_file_invalid`.
 *   empty              no hay nada
 *   too_large          pasa de MAX_STATEMENT_BYTES
 *   too_many_lines     pasa de MAX_STATEMENT_LINES
 *   unknown            no se reconoce el formato
 *   broken             es del formato, pero está cortado o mal hecho
 *   no_lines           se leyó, y no trae ningún movimiento
 *   excel_old, excel, pdf, html, image   es de otro tipo: hay que guardarlo de otra forma o pegar el texto
 *   investment         un QIF de inversiones
 *   password           un PDF con contraseña: hay que pedirla
 *   wrong_password     la contraseña no es esa
 *   scanned            un PDF sin texto: es la foto de un papel
 *   currency           está en otra moneda: details.currency, details.expected
 *   already_imported   todas sus líneas están ya en otra conciliación: details.statementId
 */
export type StatementFileReason =
  | 'empty'
  | 'too_large'
  | 'too_many_lines'
  | 'unknown'
  | 'broken'
  | 'no_lines'
  | 'excel_old'
  | 'excel'
  | 'pdf'
  | 'html'
  | 'image'
  | 'password'
  | 'wrong_password'
  | 'scanned'
  | 'investment'
  | 'currency'
  | 'already_imported';

export const fileInvalid = (reason: StatementFileReason, details: Record<string, unknown> = {}): DomainError =>
  new DomainError('statement_file_invalid', { reason, ...details });
