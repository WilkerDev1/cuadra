// Hooks propios de la captura: modo de teclado, fecha de hoy, avisos suaves, sugerencias y categorías frecuentes.
// Todo el acceso a datos va por `useCuadraQuery` / hooks de app/data sobre los servicios del núcleo.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCuadra } from '../../app/data/CuadraProvider';
import { queryDefs } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useAuth, useWorkspace, useWorkspaceId } from '../../app/data/hooks';
import { useToday } from '../../app/state/day';
import { useUiStore } from '../../app/state/uiStore';
import { type Currency, type DescriptionSuggestion, type FillContext, type Id, type Minor, type TransferDraft, type TxDraft, type TxKind, type Warning } from '../../core';
import { getLocale } from '../../i18n/format';
import { amountParts, DEFAULT_CURRENCY } from '../../ui';
import { captureDefs } from './data';
import { hideBalances } from './logic/entry';
import { readQuick, type Reading } from './logic/quick';

export { useToday };

// ── Entorno ───────────────────────────────────────────────────────────────────────────

export { useKeypadMode } from '../../app/state/keypadMode';

/**
 * El valor tras `ms` sin cambios. Compara por contenido (JSON), no por identidad: los borradores se rearman en cada
 * render y, comparando por identidad, el temporizador no pararía nunca.
 */
export function useDebounced<T>(value: T, ms = 300): T {
  const key = JSON.stringify(value) ?? '';
  const [shown, setShown] = useState<{ key: string; value: T }>({ key, value });
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (key === shown.key) return;
    const id = setTimeout(() => setShown({ key, value: latest.current }), ms);
    return () => clearTimeout(id);
  }, [key, ms, shown.key]);
  return shown.value;
}

/** Al empezar el siguiente, el aviso del anterior ya se vio: se quita de encima del monto. Lo que falló se queda. */
export function useClearToasts(): () => void {
  const dismiss = useUiStore((s) => s.dismissToast);
  return useCallback(() => {
    for (const toast of useUiStore.getState().toasts) if (toast.tone !== 'warn') dismiss(toast.id);
  }, [dismiss]);
}

export function useCurrency(): Currency {
  return useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
}

/** `−RD$1,850.00` / `+RD$1,850.00` con el signo correcto (U+2212), para avisos y textos. */
export function useSignedAmount(): (minor: Minor, kind?: TxKind) => string {
  const currency = useCurrency();
  return useCallback((minor, kind) => amountParts(minor, { locale: getLocale(), currency, kind }).text, [currency]);
}

// ── Lecturas ──────────────────────────────────────────────────────────────────────────

/** Avisos suaves de `transactions.check` mientras se escribe (con espera de 350 ms; nunca bloquean). */
export function useSoftWarnings(draft: TxDraft | TransferDraft | null, editingId?: Id): Warning[] {
  const ws = useWorkspaceId();
  const debounced = useDebounced(draft, 350);
  const q = useCuadraQuery({ ...captureDefs.check(ws, debounced, editingId), enabled: debounced !== null, keepPrevious: true });
  const lent = useAuth().lent !== null;
  if (draft === null || debounced === null) return [];
  return lent ? hideBalances(q.data ?? []) : (q.data ?? []);
}

/** Conceptos recientes que empiezan por lo escrito (los más usados primero). */
export function useSuggestions(prefix: string, kind: 'income' | 'expense'): DescriptionSuggestion[] {
  const ws = useWorkspaceId();
  const debounced = useDebounced(prefix.trim(), 150);
  // Con el aparato prestado no sale: los conceptos de antes llevan nombres y deudas de quien lo presta.
  const lent = useAuth().lent !== null;
  const q = useCuadraQuery({ ...captureDefs.suggest(ws, debounced, kind), enabled: !lent, keepPrevious: true });
  return lent ? NO_SUGGESTIONS : (q.data ?? NO_SUGGESTIONS);
}

const NO_SUGGESTIONS: DescriptionSuggestion[] = [];

/** Las costumbres del espacio, para rellenar solo. Se leen una vez y se consultan en cada tecla. */
export function useFillContext(enabled: boolean): { ctx: FillContext | undefined; pending: boolean } {
  const ws = useWorkspaceId();
  // Prestado no se propone nada: lo habitual cuenta a quién se le paga y qué se suele hacer.
  const on = useAuth().lent === null && enabled;
  const q = useCuadraQuery({ ...captureDefs.fill(ws), enabled: on, keepPrevious: true });
  return { ctx: on ? q.data : undefined, pending: on && q.isPending };
}

const NONE: readonly Id[] = [];
/** Los campos sin los que este espacio no guarda un movimiento nuevo (Ajustes › Al anotar). */
export function useRequiredFields(): { required: readonly Id[]; pending: boolean } {
  const q = useCuadraQuery(queryDefs.captureDefaults(useWorkspaceId()));
  return { required: q.data?.required ?? NONE, pending: q.isPending };
}

// ── Guardar deprisa ───────────────────────────────────────────────────────────────────

/**
 * Guardar antes de que llegue lo que hace falta (cuentas, campos, lo habitual): la petición se apunta y se cumple al
 * llegar, con lo que haya escrito entonces. Mientras tanto `waiting`, para que el botón lo diga.
 */
export function useWhenReady<A extends unknown[]>(ready: boolean, run: (...args: A) => void): { ask: (...args: A) => void; waiting: boolean } {
  const [queued, setQueued] = useState<A | null>(null);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!ready || queued === null) return;
    setQueued(null);
    latest.current(...queued);
  }, [ready, queued]);
  return {
    ask: (...args) => {
      if (ready) latest.current(...args);
      else setQueued(args);
    },
    waiting: queued !== null,
  };
}

/** Cuántos movimientos usan cada opción de la categoría en los últimos 12 meses (para los chips frecuentes). */
export function useOptionCounts(fieldId: Id | undefined, kind: 'income' | 'expense'): Array<{ key: string | null; count: number }> {
  const ws = useWorkspaceId();
  const q = useCuadraQuery({ ...captureDefs.optionCounts(ws, fieldId, kind), enabled: fieldId !== undefined });
  return q.data?.groups ?? [];
}

// ── El concepto ya dicho ──────────────────────────────────────────────────────────────

/** Cuánto hay que dejar de escribir el concepto para darlo por dicho. */
const SAID_AFTER = 700;

/**
 * El concepto con el que se propone. Mientras se escribe sigue valiendo el de antes: una categoría no cambia con cada
 * letra. Queda dicho al parar un momento, al elegir uno (`settle`) o al guardar.
 */
export function useSaidConcept(text: string): { concept: string; typing: boolean; type: () => void; settle: () => void } {
  const [held, setHeld] = useState<string | null>(null);
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    if (held === null) return undefined;
    const id = setTimeout(() => setHeld(null), SAID_AFTER);
    return () => clearTimeout(id);
  }, [held, text]);
  const type = useCallback(() => setHeld((h) => h ?? latest.current), []);
  const settle = useCallback(() => setHeld(null), []);
  return { concept: held ?? text, typing: held !== null, type, settle };
}

// ── Captura por texto ─────────────────────────────────────────────────────────────────

/** Lee un texto con las cuentas, los campos y las costumbres del espacio (`logic/quick`). Todo en el dispositivo. */
export function useQuickReader(): (text: string) => Promise<Reading> {
  const cuadra = useCuadra();
  const client = useQueryClient();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const today = useToday();
  return useCallback(
    async (text) => {
      // Las costumbres son las que ya tiene a mano el formulario: se leen una vez, no en cada texto.
      const fill = captureDefs.fill(ws);
      const [accounts, known] = await Promise.all([cuadra.accounts.list(ws), client.fetchQuery({ queryKey: fill.key, queryFn: () => fill.fn(cuadra), meta: { tables: fill.tables } })]);
      return readQuick(text, { today, currency, accounts, fill: known });
    },
    [cuadra, client, ws, currency, today],
  );
}
