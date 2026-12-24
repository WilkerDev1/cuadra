import { hasKey, t } from '../../../i18n';

/** Por qué el núcleo no aceptó una fila (un código de dominio o uno del monto escrito), en palabras. */
export function rowErrorText(code: string): string {
  const key = `errors.${code}`;
  return t(hasKey(key) ? key : `errors.money.${code}`);
}
