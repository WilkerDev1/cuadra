import { BookOpen, CreditCard, FileDown, HandCoins, LockKeyhole, Repeat2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSpaceProfile, useWorkspace } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import type { HomeCardProps } from '../../../app/registry/types';
import { Start, type StartItem } from '../../../app/registry/start';
import { askNext, taskAfter, useSetupStep, type AmountTask } from '../../../app/state/setupStep';
import { useUiStore } from '../../../app/state/uiStore';
import { systemClock, type Id, type SetupTask } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { ACCOUNT_ICON, AmountKeypad, Button, List, ListItem, Select, Sheet, type Tint } from '../../../ui';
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
  const open = useSetupStep((s) => (s.workspaceId === workspaceId ? s.task : null));
  const setOpen = (task: AmountTask | null) => askNext(workspaceId, task);
  const others = useOthers(workspaceId);
  // Irse a otra pantalla deja la pregunta; rehacerse Inicio, no: la dirección es la misma.
  useEffect(
    () => () => {
      if (new URL(window.location.hash.slice(1), 'https://cuadra.invalid').pathname !== `/e/${workspaceId}`) askNext(workspaceId, null);
    },
    [workspaceId],
  );
  const nameOf = (task: SetupTask) => (task.kind === 'opening' ? task.name : task.kind === 'fixed' ? t(`onboarding.fixed.${task.fixed.key}`) : t(`onboarding.setup.${task.kind}`));
  const later = (task: SetupTask) => {
    void cuadra.profile.dismiss(workspaceId, task.key);
    toast({ message: 'onboarding.setup.dismissed', params: { name: nameOf(task) }, undo: () => void cuadra.profile.dismiss(workspaceId, task.key, false) });
  };
  // Al guardar una, la hoja pasa a la siguiente sin cerrarse: poner tres montos son tres montos, no nueve toques.
  // Se guarda la tarea abierta y no su clave: al anotar el monto la lista se relee sin ella, a veces antes de que el
  // guardado conteste, y la hoja se cerraba a mitad del paso.
  const after = (task: AmountTask) => taskAfter(tasks, task);

  const act = (task: SetupTask) => () => {
    if (asksAmount(task)) setOpen(task);
    else go(SCREEN_OF[task.kind](workspaceId, 'accountId' in task ? task.accountId : null));
  };
  const sheet = <AmountSheet workspaceId={workspaceId} task={open} name={open === null ? '' : nameOf(open)} onClose={() => setOpen(null)} after={after} onLater={(task) => { later(task); setOpen(after(task)); }} />;
  if (stage !== undefined) {
    const rest = tasks.filter((task) => task.kind !== 'opening');
    const items = rest.map((task): StartItem => {
      const look = task.kind === 'fixed' ? { icon: FIXED_ICON[task.fixed.key], tint: FIXED_TINT[task.fixed.key] } : { icon: ICON[task.kind], tint: TINT[task.kind] };
      const tile = { id: task.key, label: nameOf(task), ...look };
      return asksAmount(task) ? { ...tile, onOpen: act(task) } : { ...tile, to: SCREEN_OF[task.kind](workspaceId, 'accountId' in task ? task.accountId : null) };
    });
    const all = stage === 'blank' ? [...items, ...others.slice(0, Math.max(0, ENOUGH - items.length))] : items;
    return (
      <>
        {all.length === 0 ? null : <Start more ask={t('onboarding.setup.more')} items={all} />}
        {sheet}
      </>
    );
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
      {sheet}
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

function AmountSheet({ workspaceId, task, name, onClose, after, onLater }: { workspaceId: Id; task: AmountTask | null; name: string; onClose: () => void; after: (t: AmountTask) => AmountTask | null; onLater: (t: AmountTask) => void }) {
  const t = useT();
  const currency = useWorkspace(workspaceId).data?.currency;
  const systemKeyboard = useCuadraQuery(queryDefs.setting('capture.systemKeyboard')).data ?? false;
  const [expr, setExpr] = useState('');
  const [day, setDay] = useState<string | null>(null);
  // La última se queda pintada mientras la hoja se cierra.
  const last = useRef(task);
  if (task !== null) last.current = task;
  const shown = task ?? last.current;
  const save = useCuadraMutation(async (c, input: { task: AmountTask; amountMinor: number; next: AmountTask | null }) => {
    // Se pasa a la siguiente aquí y no al contestar la pantalla: con el primer monto, la que lo pidió ya no está.
    if (input.task.kind === 'opening') {
      // En una tarjeta, lo que hay es lo que se debe.
      const direction = input.task.type === 'card' ? ('out' as const) : ('in' as const);
      const done = await c.transactions.setOpening(input.task.accountId, { amountMinor: input.amountMinor, direction, date: systemClock.today() });
      askNext(workspaceId, input.next);
      return { ...done, value: null };
    }
    const done = await c.profile.addFixed(workspaceId, input.task.key, { amountMinor: input.amountMinor, accountId: input.task.accountId!, description: name, ...(day === null ? {} : { day: Number(day) }) });
    askNext(workspaceId, input.next);
    return { ...done, value: null };
  });
  const clear = () => {
    setExpr('');
    setDay(null);
  };
  const title = shown === null ? '' : shown.kind === 'fixed' ? t(shown.fixed.kind === 'income' ? 'onboarding.setup.q.income' : 'onboarding.setup.q.fixed', { name }) : t(shown.type === 'card' ? 'onboarding.setup.q.card' : 'onboarding.setup.q.account', { name });
  const oneDay = shown?.kind === 'fixed' && shown.fixed.freq === 'month' && shown.fixed.days.length === 1 ? shown.fixed.days[0]! : null;
  return (
    <Sheet
      open={task !== null}
      onClose={() => {
        clear();
        onClose();
      }}
      title={title}
      height="tall"
      headerAction={
        <Button
          variant="ghost"
          onClick={() => {
            if (shown === null) return;
            clear();
            onLater(shown);
          }}
        >
          {t('onboarding.setup.later')}
        </Button>
      }
    >
      {shown === null || currency === undefined ? null : (
        <AmountKeypad
          key={shown.key}
          variant="opening"
          kind={shown.kind === 'fixed' ? shown.fixed.kind : 'opening'}
          currency={currency}
          locale={getLocale()}
          expression={expr}
          onExpressionChange={(e) => setExpr(e)}
          showKindWord={false}
          label={title}
          submitLabel={t('onboarding.setup.save')}
          systemKeyboard={systemKeyboard}
          busy={save.isPending}
          onSubmit={(amountMinor) => {
            save.mutate({ task: shown, amountMinor, next: after(shown) }, { onSuccess: clear });
          }}
        >
          {oneDay === null ? null : (
            <Select
              aria-label={t('onboarding.setup.day')}
              value={day ?? String(oneDay)}
              onChange={setDay}
              options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: i === 30 ? t('onboarding.setup.lastDay') : t('onboarding.setup.dayN', { n: i + 1 }) }))}
            />
          )}
        </AmountKeypad>
      )}
    </Sheet>
  );
}
