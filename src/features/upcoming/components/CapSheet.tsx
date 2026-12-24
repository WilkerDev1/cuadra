// El tope de una categoría, escrito en las mismas teclas con las que se anota.
import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { queryDefs } from '../../../app/data/queryDefs';
import type { Direction, Id, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { getLocale } from '../../../i18n/format';
import { AmountKeypad, Button, Sheet } from '../../../ui';

export interface Asked {
  optionId: Id;
  name: string;
  /** El que ya tiene; 0, ninguno. */
  minor: Minor;
  /** El que llega escrito, si no es el que tiene: lo que propone una IA. */
  suggest?: Minor;
  direction: Direction;
}

/** La cifra como la escriben las teclas: sin separadores y con punto. */
const typed = (minor: Minor, digits: number): string => {
  if (minor <= 0) return '';
  const unit = 10 ** digits;
  const cents = minor % unit;
  return `${Math.trunc(minor / unit)}${cents === 0 ? '' : `.${String(cents).padStart(digits, '0')}`}`;
};

export function CapSheet({ month, asked, onClose, onSaved }: { month: string; asked: Asked | null; onClose: () => void; onSaved?: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const currency = useCurrency();
  const systemKeyboard = useCuadraQuery(queryDefs.setting('capture.systemKeyboard')).data ?? false;
  const [expr, setExpr] = useState<string | null>(null);
  const set = (optionId: Id, direction: Direction, amountMinor: Minor) => cuadra.budgets.set(ws, { optionId, direction, amountMinor, fromMonth: month });
  const save = useCuadraMutation((_, input: Asked & { to: Minor }) => set(input.optionId, input.direction, input.to).then((r) => ({ ...r, value: input })), {
    successToast: (_, input) => ({ key: input.to === 0 ? 'upcoming.toast.capOff' : input.direction === 'in' ? 'upcoming.toast.goalSet' : 'upcoming.toast.cap', params: { name: input.name } }),
    // Lo de antes viaja en el resultado: al deshacer, la hoja ya no está.
    undo: (_, was) => set(was.optionId, was.direction, was.minor),
  });
  const close = () => {
    setExpr(null);
    onClose();
  };
  const goal = asked?.direction === 'in';
  const title = asked === null ? '' : t(goal ? 'upcoming.budget.goalOf' : 'upcoming.budget.capOf', { name: asked.name });
  const put = (to: Minor) => asked !== null && save.mutate({ ...asked, to }, { onSuccess: () => { onSaved?.(); close(); } });
  const first = asked === null ? 0 : (asked.suggest ?? asked.minor);
  return (
    <Sheet
      open={asked !== null}
      onClose={close}
      title={title}
      height="tall"
      {...(asked === null || asked.minor === 0 ? {} : { headerAction: <Button variant="ghost" onClick={() => put(0)}>{t('upcoming.budget.off')}</Button> })}
    >
      {asked === null ? null : (
        <AmountKeypad
          key={asked.optionId}
          variant="opening"
          kind={goal ? 'income' : 'expense'}
          currency={currency}
          locale={getLocale()}
          expression={expr ?? typed(first, currency.minorDigits)}
          proposed={expr === null && first > 0}
          onExpressionChange={(e) => setExpr(e)}
          label={title}
          submitLabel={t(goal ? 'upcoming.budget.addGoal' : 'upcoming.budget.add')}
          systemKeyboard={systemKeyboard}
          busy={save.isPending}
          onSubmit={put}
        />
      )}
    </Sheet>
  );
}
