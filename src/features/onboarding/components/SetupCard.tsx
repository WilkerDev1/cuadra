import { BookOpen, CreditCard, FileDown, HandCoins, LockKeyhole, Repeat2, type LucideIcon } from 'lucide-react';
import { useSpaceProfile } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import type { HomeCardProps } from '../../../app/registry/types';
import { Start, type StartItem } from '../../../app/registry/start';
import { askNext, type AmountTask } from '../../../app/state/setupStep';
import { useUiStore } from '../../../app/state/uiStore';
import type { Id, SetupTask } from '../../../core';
import { useT } from '../../../i18n';
import { ACCOUNT_ICON, List, ListItem, type Tint } from '../../../ui';
import { FIXED_ICON, FIXED_TINT } from '../icons';
import { SCREEN_OF } from '../setup';
import '../onboarding.css';

const asksAmount = (t: SetupTask): t is AmountTask => t.kind === 'opening' || t.kind === 'fixed';
const ICON: Record<Exclude<SetupTask['kind'], 'opening' | 'fixed'>, LucideIcon> = { card: CreditCard, subscriptions: Repeat2, san: HandCoins, lock: LockKeyhole };
const TINT: Record<Exclude<SetupTask['kind'], 'opening' | 'fixed'>, Tint> = { card: 8, subscriptions: 4, san: 5, lock: 8 };
/** En blanco, con menos de estas se ofrece también por dónde más se empieza. */
const ENOUGH = 4;

/**
 * Lo que falta por poner, de un toque cada cosa. Se va sola al hacerla. Con el libro empezando son piezas, y las cuentas no
 * salen: su hueco está en la pizarra. Más adelante es una lista, con «Luego» en cada una.
 */
export function SetupCard({ workspaceId, stage }: Pick<HomeCardProps, 'workspaceId' | 'stage'>) {
  const t = useT();
  const go = useGo();
  const cuadra = useCuadra();
  const toast = useUiStore((s) => s.pushToast);
  const tasks = useCuadraQuery(queryDefs.setupTasks(workspaceId)).data ?? [];
  const others = useOthers(workspaceId);
  const nameOf = (task: SetupTask) => (task.kind === 'opening' ? task.name : task.kind === 'fixed' ? t(`onboarding.fixed.${task.fixed.key}`) : t(`onboarding.setup.${task.kind}`));
  const later = (task: SetupTask) => {
    void cuadra.profile.dismiss(workspaceId, task.key);
    toast({ message: 'onboarding.setup.dismissed', params: { name: nameOf(task) }, undo: () => void cuadra.profile.dismiss(workspaceId, task.key, false) });
  };
  const act = (task: SetupTask) => () => {
    if (asksAmount(task)) askNext(workspaceId, task, 'all');
    else go(SCREEN_OF[task.kind](workspaceId, 'accountId' in task ? task.accountId : null));
  };
  if (stage !== undefined) {
    const rest = tasks.filter((task) => task.kind !== 'opening');
    const items = rest.map((task): StartItem => {
      const look = task.kind === 'fixed' ? { icon: FIXED_ICON[task.fixed.key], tint: FIXED_TINT[task.fixed.key] } : { icon: ICON[task.kind], tint: TINT[task.kind] };
      const tile = { id: task.key, label: nameOf(task), ...look };
      return asksAmount(task) ? { ...tile, onOpen: act(task) } : { ...tile, to: SCREEN_OF[task.kind](workspaceId, 'accountId' in task ? task.accountId : null) };
    });
    const all = stage === 'blank' ? [...items, ...others.slice(0, Math.max(0, ENOUGH - items.length))] : items;
    return all.length === 0 ? null : <Start more ask={t('onboarding.setup.more')} items={all} />;
  }
  if (tasks.length === 0) return null;
  return (
    <section className="setup" aria-labelledby="setup-h">
      <h2 id="setup-h" className="t-title-lg">
        {t('onboarding.setup.title')}
      </h2>
      <List label={t('onboarding.setup.title')}>
        {tasks.map((task) => (
          <ListItem
            key={task.key}
            icon={task.kind === 'opening' ? ACCOUNT_ICON[task.type] : task.kind === 'fixed' ? FIXED_ICON[task.fixed.key] : ICON[task.kind]}
            title={nameOf(task)}
            name={nameOf(task)}
            chevron
            {...(asksAmount(task) ? { trailing: <span className="setup__ask">{t(task.kind === 'fixed' ? 'onboarding.setup.howMuch' : task.type === 'card' ? 'onboarding.setup.owe' : 'onboarding.setup.have')}</span> } : {})}
            onOpen={act(task)}
            actions={[{ id: 'later', label: t('onboarding.setup.later'), onSelect: () => later(task) }]}
          />
        ))}
      </List>
    </section>
  );
}

/** Por dónde más se empieza un libro, además de lo contestado. */
function useOthers(workspaceId: Id): StartItem[] {
  const t = useT();
  const go = useGo();
  const { templateId } = useSpaceProfile();
  const seed = useCuadraMutation((c) => c.demo.seed('colmado'));
  // Un negocio fía; en una casa se presta.
  const home = templateId === 'personal' || templateId === 'blanco' || templateId === null;
  return [
    { id: 'owed', label: t('onboarding.setup.owed'), icon: thingMark('debt').icon, tint: 5, to: `/e/${workspaceId}/${home ? 'deudas/nueva' : 'personas/fiar'}?lado=owed` },
    { id: 'bring', label: t('onboarding.setup.bring'), icon: FileDown, tint: 7, to: `/e/${workspaceId}/importar` },
    { id: 'demo', label: t('onboarding.setup.demo'), icon: BookOpen, tint: 3, onOpen: () => seed.isPending || void seed.mutateAsync(undefined).then((r) => go(`/e/${r.value.workspace.id}`), () => undefined) },
  ];
}
