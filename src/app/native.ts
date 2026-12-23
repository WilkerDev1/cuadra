// La app dentro de la cáscara nativa (Tauri): botón Atrás de Android, barras del sistema con el color del tema,
// vibración y texto compartido desde otras apps. En el navegador no hace nada.
import { openNativeShell, type NativeShell } from '../data';
import { setHapticEngine } from '../ui';
import { THEME_COLOR } from './state/theme';

/**
 * El texto compartido entra por el mismo sitio que el `share_target` de la web: espera en `sessionStorage` (así no
 * queda en la dirección ni se pierde con la pantalla de bloqueo) y `#/compartir` abre «Nuevo», que lo recoge.
 */
export function deliverSharedText(text: string, win: Pick<Window, 'sessionStorage' | 'location'> = window): void {
  win.sessionStorage.setItem('cuadra.shared', text);
  win.location.hash = '#/compartir';
}

export type BackAction = 'cancel' | 'popover' | 'history' | 'exit';

/** Atrás cierra primero lo que esté encima (hoja, diálogo, menú), luego retrocede y, sin historial, sale. */
export function backAction(state: { locked: boolean; dialog: boolean; popover: boolean; canGoBack: boolean }): BackAction {
  // Bloqueada: nada de moverse por la app de detrás.
  if (state.locked) return 'exit';
  if (state.popover) return 'popover';
  if (state.dialog) return 'cancel';
  return state.canGoBack ? 'history' : 'exit';
}

function topDialog(): HTMLDialogElement | null {
  const open = [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')];
  // El foco está en el último que se abrió; si no, el más profundo del documento.
  return open.find((d) => d === document.activeElement?.closest('dialog:modal')) ?? open.at(-1) ?? null;
}

function goBack(shell: NativeShell, canGoBack: boolean): void {
  const dialog = topDialog();
  // Solo los que se cierran solos: el de los avisos (`manual`) no cuenta.
  const popover = [...document.querySelectorAll<HTMLElement>('[popover]:not([popover="manual"]):popover-open')].at(-1);
  const locked = document.documentElement.dataset['locked'] === 'true';
  switch (backAction({ locked, dialog: dialog !== null, popover: popover !== undefined, canGoBack })) {
    case 'popover':
      popover?.hidePopover();
      return;
    case 'cancel':
      // Igual que Esc: quien tenga cambios sin guardar lo intercepta y pregunta.
      if (dialog?.dispatchEvent(new Event('cancel', { cancelable: true })) === true) dialog.close();
      return;
    case 'history':
      history.back();
      return;
    case 'exit':
      void shell.exit();
  }
}

function followTheme(shell: NativeShell): void {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const apply = (): void => {
    const attr = document.documentElement.getAttribute('data-theme');
    const choice = attr === 'light' || attr === 'dark' ? attr : null;
    const dark = choice === null ? media.matches : choice === 'dark';
    void shell.setTheme({ choice, dark, color: THEME_COLOR[dark ? 'dark' : 'light'] }).catch(() => undefined);
  };
  new MutationObserver(apply).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  media.addEventListener('change', apply);
  apply();
}

export async function startNative(): Promise<void> {
  const shell = await openNativeShell();
  if (shell === null) return;
  document.documentElement.dataset['native'] = shell.platform;
  followTheme(shell);
  if (shell.print !== null) window.print = shell.print;
  setHapticEngine(shell.haptic);
  shell.onSharedText((text) => deliverSharedText(text));
  await shell.onBack((canGoBack) => goBack(shell, canGoBack));
}
