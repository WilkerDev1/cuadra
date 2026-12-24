// «¿Y si lo cambio?»: los fijos que más pesan antes del día más bajo, a un toque, y los demás en su lista. Al tocar uno, su
// monto y su día se pueden mover y el camino de arriba dice cómo queda. Hasta «Guardar» no cambia nada.
import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useCurrency } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useToday } from '../../../app/state/day';
import type { ForecastView, Minor, SchedulePatch, ScheduleView, TryingChange } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Combobox, enterSaves, Field, FieldGroup, focusFirstInvalid, IconButton, List, ListItem } from '../../../ui';
import { undoPatch } from '../logic/form';
import { movers } from '../logic/path';
import { draftOf, ruleErrors, rulePatch, type RuleDraft } from '../logic/rule';
import { useItemMark } from './ItemMark';
import { RuleEditor } from './RuleEditor';
import { useWords } from './words';

const HEAVY = 4;

export interface WhatIfProps {
  schedules: readonly ScheduleView[];
  before: ForecastView;
  /** Con el cambio puesto; `null`, sin nada que probar todavía. */
  after: ForecastView | null;
  /** El fijo que se está probando. */
  id: string | null;
  onPick: (id: string | null) => void;
  trying: TryingChange | null;
  onTry: (c: TryingChange | null) => void;
}

export function WhatIf({ schedules, before, after, id, onPick, trying, onTry }: WhatIfProps) {
  const t = useT();
  const words = useWords();
  const list = schedules.filter((s) => s.status === 'active');
  const s = list.find((x) => x.id === id);
  if (s !== undefined)
    return (
      <div className="up-if">
        <List label={t('upcoming.try')}><Fixed s={s} control={<IconButton icon={X} label={t('upcoming.try.other')} onClick={() => onPick(null)} />} /></List>
        <Change
          key={`${s.id}:${s.updatedAt}`}
          s={s}
          trying={trying}
          onTry={onTry}
          says={after === null ? null : t(after.lowest.balanceMinor === before.lowest.balanceMinor ? 'upcoming.try.same' : 'upcoming.try.result', { from: words.money(before.lowest.balanceMinor), to: words.money(after.lowest.balanceMinor), date: words.short(after.lowest.date) })}
          onDone={() => onPick(null)}
        />
      </div>
    );
  const heavy = movers(before, list, HEAVY);
  return (
    <div className="up-if">
      {heavy.length === 0 ? null : <List label={t('upcoming.try')}>{heavy.map((x) => <Fixed key={x.id} s={x} onOpen={() => onPick(x.id)} />)}</List>}
      {heavy.length === list.length ? null : (
        <FieldGroup>
          <Field label={t('upcoming.try.which')}>
            <Combobox value={null} onChange={onPick} options={list.map((x) => ({ value: x.id, label: x.description, detail: words.rule(x.rule) }))} />
          </Field>
        </FieldGroup>
      )}
    </div>
  );
}

function Fixed({ s, onOpen, control }: { s: ScheduleView; onOpen?: () => void; control?: ReactNode }) {
  const words = useWords();
  const currency = useCurrency();
  const mark = useItemMark();
  return (
    <ListItem
      wrap
      lead={mark({ description: s.description, kind: s.kind, accountId: s.accountId, toAccountId: s.toAccountId, debtId: s.debtId, values: s.values })}
      title={s.description}
      meta={words.rule(s.rule)}
      trailing={<AmountText minor={s.amountMinor} currency={currency} neutral />}
      {...(control === undefined ? {} : { control })}
      {...(onOpen === undefined ? {} : { onOpen })}
    />
  );
}

function Change({ s, trying, onTry, says, onDone }: { s: ScheduleView; trying: TryingChange | null; onTry: (c: TryingChange | null) => void; says: string | null; onDone: () => void }) {
  const t = useT();
  const today = useToday();
  const initial = draftOf(s.rule, s.next?.dueDate ?? s.rule.startDate);
  const [rule, setRule] = useState<RuleDraft>(initial);
  const [minor, setMinor] = useState<Minor | null>(s.amountMinor || null);
  const [bad, setBad] = useState(false);
  const save = useCuadraMutation(
    async (c, patch: SchedulePatch) => {
      const m = await c.schedules.update(s.id, patch);
      return { ...m, value: { name: m.value.description, back: undoPatch(s, patch) } };
    },
    { successToast: (r) => ({ key: 'upcoming.toast.saved', params: { name: r.name } }), undo: (c, r) => c.schedules.update(s.id, r.back) },
  );
  const look = (nextRule: RuleDraft, nextMinor: Minor | null) => {
    setRule(nextRule);
    setMinor(nextMinor);
    if (nextMinor === null || nextMinor <= 0 || ruleErrors(nextRule, today).length > 0) return;
    setBad(false);
    const change = rulePatch(s.rule, initial, nextRule);
    const changed = Object.keys(change).length > 0;
    onTry(!changed && nextMinor === s.amountMinor ? null : { scheduleId: s.id, ...(changed ? { rule: change } : {}), ...(nextMinor === s.amountMinor ? {} : { amountMinor: nextMinor }) });
  };
  // La gráfica se queda con lo último que se entendió; guardar, solo con lo que está a la vista.
  const keep = (from: HTMLElement) => {
    if (trying === null || save.isPending) return;
    const missing = minor === null || minor <= 0;
    setBad(missing);
    if (missing || ruleErrors(rule, today).length > 0) return focusFirstInvalid(from);
    const { scheduleId: _, ...patch } = trying;
    save.mutate(patch, { onSuccess: onDone });
  };
  return (
    // No es un formulario a propósito: aquí se prueba, y un Enter suelto en el monto no debe guardar el fijo.
    <div
      className="up-form"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && enterSaves(e)) keep(e.currentTarget);
      }}
    >
      <FieldGroup>
        <Field lead label={t('upcoming.form.amount')} {...(bad ? { error: t('upcoming.form.bad.amount') } : {})}>
          <MoneyInput value={minor} onChange={(next) => look(rule, next)} />
        </Field>
      </FieldGroup>
      <RuleEditor value={rule} onChange={(r) => look(r, minor)} today={today} errors={new Set(ruleErrors(rule, today))} says={says} />
      {trying === null ? null : (
        <div className="up-due__do">
          <Button variant="filled" loading={save.isPending} onClick={(e) => keep(e.currentTarget.closest('.up-form') as HTMLElement)}>
            {t('upcoming.try.save')}
          </Button>
          <Button variant="secondary" onClick={onDone}>{t('upcoming.try.drop')}</Button>
        </div>
      )}
    </div>
  );
}
