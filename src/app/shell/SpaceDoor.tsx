import { Keyboard, Lock, Menu as MenuIcon, Plus } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { Banner, Button, LinkTile, LinkTiles, Sheet, SpaceMark } from '../../ui';
import { attentionBadges } from '../data/attention';
import { useAuth } from '../data/auth';
import { useAttention, useWorkspaces } from '../data/hooks';
import { useBottomBar, useNavGaps } from '../registry/hooks';
import { hrefOf, resolveTo } from '../registry/links';
import { useGo } from '../registry/navigation';
import type { DestinationId } from '../registry/types';
import { sectionPath, useSettingsGroup } from '../settings';
import { useUiStore } from '../state/uiStore';
import { NavBadge } from './NavItem';
import { restGroups } from './rest';
import { filterAndSortWorkspaces } from './switcher';

/** Los espacios que caben de un vistazo, con el abierto; los demás, en «Ver todos». */
const SPACES = 5;

/**
 * La puerta del teléfono: el espacio abierto, siempre en el mismo sitio. Detrás, primero los demás espacios y luego lo
 * que no cabe en la barra. El número avisa de lo que espera ahí dentro.
 */
export function SpaceDoor({ wsId, active }: { wsId: string | undefined; active: DestinationId | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const spaces = useWorkspaces();
  const current = spaces.data?.find((w) => w.id === wsId);
  const { rest } = useBottomBar(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const waitingBehind = rest.reduce((n, d) => n + (d.id === active ? 0 : (badges?.[d.id] ?? 0)), 0);
  const loading = current === undefined && spaces.data === undefined && !spaces.isError;
  const name = current?.name ?? (loading ? '' : t('common.switcher.none'));
  return (
    <>
      <button type="button" className="door ui-state" aria-haspopup="dialog" aria-label={loading ? t('common.switcher.triggerLoading') : t('common.door.open', { name })} onClick={() => setOpen(true)}>
        <SpaceMark id={wsId ?? ''} name={name} color={current?.color ?? null} size="2rem" />
        {loading ? <span className="ws-trigger__name ws-trigger__name--loading" aria-hidden /> : <span className="door__name">{name}</span>}
        {/* Lo que espera está detrás del menú, no en el espacio: el número va con él. */}
        <span className="door__menu">
          <MenuIcon aria-hidden />
          <NavBadge n={waitingBehind} />
        </span>
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('common.switcher.title')}
        variant="bottom"
        height="tall"
        headerAction={<AllSpaces done={() => setOpen(false)} />}
      >
        {open ? <Behind wsId={wsId} name={name} active={active} done={() => setOpen(false)} /> : null}
      </Sheet>
    </>
  );
}

function AllSpaces({ done }: { done: () => void }) {
  const t = useT();
  const go = useGo();
  return (
    <Button variant="ghost" size="sm" onClick={() => { done(); go('/'); }}>
      {t('common.switcher.all')}
    </Button>
  );
}

function Behind({ wsId, name, active, done }: { wsId: string | undefined; name: string; active: DestinationId | null; done: () => void }) {
  const t = useT();
  const go = useGo();
  const ids = useId();
  const auth = useAuth();
  const openOverlay = useUiStore((s) => s.openOverlay);
  const spaces = useWorkspaces();
  const { rest } = useBottomBar(wsId);
  const gaps = useNavGaps(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const carry = useSettingsGroup('carry', wsId);
  const shown = useMemo(() => {
    const recent = filterAndSortWorkspaces(spaces.data ?? [], '', 'recent');
    return [...recent.filter((w) => w.id === wsId), ...recent.filter((w) => w.id !== wsId)].slice(0, SPACES);
  }, [spaces.data, wsId]);
  const waiting = (id: DestinationId) => <NavBadge n={badges?.[id] ?? 0} />;
  const leave = (to: string) => {
    done();
    go(to);
  };
  const groups = wsId === undefined ? [] : restGroups(rest, gaps);
  const settings = rest.some((d) => d.id === 'settings');
  const tile = (item: { id: string; labelKey: string; icon: (typeof groups)[number]['items'][number]['icon'] }, to: string, more: { current?: boolean; wait?: DestinationId } = {}) => (
    <LinkTile key={item.id} icon={item.icon} label={t(item.labelKey)} current={more.current === true} {...(more.wait === undefined ? {} : { trailing: waiting(more.wait) })} href={hrefOf(to)} onOpen={() => leave(to)} />
  );
  return (
    <div className="behind">
      {spaces.isError ? <Banner tone="error" title={t('common.switcher.error')} /> : null}
      <LinkTiles label={t('common.switcher.title')}>
        {shown.map((w) => (
          <LinkTile key={w.id} mark={<SpaceMark id={w.id} name={w.name} color={w.color} size="2rem" />} label={w.name} current={w.id === wsId} href={hrefOf(`/e/${w.id}`)} onOpen={() => leave(`/e/${w.id}`)} />
        ))}
        <LinkTile icon={Plus} label={t('common.switcher.new')} href={hrefOf('/bienvenida')} onOpen={() => leave('/bienvenida')} />
      </LinkTiles>
      {groups.length === 0 ? null : (
        <section className="behind__rest" aria-labelledby={`${ids}-rest`}>
          <h2 id={`${ids}-rest`} className="t-title-lg">
            {t('common.door.more', { name })}
          </h2>
          {groups.map(({ id, labelKey, items }) => (
            <div key={id} className="behind__group">
              {labelKey === null ? null : (
                <h3 id={`${ids}-${id}`} className="t-title-sm">
                  {t(labelKey)}
                  {waiting(id as DestinationId)}
                </h3>
              )}
              <LinkTiles {...(labelKey === null ? { labelledBy: `${ids}-rest` } : { labelledBy: `${ids}-${id}` })}>
                {items.map((item) => tile(item, resolveTo(item.scope, item.to, wsId), labelKey === null ? { current: item.id === active, wait: item.id as DestinationId } : {}))}
              </LinkTiles>
            </div>
          ))}
          {settings && carry.length > 0 ? (
            <div className="behind__group">
              <h3 id={`${ids}-carry`} className="t-title-sm">
                {t('common.settings.group.carry')}
              </h3>
              <LinkTiles labelledBy={`${ids}-carry`}>{carry.map((s) => tile(s, sectionPath(s, wsId)))}</LinkTiles>
            </div>
          ) : null}
        </section>
      )}
      <LinkTiles className="behind__app">
        {auth.enabled ? <LinkTile icon={Lock} label={t('common.palette.lock')} onOpen={() => { done(); void auth.lock(); }} /> : null}
        {/* En un teléfono sin teclado físico los atajos no sirven de nada (shell.css los oculta). */}
        <LinkTile icon={Keyboard} label={t('common.palette.shortcuts')} onOpen={() => { done(); openOverlay('help'); }} />
      </LinkTiles>
    </div>
  );
}
