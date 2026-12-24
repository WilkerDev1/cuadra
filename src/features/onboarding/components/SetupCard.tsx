import { CreditCard, HandCoins, KeyRound, Repeat2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useGo } from '../../../app/registry/navigation';
import { useUiStore } from '../../../app/state/uiStore';
import { systemClock, type Id, type SetupTask } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { ACCOUNT_ICON, AmountKeypad, Button, List, ListItem, Select, Sheet } from '../../../ui';
import { FIXED_ICON } from '../icons';
import { SCREEN_OF } from '../setup';
import { askNext, taskAfter, useSetupStep, type AmountTask } from '../setupStep';
import '../onboarding.css';

const asksAmount = (t: SetupTask): t is AmountTask => t.kind === 'opening' || t.kind === 'fixed';
const ICON: Record<Exclude<SetupTask['kind'], 'opening' | 'fixed'>, LucideIcon> = { card: CreditCard, subscriptions: Repeat2, san: HandCoins, lock: KeyRound };

/** Lo que falta por poner, de un toque cada cosa. Se va sola al hacerla. */
export function SetupCard({ workspaceId }: { workspaceId: Id }) {
  const t = useT();
  const go = useGo();
  const cuadra = useCuadra();
  const toast = useUiStore((s) => s.pushToast);
  const tasks = useCuadraQuery(queryDefs.setupTasks(workspaceId)).data ?? [];
  const open = useSetupStep((s) => (s.workspaceId === workspaceId ? s.task : null));
  const setOpen = (task: AmountTask | null) => askNext(workspaceId, task);
  // Irse a otra pantalla deja la pregunta; rehacerse Inicio, no: la dirección es la misma.
  useEffect(
    () => () => {
      if (new URL(window.location.hash.slice(1), 'https://cuadra.invalid').pathname !== `/e/${workspaceId}`) askNext(workspaceId, null);
    },
    [workspaceId],
  );
  if (tasks.length === 0) return null;

  const nameOf = (task: SetupTask) => (task.kind === 'opening' ? task.name : task.kind === 'fixed' ? t(`onboarding.fixed.${task.fixed.key}`) : t(`onboarding.setup.${task.kind}`));
  const later = (task: SetupTask) => {
    void cuadra.profile.dismiss(workspaceId, task.key);
    toast({ message: 'onboarding.setup.dismissed', params: { name: nameOf(task) }, undo: () => void cuadra.profile.dismiss(workspaceId, task.key, false) });
  };
  // Al guardar una, la hoja pasa a la siguiente sin cerrarse: poner tres montos son tres montos, no nueve toques.
  // Se guarda la tarea abierta y no su clave: al anotar el monto la lista se relee sin ella, a veces antes de que el
  // guardado conteste, y la hoja se cerraba a mitad del paso.
  const after = (task: AmountTask) => taskAfter(tasks, task);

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
            onOpen={() => {
              if (asksAmount(task)) setOpen(task);
              else go(SCREEN_OF[task.kind](workspaceId, 'accountId' in task ? task.accountId : null));
            }}
            actions={[{ id: 'later', label: t('onboarding.setup.later'), onSelect: () => later(task) }]}
          />
        ))}
      </List>
      <AmountSheet workspaceId={workspaceId} task={open} name={open === null ? '' : nameOf(open)} onClose={() => setOpen(null)} after={after} onLater={(task) => { later(task); setOpen(after(task)); }} />
    </section>
  );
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
              columns={7}
              options={Array.from({ length: 31 }, (_, i) => (i === 30 ? { value: '31', label: t('onboarding.setup.lastDay'), span: 5 } : { value: String(i + 1), label: t('onboarding.setup.dayN', { n: i + 1 }), short: String(i + 1) }))}
            />
          )}
        </AmountKeypad>
      )}
    </Sheet>
  );
}
