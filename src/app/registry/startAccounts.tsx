// Dónde está el dinero: las piezas con las que empieza una cuenta. Las usan Cuentas y el formulario de anotar cuando no hay
// ninguna donde apuntar.
import { CreditCard, Landmark, PiggyBank, Wallet } from 'lucide-react';
import type { AccountType } from '../../core';
import { useT } from '../../i18n';
import { LeafRows, StartLead, type Tint } from '../../ui';
import { useSpaceProfile, useWorkspaceId } from '../data/hooks';
import { hrefOf } from './links';
import { thingMark } from './marks';
import { useGo } from './navigation';
import { Start, type StartItem } from './start';

/** El mismo color para cada clase de cuenta en toda la aplicación. */
export const ACCOUNT_TINT: Record<AccountType, Tint> = { cash: 1, wallet: 2, bank: 3, card: 4, savings: 5, other: 8 };

const ICON = { cash: Wallet, bank: Landmark, card: CreditCard, savings: PiggyBank } as const;
type Kind = keyof typeof ICON;
const KINDS = Object.keys(ICON) as Kind[];

/** Con `have`, debajo de las que ya hay: solo las clases que faltan. */
export function StartAccounts({ have }: { have?: ReadonlySet<AccountType> }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const till = useSpaceProfile().templateId === 'negocio';
  const items: StartItem[] = KINDS.filter((type) => have?.has(type) !== true).map((type) => {
    // El efectivo y el ahorro ya tienen nombre; a un banco o una tarjeta se lo pone quien lo escribe.
    const name = type === 'cash' ? t(till ? 'accounts.start.tillName' : 'accounts.start.cashName') : type === 'savings' ? t('accounts.start.savingsName') : null;
    const label = type === 'cash' && till ? 'accounts.start.till' : (`accounts.start.${type}` as const);
    return { id: type, label: t(label), icon: ICON[type], tint: ACCOUNT_TINT[type], to: `/e/${ws}/cuentas/nueva?tipo=${type}${name === null ? '' : `&nombre=${encodeURIComponent(name)}`}` };
  });
  if (have !== undefined) return items.length === 0 ? null : <Start more ask={t('accounts.start.more')} items={items} />;
  const blank = `/e/${ws}/cuentas/nueva`;
  const { icon, tint } = thingMark('account');
  return (
    <Start
      ask={t('accounts.start.ask')}
      said={t('accounts.start.said')}
      items={items}
      lead={
        <StartLead label={t('accounts.new')} icon={icon} tint={tint} href={hrefOf(blank)} onOpen={() => go(blank)}>
          <LeafRows blank={3} />
        </StartLead>
      }
    />
  );
}
