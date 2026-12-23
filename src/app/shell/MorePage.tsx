import { Keyboard, Lock } from 'lucide-react';
import { useId } from 'react';
import { useParams } from 'react-router';
import { useT } from '../../i18n';
import { List, ListItem, PageHeader } from '../../ui';
import { attentionBadges } from '../data/attention';
import { useAuth } from '../data/auth';
import { useAttention } from '../data/hooks';
import { useBottomBar, useSettingsSections } from '../registry/hooks';
import { hrefOf, resolveTo } from '../registry/links';
import { useGo } from '../registry/navigation';
import { useUiStore } from '../state/uiStore';
import { buildMoreGroups } from './more';
import { NavBadge } from './NavItem';

/** «Más» (móvil): los destinos que no caben en la barra inferior y, dentro de cada uno, sus pantallas. */
export function MorePage() {
  const t = useT();
  const go = useGo();
  const { wsId } = useParams();
  const auth = useAuth();
  const openOverlay = useUiStore((s) => s.openOverlay);
  const ids = useId();
  const { data: badges } = useAttention(attentionBadges);
  const waiting = (id: string) => <NavBadge n={(badges as Record<string, number> | undefined)?.[id] ?? 0} />;
  const settings = [...useSettingsSections('workspace'), ...useSettingsSections('root')].sort((a, b) => a.order - b.order);
  const groups = buildMoreGroups(useBottomBar(wsId).overflow, settings);
  return (
    <div className="more">
      <PageHeader title={t('common.more.title')} />
      {groups.map(({ id, labelKey, items }) => (
        <section key={id} aria-labelledby={labelKey === null ? undefined : `${ids}-${id}`} className="more__group">
          {labelKey === null ? null : (
            <h2 id={`${ids}-${id}`} className="t-title-sm">
              {t(labelKey)}
              {waiting(id)}
            </h2>
          )}
          <List>
            {items.map((item) => {
              const to = resolveTo(item.scope, item.to, wsId);
              return <ListItem key={item.id} icon={item.icon} title={t(item.labelKey)} {...(labelKey === null ? { trailing: waiting(item.id) } : {})} chevron href={hrefOf(to)} onOpen={() => go(to)} />;
            })}
          </List>
        </section>
      ))}
      <List className="more__app">
        {auth.enabled ? <ListItem icon={Lock} title={t('common.palette.lock')} onOpen={() => void auth.lock()} /> : null}
        {/* En un teléfono sin teclado físico los atajos no sirven de nada (shell.css los oculta). */}
        <ListItem className="more__keyboard" icon={Keyboard} title={t('common.palette.shortcuts')} onOpen={() => openOverlay('help')} />
      </List>
    </div>
  );
}
