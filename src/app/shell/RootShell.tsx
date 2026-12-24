import { useRef } from 'react';
import { Outlet, useLocation, useMatches } from 'react-router';
import { useWorkspaces } from '../data/hooks';
import { allFeatures } from '../registry/hooks';
import { selectSettingsSections } from '../registry/select';
import type { RouteHandle } from '../registry/types';
import { settingsHome } from '../settings/space';
import { useBreakpoint } from '../state/breakpoint';
import { useUiStore } from '../state/uiStore';
import { useRailOpen } from './AppShell';
import { PhoneBar } from './PhoneBar';
import { PhoneTop } from './PhoneTop';
import { Rail } from './Rail';
import { ShellBanners } from './ShellBanners';
import { ShellChrome } from './ShellChrome';
import { SkipLink } from './SkipLink';
import { usePhoneFrame } from './usePhoneFrame';
import { useRouteEffects } from './useRouteEffects';
import { useSpaceAccent } from './useSpaceAccent';
import './shell.css';

/** Las pantallas de Ajustes que no son de un espacio: el índice y las que registran las features, con lo que cuelga de cada una. */
const SETTINGS_PATHS = [settingsHome(undefined), ...selectSettingsSections(allFeatures(), 'root').map((s) => `/${s.to}`)];

/**
 * Marco de las rutas de la raíz (`scope: 'root'`). Espacios y bienvenida van solas; las que son de Ajustes (respaldo,
 * apariencia, seguridad…) llevan el marco entero del último espacio: entrar en ellas no cambia nada de sitio.
 */
export function RootShell() {
  const main = useRef<HTMLElement>(null);
  const matches = useMatches();
  const page = useLocation();
  const { pathname } = page;
  const handle = matches.at(-1)?.handle as RouteHandle | undefined;
  const last = useUiStore((s) => s.lastWorkspaceId);
  const spaces = useWorkspaces();
  const breakpoint = useBreakpoint();
  const open = useRailOpen(breakpoint);
  const bar = breakpoint === 'compact';
  const layout = useUiStore((s) => s.prefs.phoneBar);
  const shell = useRef<HTMLDivElement>(null);
  const inSettings = SETTINGS_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const space = inSettings || handle?.lost === true ? spaces.data?.find((w) => w.id === last) : undefined;
  const active = inSettings ? 'settings' : null;
  useSpaceAccent(spaces.data?.find((w) => w.id === last));
  useRouteEffects(main, { page, covered: false, titleKey: handle?.titleKey });
  usePhoneFrame(shell, bar && space !== undefined, pathname);
  return (
    <div ref={shell} className={space === undefined ? 'shell shell--root' : 'shell'} data-rail={open ? 'open' : 'closed'} data-bar={layout} data-rows={1}>
      <SkipLink target={main} />
      {space === undefined ? null : (
        <>
          {bar ? <PhoneTop wsId={space.id} layout={layout} active={active} /> : null}
          <Rail wsId={space.id} active={active} open={open} />
        </>
      )}
      <main id="main" ref={main} className={space === undefined ? 'shell-main shell-main--root' : 'shell-main'}>
        <ShellBanners />
        <Outlet />
      </main>
      {space === undefined || !bar ? null : <PhoneBar wsId={space.id} layout={layout} active={active} />}
      <ShellChrome />
    </div>
  );
}
