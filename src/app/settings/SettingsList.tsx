// La lista de Ajustes: buscador arriba y tres grupos. En el móvil es la pantalla; en ancho, la columna de la izquierda.
import { Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Id, WorkspaceSummary } from '../../core';
import { useT } from '../../i18n';
import { Button, IconButton, Input, List, ListItem, SpaceMark, Switch, setNavDirection } from '../../ui';
import { allFeatures, useModules, useSetModule, useSettingsSections } from '../registry/hooks';
import { hrefOf } from '../registry/links';
import type { ModuleId } from '../registry/modules';
import { useGo } from '../registry/navigation';
import type { SettingsGroupId, SettingsSectionDef } from '../registry/types';
import { buildSettingsIndex, groupSections, searchSettings, type SettingsHit } from './index-model';
import { useListState } from './listState';
import { ControlRow, DefRow } from './rows';
import { sectionPath, useSettingsSpace } from './space';
import './settings.css';

export function SettingsList({ current, compact }: { current?: string | undefined; compact: boolean }) {
  const t = useT();
  const space = useSettingsSpace();
  const wsSections = useSettingsSections('workspace', space?.id);
  const rootSections = useSettingsSections('root', space?.id);
  const query = useListState((s) => s.query);
  const groups = useMemo(() => groupSections([...wsSections, ...rootSections], space !== undefined), [wsSections, rootSections, space]);
  return (
    <div className="ajlist">
      <SearchField />
      {query.trim() === '' ? (
        <nav className="ajlist__groups" aria-label={t('common.dest.settings')}>
          {groups.map((g) => (
            <section key={g.id} className="ajgroup">
              <GroupTitle id={g.id} space={space} />
              <List>
                {g.sections.map((s) => (
                  <SectionRow key={`${s.scope}:${s.id}`} section={s} wsId={space?.id} current={s.id === current} compact={compact} />
                ))}
              </List>
            </section>
          ))}
        </nav>
      ) : (
        <Results query={query} space={space} compact={compact} />
      )}
    </div>
  );
}

/** Un grupo de la lista fuera de Ajustes: «Más» lleva Traer datos y Respaldo a dos toques. */
export function SettingsGroupList({ id, wsId }: { id: SettingsGroupId; wsId: Id | undefined }) {
  const wsSections = useSettingsSections('workspace', wsId);
  const rootSections = useSettingsSections('root', wsId);
  const group = useMemo(() => groupSections([...wsSections, ...rootSections], wsId !== undefined).find((g) => g.id === id), [wsSections, rootSections, wsId, id]);
  if (group === undefined) return null;
  return (
    <div className="ajlist">
      <section className="ajgroup">
        <GroupTitle id={id} space={undefined} />
        <List>
          {group.sections.map((s) => (
            <SectionRow key={`${s.scope}:${s.id}`} section={s} wsId={wsId} current={false} compact />
          ))}
        </List>
      </section>
    </div>
  );
}

/** De quién son estos ajustes: el espacio, con su nombre y su color, o la app. */
function GroupTitle({ id, space }: { id: string; space: WorkspaceSummary | undefined }) {
  const t = useT();
  if (id === 'space' && space !== undefined) {
    return (
      <h2 className="ajgroup__title ajgroup__head ajlist__space">
        <SpaceMark id={space.id} name={space.name} color={space.color} size="1.5rem" />
        <span className="ajlist__name">{space.name}</span>
      </h2>
    );
  }
  return <h2 className="ajgroup__title ajgroup__head">{t(`common.settings.group.${id}`)}</h2>;
}

const nothing = () => undefined;

function SectionRow({ section, wsId, current, compact }: { section: SettingsSectionDef; wsId: Id | undefined; current: boolean; compact: boolean }) {
  const t = useT();
  const go = useGo();
  const useValue = section.useValue ?? nothing;
  const value: ReactNode = useValue(wsId);
  const to = sectionPath(section, wsId);
  return (
    <ListItem
      className="ajnav"
      icon={section.icon}
      title={t(section.labelKey)}
      {...(value === undefined || value === null ? {} : { trailing: <span className="ajnav__value">{value}</span> })}
      selected={current}
      chevron={compact}
      href={hrefOf(to)}
      onOpen={() => {
        setNavDirection(compact ? 'forward' : 'none', 'x');
        go(to);
      }}
    />
  );
}

function SearchField() {
  const t = useT();
  const query = useListState((s) => s.query);
  const setQuery = useListState((s) => s.setQuery);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="ajsearch" role="search">
      <Search aria-hidden="true" className="ajsearch__icon" />
      <Input
        ref={ref}
        type="search"
        className="ajsearch__input"
        placeholder={t('common.settings.search')}
        aria-label={t('common.settings.search')}
        value={query}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && query !== '') {
            e.preventDefault();
            setQuery('');
          } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
            // Al primero de la lista: abre la pantalla o deja el foco en el control que se buscaba.
            const first = ref.current?.closest('.ajlist')?.querySelector<HTMLElement>('.ui-row__main, .ajhits input, .ajhits select, .ajhits button:not([tabindex="-1"])');
            if (first === null || first === undefined) return;
            e.preventDefault();
            if (e.key === 'Enter' && first.matches('.ui-row__main')) first.click();
            else first.focus();
          }
        }}
      />
      {query === '' ? null : (
        <IconButton
          className="ajsearch__clear"
          label={t('common.settings.searchClear')}
          icon={X}
          size="sm"
          tooltip={false}
          onClick={() => {
            setQuery('');
            ref.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** Lo que coincide, listo para cambiarse aquí mismo. Lo apagado también sale, con la oferta de encenderlo. */
function Results({ query, space, compact }: { query: string; space: WorkspaceSummary | undefined; compact: boolean }) {
  const t = useT();
  const modules = useModules(space?.id);
  const deferred = useDeferredValue(query);
  const index = useMemo(
    () => buildSettingsIndex({ t, features: allFeatures(), on: modules.filter((m) => m.on).map((m) => m.id), hasSpace: space !== undefined }),
    [t, modules, space],
  );
  const hits = useMemo(() => searchSettings(index, deferred), [index, deferred]);
  return (
    <div className="ajhits">
      {hits.length === 0 ? (
        <p className="ajhits__none">{t('common.settings.none', { query: query.trim() })}</p>
      ) : (
        <List label={t('common.settings.results')}>
          {hits.map((hit) => (
            <Hit key={hit.key} hit={hit} wsId={space?.id} compact={compact} />
          ))}
        </List>
      )}
      <p className="visually-hidden" role="status">
        {t('common.palette.results', { n: hits.length })}
      </p>
    </div>
  );
}

function Hit({ hit, wsId, compact }: { hit: SettingsHit; wsId: Id | undefined; compact: boolean }) {
  const go = useGo();
  if (hit.kind === 'module') return <ModuleHit id={hit.module.id} hit={hit} wsId={wsId} />;
  if (hit.missing !== null) return <MissingHit hit={hit} missing={hit.missing} wsId={wsId} />;
  if (hit.kind === 'setting' && hit.def.control !== undefined) return <DefRow def={hit.def} wsId={wsId} path={hit.path} icon={hit.icon} />;
  const to = sectionPath(hit.section, wsId);
  return (
    <ListItem
      icon={hit.icon}
      title={hit.label}
      meta={hit.path}
      chevron={compact}
      href={hrefOf(to)}
      onOpen={() => {
        setNavDirection(compact ? 'forward' : 'none', 'x');
        go(to, hit.kind === 'setting' ? { state: { setting: hit.def.id } } : {});
      }}
    />
  );
}

function ModuleHit({ id, hit, wsId }: { id: ModuleId; hit: SettingsHit; wsId: Id | undefined }) {
  const t = useT();
  const set = useSetModule(wsId);
  const on = useModules(wsId).some((m) => m.id === id && m.on);
  return (
    <div role="listitem" className="ajrow ajrow--switch">
      <hit.icon aria-hidden="true" className="ajrow__icon" />
      <Switch label={hit.label} description={t(`common.module.${id}.adds`)} checked={on} onChange={(next) => void set(id, next)} />
    </div>
  );
}

function MissingHit({ hit, missing, wsId }: { hit: SettingsHit; missing: ModuleId; wsId: Id | undefined }) {
  const t = useT();
  const set = useSetModule(wsId);
  return (
    <ControlRow icon={hit.icon} title={hit.label} hint={t('common.settings.needs', { name: t(`common.module.${missing}`) })}>
      <Button size="sm" variant="secondary" onClick={() => void set(missing, true)} aria-label={t('common.module.turnOn', { name: t(`common.module.${missing}`) })}>
        {t('common.module.activate')}
      </Button>
    </ControlRow>
  );
}

/** Conserva el desplazamiento de la columna mientras se cambia de pantalla. */
export function useKeepScroll() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.scrollTop = useListState.getState().scroll;
    const keep = () => useListState.setState({ scroll: el.scrollTop });
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
  }, []);
  return ref;
}
