// Lo que comparten las pantallas de Personas, Deudas y Facturas: a dónde se va, cómo se dicen las cosas en un papel y las
// acciones que se hacen desde más de un sitio.
import { useCallback, useLayoutEffect, useMemo, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../app/data/CuadraProvider';
import { useCurrency, useFields, useWorkspaceId, useWorkspaceSetting } from '../../app/data/hooks';
import { openExternal } from '../../app/data/openExternal';
import { useReversible } from '../../app/data/useReversible';
import { hrefOf, resolveTo } from '../../app/registry/links';
import { useGo } from '../../app/registry/navigation';
import { useSheet } from '../../app/registry/sheet';
import type { DebtSide, Id, Minor } from '../../core';
import { t as tGlobal, useT } from '../../i18n';
import { useUiStore } from '../../app/state/uiStore';
import { useAmountsHidden } from '../../ui';
import { whatsAppUrl } from './logic/people';
import { paperWords, type PaperWords } from './paper/sheet';

/** Con menos sitio, la tabla no cabe entera y van filas. */
export const TABLE_REM = 52;

/** Ir a una pantalla del espacio y su `href`, para las filas que son enlaces. */
export function usePlace(): { go: (path: string, replace?: boolean) => void; href: (path: string) => string; open: (path: string) => { href: string; onOpen: () => void } } {
  const ws = useWorkspaceId();
  const goTo = useGo();
  return useMemo(() => {
    const at = (path: string) => resolveTo('workspace', path, ws);
    const go = (path: string, replace = false) => goTo(at(path), replace ? { replace } : {});
    const href = (path: string) => hrefOf(at(path));
    return { go, href, open: (path) => ({ href: href(path), onOpen: () => go(path) }) };
  }, [ws, goTo]);
}

/** Las palabras de un papel que sale de la app: siempre con sus montos. */
export function usePaperWords(): PaperWords {
  const t = useT();
  const currency = useCurrency();
  return useMemo(() => paperWords(t, currency), [t, currency]);
}

/** Las del papel que se mira en la pantalla: con «Esconder montos», tapadas como todo lo demás. */
export function useScreenPaperWords(): PaperWords {
  const t = useT();
  const currency = useCurrency();
  const masked = useAmountsHidden();
  return useMemo(() => paperWords(t, currency, masked), [t, currency, masked]);
}

/** La clave de un formulario de la hoja: con la lista al lado se pide otra persona sin cerrarla. Lo escrito era para la
 *  anterior, así que se empieza de cero y cerrar ya no pregunta por ello. */
export function useAskedFor(): string {
  const [params] = useSearchParams();
  const { setDirty } = useSheet();
  const asked = params.toString();
  useLayoutEffect(() => setDirty(false), [asked]);
  return asked;
}

/** La lista de categorías y la de personas del espacio. */
export function useListField(role: 'category' | 'contact') {
  return useFields().data?.find((f) => f.role === role && f.type === 'list');
}

/** Escribirle por WhatsApp para recordarle lo que falta. La persona lo envía; aquí solo queda anotado cuándo. */
export function useRemind(): (who: { id: Id; name: string; phone: string; owedMinor: Minor }) => void {
  const t = useT();
  const currency = useCurrency();
  const [reminded, save] = useWorkspaceSetting('contacts.reminded');
  return useCallback(
    (who) => {
      openExternal(whatsAppUrl(who.phone, t('contacts.remind.text', { name: who.name.split(' ')[0] ?? who.name, amount: paperWords(t, currency).money(who.owedMinor) })));
      void save({ ...(reminded ?? {}), [who.id]: new Date().toISOString() });
    },
    [t, currency, reminded, save],
  );
}

/** Dejar de ver a alguien, y volver. Nada suyo se borra. */
export function useRetire(): (who: { id: Id; name: string; active: boolean }) => Promise<boolean> {
  const cuadra = useCuadra();
  const reversible = useReversible();
  return (who) =>
    reversible(
      async () => {
        await (who.active ? cuadra.fields.deactivateOption(who.id) : cuadra.fields.reactivateOption(who.id));
        return () => (who.active ? cuadra.fields.reactivateOption(who.id) : cuadra.fields.deactivateOption(who.id));
      },
      { key: who.active ? 'contacts.toast.retired' : 'contacts.toast.back', params: { name: who.name } },
    );
}

/** Un enlace dentro de una fila de tabla: el clic normal lo atiende la fila; con Ctrl se abre aparte. */
export const linkIn = ({ href }: { href: string }) => ({
  href,
  onClick: (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) e.stopPropagation();
    else e.preventDefault();
  },
});

export const sideWord = (side: DebtSide, many = false): string => tGlobal(`contacts.side.${side}${many ? '.many' : ''}`);
export const pushToast = (...args: Parameters<ReturnType<typeof useUiStore.getState>['pushToast']>) => useUiStore.getState().pushToast(...args);
