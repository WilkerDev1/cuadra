import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useUiStore } from '../state/uiStore';
import { CommandPalette } from './CommandPalette';
import { ShortcutHelp } from './ShortcutHelp';
import { ShortcutsHost } from './ShortcutsHost';
import { ToastHost } from './ToastHost';

/** Lo que comparten todas las pantallas con y sin espacio: avisos, atajos, búsqueda y ayuda de atajos. */
export function ShellChrome() {
  const { pathname } = useLocation();
  const closeOverlay = useUiStore((s) => s.closeOverlay);
  // Atrás o un enlace con la búsqueda o la ayuda abiertas: la capa se cierra con la página que tenía debajo.
  useEffect(() => closeOverlay(), [pathname, closeOverlay]);
  return (
    <>
      <ShortcutsHost />
      <CommandPalette />
      <ShortcutHelp />
      <ToastHost />
    </>
  );
}
