// «En todas»: lo que se repite se dice una vez, aquí arriba, y las filas solo enseñan lo que las distingue.
import { CalendarDays, Plus, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
import { ACCOUNT_ICON, CategoryMark, FIELD_TYPE_ICON, IconButton, Menu } from '../../../ui';
import { formatSlotDay } from '../components/Paper';
import { isoToDmy, parseLooseDate } from '../logic/dates';
import { resolveOption } from '../logic/grid';
import { PickSheet, type PickWhat } from './PickSheet';
import type { ManySheet } from './useManySheet';

export function SharedSlots({ sheet, onMark }: { sheet: ManySheet; /** Con sitio, también lo que varias filas repiten. */ onMark?: (rowIds: readonly string[]) => void }) {
  const t = useT('capture');
  const [open, setOpen] = useState<PickWhat | null>(null);
  const { data, accounts, fields, today } = sheet;
  const account = accounts.find((a) => a.id === data.accountId);
  const AccountIcon = ACCOUNT_ICON[account?.type ?? 'cash'];
  const day = formatSlotDay(data.date, today);
  const repeated = fields.filter((f) => (data.values[f.id] ?? '') !== '');
  const free = fields.filter((f) => !repeated.includes(f));
  const put = (id: Id, text: string) => {
    const { [id]: _, ...rest } = data.values;
    sheet.set('values', text === '' ? rest : { ...rest, [id]: text });
  };
  const what = open?.on === 'field' ? open.field : null;
  return (
    <div className="bt-shared" role="group" aria-label={t('many.shared')}>
      <span className="bt-shared__label" aria-hidden="true">{t('many.shared')}</span>
      <button type="button" className="bt-slot ui-state" aria-label={t('account.change', { name: account?.name ?? '' })} onClick={() => setOpen({ on: 'account' })}>
        <AccountIcon aria-hidden="true" />
        <span>{account?.name}</span>
      </button>
      <button type="button" className="bt-slot ui-state" aria-label={t('date.change', { date: day })} onClick={() => setOpen({ on: 'date' })}>
        <CalendarDays aria-hidden="true" />
        <span>{day}</span>
      </button>
      {repeated.map((f) => {
        const text = data.values[f.id]!;
        const option = resolveOption(text, f.options);
        const Icon = FIELD_TYPE_ICON[f.type];
        return (
          <span key={f.id} className="bt-slot bt-slot--own">
            <button type="button" className="ui-state" aria-label={t('many.sharedChange', { name: f.label, value: text })} onClick={() => setOpen({ on: 'field', field: f })}>
              {f.role === 'category' && option !== undefined ? <CategoryMark category={option} size="sm" /> : <Icon aria-hidden="true" />}
              <span>{text}</span>
            </button>
            <IconButton size="sm" icon={X} label={t('many.sharedRemove', { value: text })} onClick={() => put(f.id, '')} />
          </span>
        );
      })}
      {(onMark === undefined ? [] : sheet.common).map((c) => (
        <button key={c.fieldId} type="button" className="bt-slot ui-state" data-empty="" aria-label={t('many.common', { value: c.text, n: c.rowIds.length })} onClick={() => onMark?.(c.rowIds)}>
          <Sparkles aria-hidden="true" />
          <span>{c.text}</span>
          <span className="num">×{c.rowIds.length}</span>
        </button>
      ))}
      {free.length === 0 ? null : (
        <Menu label={t('many.sharedAdd')} icon={Plus} items={free.map((f) => ({ id: f.id, label: f.label, icon: FIELD_TYPE_ICON[f.type], onSelect: () => setOpen({ on: 'field', field: f }) }))} />
      )}
      <PickSheet
        sheet={sheet}
        what={open}
        title={what === null ? t(open?.on === 'date' ? 'many.pick.dateAll' : 'many.pick.accountAll') : t('many.pick.fieldAll', { name: what.label })}
        value={what !== null ? (data.values[what.id] ?? '') : open?.on === 'date' ? isoToDmy(data.date) : (account?.name ?? '')}
        onPick={(text) => {
          if (what !== null) put(what.id, text);
          else if (open?.on === 'date') sheet.set('date', parseLooseDate(text, today) ?? data.date);
          else sheet.set('accountId', accounts.find((a) => a.name === text)?.id ?? data.accountId);
        }}
        onClear={what !== null && repeated.includes(what) ? () => put(what.id, '') : undefined}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}
