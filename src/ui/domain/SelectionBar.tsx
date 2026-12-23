import { CheckCheck, Ellipsis, X, type LucideIcon } from 'lucide-react';
import type { Currency, Minor } from '../../core/types';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { IconButton } from '../primitives/Button';
import { Toolbar } from '../primitives/Fab';
import { Menu, type MenuItem } from '../primitives/Overlay';
import { AmountText } from './AmountText';

export interface SelectionAction {
  id: string;
  /** «Categoría», «Persona». */
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export interface SelectionBarProps {
  count: number;
  /** Entradas menos salidas de lo marcado. `null` mientras se calcula; sin ella, la lista no es de dinero. */
  netMinor?: Minor | null;
  currency?: Currency;
  /** Las dos o tres más usadas, a la vista. */
  actions: readonly SelectionAction[];
  /** El resto, tras ⋯. */
  more?: readonly MenuItem[];
  /** Todo lo cargado está marcado y el filtro tiene más: «Marcar los 812 del filtro». */
  offer?: { count: number; onAccept: () => void } | null;
  onClose: () => void;
}

/**
 * Lo que se puede hacer con lo marcado. Ocupa el sitio de «Anotar» mientras dura la selección. La suma sola ya vale para
 * cuadrar a ojo.
 */
export function SelectionBar({ count, netMinor, currency, actions, more = [], offer, onClose }: SelectionBarProps) {
  const t = useT();
  return (
    <div className="ui-selbar">
      {offer == null ? null : (
        <button type="button" className="ui-btn ui-btn--secondary ui-selbar__offer" onClick={offer.onAccept}>
          <CheckCheck aria-hidden="true" className="ui-btn__icon" />
          {t('ui.mark.filter', { n: offer.count.toLocaleString(getLocale()) })}
        </button>
      )}
      <Toolbar
        label={t('ui.mark.actions')}
        className="ui-selbar__bar"
        lead={
          <>
            <IconButton label={t('ui.mark.clear')} icon={X} onClick={onClose} />
            <span className="ui-selbar__what" role="status">
              <span className="ui-selbar__count">{t('ui.mark.count', { n: count })}</span>
              {netMinor === undefined ? null : (
                <span className="ui-selbar__sum">
                  {netMinor === null ? '…' : <AmountText minor={Math.abs(netMinor)} kind={netMinor < 0 ? 'expense' : 'income'} {...(currency === undefined ? {} : { currency })} />}
                </span>
              )}
            </span>
          </>
        }
      >
        <span className="ui-selbar__acts">
          {actions.map((a) => (
            <button key={a.id} type="button" className="ui-btn ui-btn--ghost ui-selbar__act" disabled={count === 0} onClick={a.onSelect}>
              <a.icon aria-hidden="true" className="ui-btn__icon" />
              <span className="ui-selbar__label">{a.label}</span>
            </button>
          ))}
          {more.length === 0 ? null : (
            <Menu label={t('ui.mark.more')} items={more} trigger={(props) => <IconButton label={t('ui.mark.more')} icon={Ellipsis} disabled={count === 0} {...props} />} />
          )}
        </span>
      </Toolbar>
    </div>
  );
}
