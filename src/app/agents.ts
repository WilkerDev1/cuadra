// Atiende a las IA de fuera mientras Cuadra está abierta (ARCHITECTURE.md 3.20): junta el enlace de la cáscara con la
// puerta del núcleo y con las pantallas de la app. Sin ninguna conexión no se abre nada.
import type { DataRouter } from 'react-router';
import { systemClock, type AgentLink, type Cuadra } from '../core';
import { normalizeSearch } from '../core/text';
import type { OpenScreen } from '../core/agent/gateway';
import { t } from '../i18n';
import { agentLink } from './data/agentLink';
import { profileOf } from './data/spaceProfile';
import { features as collected } from './registry/collect';
import { resolveTo } from './registry/links';
import { withModules } from './registry/modules';
import { selectDestinations, selectNav } from './registry/select';
import type { FeatureModule } from './registry/types';

const HOME = 'inicio';

/** Las pantallas de un espacio por su dirección (`por-venir/fijos`), que es corta, está en español y no se repite. */
export function createOpenScreen(cuadra: Cuadra, router: () => Pick<DataRouter, 'navigate' | 'state'>, features: readonly FeatureModule[] = collected): OpenScreen {
  return async (space, asked) => {
    const { modules } = profileOf(await cuadra.workspaces.get(space), cuadra.templates.list(), await cuadra.settings.allWs(space));
    const here = withModules(features, modules);
    const screens = selectNav(here).map((s) => ({ name: s.to === '' ? HOME : s.to, label: t(s.labelKey), to: s.to }));
    const plain = (text: string) => normalizeSearch(text).replace(/[\s-]+/g, ' ');
    const wanted = plain(asked);
    // También por el nombre que se lee en la barra («Análisis», «Control»): abre su primera pantalla.
    const section = (): (typeof screens)[number] | undefined => {
      const d = selectDestinations(here).find((x) => plain(t(x.labelKey)) === wanted);
      return d === undefined ? undefined : { name: d.landing.to, label: t(d.labelKey), to: d.landing.to };
    };
    const found = screens.find((s) => plain(s.name) === wanted) ?? screens.find((s) => plain(s.label) === wanted) ?? section();
    if (found === undefined) return { ok: false, why: 'unknown', names: screens.map((s) => s.name) };
    const to = resolveTo('workspace', found.to, space);
    await router().navigate(to);
    // Con algo a medio escribir, la app se queda donde estaba y le pregunta a la persona, como siempre.
    const blocked = [...router().state.blockers.values()].some((b) => b.state === 'blocked');
    return blocked ? { ok: false, why: 'busy' } : { ok: true, name: found.label };
  };
}

/** Empieza a atender si hay o hubo alguna conexión (una quitada también merece su respuesta), o cuando se haga la primera. */
export function serveAgents(cuadra: Cuadra, router: () => Pick<DataRouter, 'navigate' | 'state'>, link: AgentLink | null = agentLink()): () => void {
  if (link === null) return () => undefined;
  let over = false;
  let running: Promise<void> | null = null;
  let asked = false;
  let on = false;
  const open = async (): Promise<void> => {
    if ((await cuadra.connections.list({ removed: true })).length === 0 || over) return;
    // La puerta y las herramientas no pesan en el arranque de quien no las usa.
    const [{ agentGate }, { answerLine }] = await Promise.all([import('./data/agent'), import('../core/agent/wire')]);
    const gate = agentGate({ cuadra, clock: systemClock, openScreen: createOpenScreen(cuadra, router), onFault: (error, doing) => console.error('[cuadra] una IA de fuera pidió', doing, error) });
    if (over) return;
    await link.listen((line) => answerLine(gate, line));
    on = true;
  };
  const start = (): void => {
    asked = true;
    if (on || over || running !== null) return;
    asked = false;
    running = open()
      .catch((error: unknown) => console.error('[cuadra] no se pudo abrir el enlace con otras IA', error))
      .finally(() => {
        running = null;
        // Se hizo una conexión mientras se miraba si había alguna.
        if (asked) start();
      });
  };
  const stop = cuadra.connections.subscribe(start);
  start();
  return () => {
    over = true;
    stop();
  };
}
