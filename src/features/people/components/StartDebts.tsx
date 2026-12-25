// Deudas sin ninguna (o con pocas): las dos mitades en blanco y lo que suele deberse.
import type { CSSProperties } from 'react';
import { ArrowDownLeft, CreditCard, Landmark, ShoppingBag } from 'lucide-react';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { thingMark } from '../../../app/registry/marks';
import { Start, type StartItem } from '../../../app/registry/start';
import { useT } from '../../../i18n';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { StartLead } from '../../../ui';
import { Halves } from './Halves';

/** `more`: debajo de las pocas que ya hay. */
export function StartDebts({ more = false }: { more?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  // Con una tarjeta ya puesta no se vuelve a ofrecer: su deuda se lleva en su cuenta.
  const hasCard = useAccounts().data?.some((a) => a.type === 'card') === true;
  const at = (path: string) => `/e/${ws}/${path}`;
  const bank: StartItem = { id: 'bank', label: t('debts.start.bank'), icon: Landmark, tint: 3, to: at(`deudas/nueva?lado=owe&que=${encodeURIComponent(t('debts.start.bankName'))}`) };
  const card: StartItem[] = hasCard ? [] : [{ id: 'card', label: t('debts.start.card'), icon: CreditCard, tint: 8, to: at('cuentas/nueva?tipo=card') }];
  const someone = { id: 'someone', ...thingMark('debt'), to: at('deudas/nueva?lado=owe') };
  if (more) {
    const owed: StartItem = { id: 'owed', label: t('contacts.start.owed'), icon: ArrowDownLeft, tint: 1, to: at('deudas/nueva?lado=owed') };
    return <Start more ask={t('debts.start.more')} items={[owed, { ...someone, label: t('contacts.start.owe') }, bank, ...card]} />;
  }
  return <Start ask={t('contacts.start')} said={t('debts.start.said')} items={[bank, ...card, { ...someone, label: t('debts.start.someone') }]} lead={<Halves to={(side) => `deudas/nueva?lado=${side}`} />} />;
}

/** Solo hay cosas sueltas: se ofrece empezar una con cuotas. Al guardarla, lo siguiente es ponerle los plazos. */
export function StartPlans() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const at = (side: 'owe' | 'owed', what?: string) => `/e/${ws}/deudas/nueva?${new URLSearchParams({ lado: side, plazos: '1', ...(what === undefined ? {} : { que: what }) }).toString()}`;
  const { icon, tint } = thingMark('debt');
  const blank = at('owe');
  const items: StartItem[] = [
    { id: 'bank', label: t('debts.start.bank'), icon: Landmark, tint: 3, to: at('owe', t('debts.start.bankName')) },
    { id: 'shop', label: t('debts.start.shop'), icon: ShoppingBag, tint: 6, to: at('owe') },
    { id: 'owed', label: t('debts.start.owed'), icon: ArrowDownLeft, tint: 1, to: at('owed') },
  ];
  return (
    <Start
      more
      ask={t('debts.start.plans')}
      items={items}
      lead={
        <StartLead label={t('debts.start.plan')} icon={icon} tint={tint} href={hrefOf(blank)} onOpen={() => go(blank)}>
          <span className="ppl-road ppl-road--blank">
            {[[0, 62, 8], [12, 88, 12], [30, 54, 4]].map(([from, to, n], i) => (
              <span key={i} className="ppl-road__track"><span className="ppl-road__bar" data-ticked="" style={{ insetInlineStart: `${from}%`, inlineSize: `${to! - from!}%`, '--n': n, '--paid': `${(Math.round(n! / 3) / n!) * 100}%` } as CSSProperties} /><b className="ppl-road__zero" style={{ insetInlineStart: `${to}%` }}>0</b></span>
            ))}
          </span>
        </StartLead>
      }
    />
  );
}
