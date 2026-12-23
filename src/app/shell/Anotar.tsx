import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Fab, type FabHandle } from '../../ui';
import { useOptionalWorkspaceId } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useQuickActions } from '../registry/hooks';
import { resolveTo } from '../registry/links';
import { useGo } from '../registry/navigation';
import { useUiStore } from '../state/uiStore';
import { pickDefaultAction } from './anotar';

/** `true` mientras se baja por la página; al subir o arriba del todo, `false`. */
function useScrollingDown(enabled: boolean): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 12) return;
      setDown(y > last && y > 80);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [enabled]);
  return down;
}

/**
 * «Anotar»: tocar abre Nuevo con el último tipo usado o el que elija el espacio; mantener pulsado, clic derecho, flecha arriba o la tecla `n`
 * abren las demás formas de anotar. `float` flota en el móvil y se queda en el icono al bajar; `rail` va en el riel.
 */
export function Anotar({ variant, extended = true, wsId: given }: { variant: 'float' | 'rail'; extended?: boolean; wsId?: string }) {
  const t = useT();
  const go = useGo();
  const routeId = useOptionalWorkspaceId();
  const wsId = given ?? routeId;
  const actions = useQuickActions();
  // En las páginas de la raíz no hay espacio en la ruta: se consulta con el que da el marco.
  const { data: defaults } = useCuadraQuery({ ...queryDefs.captureDefaults(wsId ?? ''), enabled: wsId !== undefined });
  const overlay = useUiStore((s) => s.overlay);
  const closeOverlay = useUiStore((s) => s.closeOverlay);
  const box = useRef<HTMLDivElement>(null);
  const fab = useRef<FabHandle>(null);
  const down = useScrollingDown(variant === 'float');

  // `n` pide el menú: lo atiende la instancia visible (hay una por tamaño de pantalla).
  useEffect(() => {
    if (overlay !== 'fab' || box.current === null || box.current.getClientRects().length === 0) return;
    closeOverlay('fab');
    fab.current?.openMenu();
  }, [overlay, closeOverlay]);

  if (actions.length === 0 || wsId === undefined) return null;
  const main = pickDefaultAction(actions, defaults?.kind);
  const open = (to: string) => go(resolveTo('workspace', to, wsId));
  return (
    <div className={`anotar anotar--${variant}`} ref={box}>
      <Fab
        ref={fab}
        label={t('common.fab.label')}
        icon={Plus}
        extended={extended && !down}
        flat={variant === 'rail'}
        menuAt={variant === 'rail' ? 'beside' : 'above'}
        shortcut="n"
        menuLabel={t('common.fab.menu')}
        {...(main === undefined ? {} : { onPress: () => open(main.to) })}
        items={actions.map((a) => ({
          id: a.id,
          label: t(a.labelKey),
          icon: a.icon,
          ...(a.shortcut === undefined ? {} : { shortcut: a.shortcut.toUpperCase() }),
          onSelect: () => open(a.to),
        }))}
      />
    </div>
  );
}
