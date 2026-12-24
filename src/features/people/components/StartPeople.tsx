// Nadie todavía: las dos mitades de Personas en blanco, y lo demás que se lleva con alguien.
import { ArrowDownLeft, ArrowUpRight, UserPlus } from 'lucide-react';
import { useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { thingMark } from '../../../app/registry/marks';
import { Start, type StartItem } from '../../../app/registry/start';
import type { DebtSide } from '../../../core';
import { useT } from '../../../i18n';
import { cx, LeafRows, tap } from '../../../ui';
import { sideWord, usePlace } from '../use';

/** Un negocio fía; en una casa se presta. */
const pathOf = (home: boolean, side: DebtSide): string => (home ? `deudas/nueva?lado=${side}` : `personas/fiar?lado=${side}`);

function useHome(): boolean {
  const { templateId } = useSpaceProfile();
  return templateId === 'personal' || templateId === 'blanco' || templateId === null;
}

function Halves() {
  const { href, go } = usePlace();
  const home = useHome();
  return (
    <div className="ui-inout ppl-halves">
      {(['owed', 'owe'] as const).map((side) => {
        const to = pathOf(home, side);
        const Icon = side === 'owed' ? ArrowDownLeft : ArrowUpRight;
        return (
          <a key={side} className={cx('ui-inout__half ui-state', side === 'owed' ? 'ui-inout__half--in' : 'ui-inout__half--out')} href={href(to)} onClick={tap(() => go(to))}>
            <span className="ui-inout__label">
              <Icon aria-hidden="true" />
              {sideWord(side, true)}
            </span>
            <LeafRows blank={3} marks />
          </a>
        );
      })}
    </div>
  );
}

/** `more`: debajo de los pocos con quienes ya hay cuentas. */
export function StartPeople({ more = false }: { more?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const home = useHome();
  const at = (path: string) => `/e/${ws}/${path}`;
  const debt = thingMark('debt');
  const rest: StartItem[] = [
    { id: 'invoice', label: t('contacts.start.invoice'), ...thingMark('invoice'), tint: 3, module: 'invoices', to: at('facturas/nueva') },
    { id: 'san', label: t('contacts.start.san'), ...thingMark('san'), module: 'san', to: at('personas/sanes/nuevo') },
  ];
  // En una casa las dos mitades ya son préstamos.
  const loan: StartItem[] = home ? [] : [{ id: 'loan', label: t('contacts.start.loan'), ...debt, tint: 4, to: at('deudas/nueva?lado=owe') }];
  if (more) {
    const sides: StartItem[] = [
      { id: 'owed', label: t('contacts.start.owed'), icon: ArrowDownLeft, tint: 1, to: at(pathOf(home, 'owed')) },
      { id: 'owe', label: t('contacts.start.owe'), icon: ArrowUpRight, tint: 6, to: at(pathOf(home, 'owe')) },
    ];
    return <Start more ask={t('contacts.start.more')} items={[...sides, ...rest]} />;
  }
  return (
    <Start
      ask={t('contacts.start')}
      said={t('contacts.empty')}
      items={[...loan, ...rest, { id: 'person', label: t('contacts.start.person'), icon: UserPlus, tint: 7, to: at('personas/nueva') }]}
      lead={<Halves />}
    />
  );
}
