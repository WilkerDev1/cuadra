// La hoja que pregunta un monto para empezar el libro: cuánto hay en una cuenta o cuánto es un fijo. Vive en el marco porque
// la abren varias pantallas (Inicio, Cuentas, una cuenta) y porque al guardar el primer monto quien la abrió se rehace.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { systemClock } from '../../core';
import { useT } from '../../i18n';
import { getLocale } from '../../i18n/format';
import { AmountKeypad, Button, Select, Sheet } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { useWorkspace } from '../data/hooks';
import { queryDefs } from '../data/queryDefs';
import { useCuadraMutation } from '../data/useCuadraMutation';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { askNext, taskAfter, useSetupStep, type AmountTask } from '../state/setupStep';
import { useUiStore } from '../state/uiStore';

export function AmountStep() {
  const t = useT();
  const cuadra = useCuadra();
  const toast = useUiStore((s) => s.pushToast);
  const { workspaceId, task, chain } = useSetupStep();
  const ws = workspaceId ?? '';
  const open = workspaceId === null ? null : task;
  const currency = useWorkspace(ws === '' ? undefined : ws).data?.currency;
  const tasks = useCuadraQuery({ ...queryDefs.setupTasks(ws), enabled: open !== null }).data ?? [];
  const systemKeyboard = useCuadraQuery(queryDefs.setting('capture.systemKeyboard')).data ?? false;
  const [expr, setExpr] = useState('');
  const [day, setDay] = useState<string | null>(null);
  // La última se queda pintada mientras la hoja se cierra.
  const last = useRef(open);
  if (open !== null) last.current = open;
  const shown = open ?? last.current;
  const clear = useCallback(() => {
    setExpr('');
    setDay(null);
  }, []);
  // Irse a otra pantalla deja la pregunta, con lo escrito a medias: la hoja sigue montada y se lo pondría a la cuenta
  // siguiente. Rehacerse la que la abrió, no: la dirección es la misma.
  const { pathname } = useLocation();
  const from = useRef(pathname);
  useEffect(() => {
    if (from.current === pathname) return;
    from.current = pathname;
    if (useSetupStep.getState().task === null) return;
    clear();
    askNext(ws, null);
  }, [pathname, ws, clear]);

  const nameOf = (a: AmountTask) => (a.kind === 'opening' ? a.name : t(`onboarding.fixed.${a.fixed.key}`));
  // Al guardar una, la hoja pasa a la siguiente sin cerrarse: poner tres montos son tres montos, no nueve toques.
  // Se guarda la tarea abierta y no su clave: al anotar el monto la lista se relee sin ella, a veces antes de que el
  // guardado conteste, y la hoja se cerraba a mitad del paso.
  const after = (a: AmountTask) => (chain === 'none' ? null : taskAfter(chain === 'accounts' ? tasks.filter((x) => x.kind === 'opening') : tasks, a));
  const later = (a: AmountTask) => {
    void cuadra.profile.dismiss(ws, a.key);
    toast({ message: 'onboarding.setup.dismissed', params: { name: nameOf(a) }, undo: () => void cuadra.profile.dismiss(ws, a.key, false) });
  };
  const save = useCuadraMutation(async (c, input: { task: AmountTask; amountMinor: number; next: AmountTask | null }) => {
    // Se pasa a la siguiente aquí y no al contestar la pantalla: con el primer monto, la que lo pidió ya no está.
    if (input.task.kind === 'opening') {
      // En una tarjeta, lo que hay es lo que se debe.
      const direction = input.task.type === 'card' ? ('out' as const) : ('in' as const);
      const done = await c.transactions.setOpening(input.task.accountId, { amountMinor: input.amountMinor, direction, date: systemClock.today() });
      askNext(ws, input.next);
      return { ...done, value: null };
    }
    const done = await c.profile.addFixed(ws, input.task.key, { amountMinor: input.amountMinor, accountId: input.task.accountId!, description: nameOf(input.task), ...(day === null ? {} : { day: Number(day) }) });
    askNext(ws, input.next);
    return { ...done, value: null };
  });
  const title = shown === null ? '' : shown.kind === 'fixed' ? t(shown.fixed.kind === 'income' ? 'onboarding.setup.q.income' : 'onboarding.setup.q.fixed', { name: nameOf(shown) }) : t(shown.type === 'card' ? 'onboarding.setup.q.card' : 'onboarding.setup.q.account', { name: nameOf(shown) });
  const oneDay = shown?.kind === 'fixed' && shown.fixed.freq === 'month' && shown.fixed.days.length === 1 ? shown.fixed.days[0]! : null;
  return (
    <Sheet
      open={open !== null}
      onClose={() => {
        clear();
        askNext(ws, null);
      }}
      title={title}
      height="tall"
      headerAction={
        <Button
          variant="ghost"
          onClick={() => {
            if (shown === null) return;
            clear();
            later(shown);
            askNext(ws, after(shown));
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
