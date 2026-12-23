import { useRef } from 'react';
import { Outlet, useLocation, useMatches } from 'react-router';
import { useWorkspaces } from '../data/hooks';
import { useSettingsSections } from '../registry/hooks';
import { resolveTo } from '../registry/links';
import type { RouteHandle } from '../registry/types';
import { useBreakpoint } from '../state/breakpoint';
import { useUiStore } from '../state/uiStore';
import { useRailOpen } from './AppShell';
import { NavBar } from './NavBar';
import { Rail } from './Rail';
import { ShellBanners } from './ShellBanners';
import { ShellChrome } from './ShellChrome';
import { SkipLink } from './SkipLink';
import { useRouteEffects } from './useRouteEffects';
import './shell.css';

/**
 * Marco de las rutas de la raíz (`scope: 'root'`). Espacios y bienvenida van solas; las que son de Ajustes (respaldo,
 * plantillas, contraseña…) conservan la navegación del último espacio, para no perder el camino al entrar en ellas.
 */
export function RootShell() {
  const main = useRef<HTMLElement>(null);
  const matches = useMatches();
  const page = useLocation();
  const { pathname } = page;
  const handle = matches.at(-1)?.handle as RouteHandle | undefined;
  const settings = useSettingsSections('root');
  const last = useUiStore((s) => s.lastWorkspaceId);
  const spaces = useWorkspaces();
  const open = useRailOpen(useBreakpoint());
  const wsId = settings.some((s) => resolveTo('root', s.to, undefined) === pathname) && spaces.data?.some((w) => w.id === last) === true ? last : null;
  useRouteEffects(main, { page, covered: false, titleKey: handle?.titleKey });
  return (
    <div className={wsId === null ? 'shell shell--root' : 'shell shell--root shell--nav'} data-rail={open ? 'open' : 'closed'}>
      <SkipLink target={main} />
      {wsId === null ? null : <Rail wsId={wsId} active="settings" open={open} />}
      <main id="main" ref={main} className="shell-main shell-main--root">
        <ShellBanners />
        <Outlet />
      </main>
      {wsId === null ? null : <NavBar wsId={wsId} active="settings" />}
      <ShellChrome />
    </div>
  );
}
