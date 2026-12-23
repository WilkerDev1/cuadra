// ajustes/acerca: qué versión es, dónde están el código y las licencias, cómo avisar de un fallo y qué guarda el aparato.
import { Bug, Code, FileText, Scale } from 'lucide-react';
import { useBootInfo } from '../../../app/data/hooks';
import { openExternal } from '../../../app/data/openExternal';
import { SettingGroup, SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';
import { List, ListItem, Wordmark } from '../../../ui';
import { APP_VERSION } from '../lib/values';
import '../settings.css';

const REPO = 'https://github.com/WilkerDev1/cuadra';

export function Component() {
  const t = useT('settings');
  const boot = useBootInfo();
  const links = [
    { icon: FileText, label: t('about.news'), href: `${REPO}/releases` },
    { icon: Code, label: t('about.code'), href: REPO },
    { icon: Scale, label: t('about.licences'), href: `${REPO}/blob/main/THIRD_PARTY_LICENSES.md` },
    { icon: Bug, label: t('about.report'), href: `${REPO}/issues` },
  ];
  const facts: [string, string][] = [
    [t('about.where'), t(`about.where.${boot.storage.persistent ? boot.storage.kind : 'memory'}`)],
    ...(boot.storage.restored ? [[t('about.restored'), t('about.yes')] as [string, string]] : []),
    [t('about.tabLock'), t(boot.storage.tabLock ? 'about.yes' : 'about.no')],
    [t('about.sqlite'), boot.sqliteVersion],
    [t('about.schema'), t('about.schemaValue', { n: boot.schema.to, m: boot.schema.applied.length })],
  ];
  return (
    <SettingsPage section="about">
      <div className="set-about">
        <Wordmark />
        <p className="set-about__version num">{t('about.version', { v: APP_VERSION })}</p>
        <p className="set-about__privacy">{t('about.privacy')}</p>
      </div>
      <List>
        {links.map((l) => (
          <ListItem key={l.href} icon={l.icon} title={l.label} href={l.href} onOpen={() => openExternal(l.href)} />
        ))}
      </List>
      <SettingGroup title={t('about.data')}>
        {facts.map(([label, value]) => (
          <ListItem key={label} title={label} trailing={<span className="set-about__fact num">{value}</span>} />
        ))}
      </SettingGroup>
    </SettingsPage>
  );
}
