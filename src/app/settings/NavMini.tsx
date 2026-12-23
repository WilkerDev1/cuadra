// La barra del teléfono y las pestañas de un destino, en miniatura. Las piezas son las de verdad (shell.css).
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { useT } from '../../i18n';
import { cx } from '../../ui';
import type { Destination } from '../registry/select';
import type { DestinationId, NavEntry } from '../registry/types';
import './mini.css';

/** Un sitio de la barra: icono en su pastilla y nombre debajo. `still`: no se mueve. */
export function BarItem({ icon: Icon, label, mark, still }: { icon: LucideIcon; label: string; mark?: boolean; still?: boolean }) {
  return (
    <span className={cx('navitem', still === true && 'ajbar__still')} data-mark={mark === true || undefined}>
      <span className="navitem__pill">
        <Icon aria-hidden="true" />
      </span>
      <span className="navitem__label">{label}</span>
    </span>
  );
}

export function BarMini({ tabs, more, mark }: { tabs: readonly Destination[]; more: boolean; mark?: readonly DestinationId[] }) {
  const t = useT();
  return (
    <ul className="ajbar" inert>
      {tabs.map(({ id, icon, labelKey }) => (
        <li key={id}>
          <BarItem icon={icon} label={t(labelKey)} mark={mark?.includes(id) === true} />
        </li>
      ))}
      {more ? (
        <li>
          <BarItem icon={Ellipsis} label={t('common.nav.more')} />
        </li>
      ) : null}
    </ul>
  );
}

/** Un destino con sus pestañas y una señalada. Con una sola, el destino entero es lo nuevo. */
export function TabsMini({ destination, mark }: { destination: Destination; mark: NavEntry }) {
  const t = useT();
  const { icon: Icon, labelKey, sections } = destination;
  return (
    <div className="ajtabs" inert>
      <p className="ajtabs__dest" data-mark={sections.length === 1 || undefined}>
        <Icon aria-hidden="true" />
        {t(labelKey)}
      </p>
      {sections.length === 1 ? null : (
        <ul>
          {sections.map((s) => (
            <li key={s.id} data-mark={s.id === mark.id || undefined}>
              {t(s.tabKey ?? s.labelKey)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
