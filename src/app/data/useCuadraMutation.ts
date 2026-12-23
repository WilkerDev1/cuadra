import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import type { Cuadra, DomainError, Mutation } from '../../core';
import { t } from '../../i18n';
import { factOf, playMoment, type Moment } from '../moments';
import { useUiStore } from '../state/uiStore';
import { useCuadra } from './CuadraProvider';
import { errorMessage } from './errorMessage';

/** Clave i18n del aviso, o la clave con parámetros. */
export type ToastSpec = string | { key: string; params?: Record<string, string | number> };

export interface CuadraMutationOptions<I, O> {
  /** Clave i18n del aviso, o función que la calcula a partir del resultado. */
  successToast?: ToastSpec | ((o: O, input: I) => ToastSpec);
  /** Si existe, el aviso lleva «Deshacer» (por ejemplo, anular lo recién creado). */
  undo?: (c: Cuadra, o: O) => Promise<unknown>;
  /**
   * El momento que trae el resultado (`app/moments`). Una respuesta sale con su aviso y además la pantalla puede mover lo
   * que cambió. Con lo demás hay una sola voz: si alguien lo enseña con `useMoment`, `successToast` no sale.
   *
   * Un hecho del libro (la cuenta quedó en cero, la factura se cobró) no hay que decirlo aquí: viene en el resultado y
   * sustituye al texto de `successToast`, con el mismo «Deshacer».
   */
  moment?: (o: O, input: I) => Moment | null;
  /**
   * Los errores salen en un aviso traducido (`errors.<código>`). Pon `false` si el formulario los muestra en
   * línea (campo con error): la promesa de `mutateAsync` igualmente rechaza.
   */
  errorToast?: boolean;
}

function resolve(spec: ToastSpec): { message: string; params?: Record<string, string | number> } {
  return typeof spec === 'string' ? { message: spec } : { message: spec.key, ...(spec.params === undefined ? {} : { params: spec.params }) };
}

export function useCuadraMutation<I, O>(
  fn: (c: Cuadra, input: I) => Promise<Mutation<O>>,
  opts?: CuadraMutationOptions<I, O>,
): UseMutationResult<Mutation<O>, DomainError, I> {
  const cuadra = useCuadra();
  const pushToast = useUiStore((s) => s.pushToast);
  const warn = (error: unknown) => {
    pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
  };
  const successVoice = (result: Mutation<O>, input: I, fact: Moment | null): (() => void) | undefined => {
    const toast = fact === null || opts?.successToast === undefined ? opts?.successToast : { key: fact.announce, params: { ...fact.params } };
    if (toast === undefined) return undefined;
    const spec = resolve(typeof toast === 'function' ? toast(result.value, input) : toast);
    const undo = opts?.undo;
    return () =>
      void pushToast({
        ...spec,
        // Si deshacer falla se dice: en silencio, la persona cree que el movimiento ya no está.
        ...(undo === undefined ? {} : { undo: () => void undo(cuadra, result.value).catch(warn) }),
      });
  };
  return useMutation<Mutation<O>, DomainError, I>({
    mutationFn: (input) => fn(cuadra, input),
    onSuccess: (result, input) => {
      const told = opts?.moment?.(result.value, input) ?? null;
      const fact = told === null || told.level === 'response' ? factOf(result.facts ?? []) : null;
      const say = successVoice(result, input, fact);
      if (told !== null && fact !== null && say !== undefined) {
        // Pagar la última cuota: la fila entra y la deuda queda en cero. El hecho lleva el «Deshacer»; al entrar la fila, se dice.
        playMoment(fact, say);
        playMoment(told);
        return;
      }
      const moment = told ?? fact;
      if (moment === null || moment.level === 'response') say?.();
      if (moment !== null) playMoment(moment, say);
    },
    onError: (error) => {
      if (opts?.errorToast === false) return;
      // El mensaje se traduce aquí (el toast guarda una clave): se usa una clave sintética que `t` devuelve tal cual.
      warn(error);
    },
  });
}
