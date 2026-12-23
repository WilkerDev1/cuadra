// Todos los criterios de un filtro, combinables. Cada cambio se aplica al momento sobre la lista que hay detrás; el pie
// dice cuántos quedan.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isOpenAccount, Money, type Account, type Field, type FieldCondition, type Id, type TxFilter, type TxKind } from '../../../core';
import { useMoneyParse, useTotals, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { amountExample } from '../../../i18n/format';
import { Button, Chip, cssColor, DateField, Field as FormField, Input, Segmented, Sheet } from '../../../ui';
import { setFieldCondition, toggle } from '../logic/filterChips';
import { SearchBox } from './SearchBox';

const KINDS: TxKind[] = ['income', 'expense', 'transfer', 'opening'];
const FLAGS = ['incomplete', 'receiptMissing', 'hasAttachment', 'reconciled'] as const;

/** Por dónde se abre: el id de un campo, o uno de estos. */
export type FilterSection = 'all' | 'account' | 'amount' | (string & {});

export interface FilterSheetProps {
  /** `null`: cerrada. */
  section: FilterSection | null;
  filter: TxFilter;
  accounts: readonly Account[];
  fields: readonly Field[];
  /** Pantalla de una cuenta: sin selector de cuentas. */
  fixedAccount: boolean;
  minorDigits: number;
  onChange: (filter: TxFilter) => void;
  onClear: () => void;
  onClose: () => void;
}

export function FilterSheet(props: FilterSheetProps) {
  // Se monta de nuevo cada vez que se abre: lo escrito a medias en un monto no se queda.
  return props.section === null ? null : <Body {...props} section={props.section} />;
}

function Group({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <fieldset className="lg-fs__group" data-section={id}>
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

const minorToText = (minor: number | undefined, digits: number): string => (minor === undefined ? '' : Money.toDecimalString(minor, digits));
const drop = (f: TxFilter, key: keyof TxFilter): TxFilter => {
  const rest = { ...f };
  delete rest[key];
  return rest;
};
/** Con la lista vacía, sin el criterio. */
const withList = <K extends 'kinds' | 'accountIds' | 'taxIds'>(f: TxFilter, key: K, list: TxFilter[K]): TxFilter => (list === undefined || list.length === 0 ? drop(f, key) : { ...f, [key]: list });

function Body({ section, filter, accounts, fields, fixedAccount, minorDigits, onChange, onClear, onClose }: FilterSheetProps & { section: FilterSection }) {
  const t = useT();
  const today = useToday();
  const ws = useWorkspaceId();
  const count = useTotals(filter).data?.count;
  const taxesOn = useModule('taxes');
  const taxes = useCuadraQuery({ ...queryDefs.allTaxes(ws), enabled: taxesOn }).data ?? [];
  const body = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  // Abierto desde la cabecera de una columna: su filtro a la vista y con el foco.
  useEffect(() => {
    if (section === 'all') return;
    const frame = requestAnimationFrame(() => {
      const group = body.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(section)}"]`);
      group?.scrollIntoView({ block: 'start' });
      group?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [section]);

  const cond = (fieldId: string) => filter.fields?.find((c) => c.fieldId === fieldId);
  const usable = fields.filter((f) => f.active || cond(f.id) !== undefined);
  const open = accounts.filter((a) => isOpenAccount(a) || filter.accountIds?.includes(a.id) === true);

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('ledger.filter.title')}
      height="full"
      footer={
        <div className="lg-fs__actions">
          <Button
            variant="ghost"
            size="lg"
            onClick={() => {
              onClear();
              setRound((n) => n + 1);
            }}
          >
            {t('ledger.filter.clear')}
          </Button>
          <Button variant="filled" size="lg" onClick={onClose}>
            {count === undefined ? '…' : t('ledger.filter.see', { n: count })}
          </Button>
        </div>
      }
    >
      <div ref={body} key={round} className="lg-fs">
        <SearchBox value={filter.text ?? ''} onChange={(text) => onChange(text === '' ? drop(filter, 'text') : { ...filter, text })} />
        <Group id="kind" title={t('ledger.filter.kind')}>
          <div className="lg-fs__chips">
            {KINDS.map((k) => (
              <Chip key={k} selected={filter.kinds?.includes(k) === true} onClick={() => onChange(withList(filter, 'kinds', toggle(filter.kinds, k)))}>
                {t(`ledger.kind.${k}`)}
              </Chip>
            ))}
          </div>
        </Group>
        {usable
          .filter((f) => f.role === 'category')
          .map((f) => (
            <FieldFilter key={f.id} field={f} cond={cond(f.id)} onChange={(c) => onChange(setFieldCondition(filter, f.id, c))} today={today} />
          ))}
        {fixedAccount ? null : (
          <Group id="account" title={t('ledger.filter.account')}>
            <div className="lg-fs__chips">
              {open.map((a) => (
                <Chip key={a.id} selected={filter.accountIds?.includes(a.id) === true} onClick={() => onChange(withList(filter, 'accountIds', toggle(filter.accountIds, a.id)))}>
                  {a.name}
                </Chip>
              ))}
            </div>
          </Group>
        )}
        <AmountFilter amount={filter.amount} minorDigits={minorDigits} onChange={(amount) => onChange(amount === undefined ? drop(filter, 'amount') : { ...filter, amount })} />
        {usable
          .filter((f) => f.role !== 'category')
          .map((f) => (
            <FieldFilter key={f.id} field={f} cond={cond(f.id)} onChange={(c) => onChange(setFieldCondition(filter, f.id, c))} today={today} />
          ))}
        {taxesOn && taxes.length > 0 ? (
          <Group id="taxes" title={t('ledger.marked.taxes')}>
            <div className="lg-fs__chips">
              {taxes
                .filter((x) => x.active || filter.taxIds?.includes(x.id) === true)
                .map((x) => (
                  <Chip key={x.id} selected={filter.taxIds?.includes(x.id) === true} onClick={() => onChange(withList(filter, 'taxIds', toggle<Id>(filter.taxIds, x.id)))}>
                    {x.name}
                  </Chip>
                ))}
            </div>
          </Group>
        ) : null}
        <Group id="flags" title={t('ledger.filter.more')}>
          <div className="lg-fs__chips">
            {FLAGS.map((key) => (
              <Chip key={key} selected={filter[key] === true} onClick={() => onChange(filter[key] === true ? drop(filter, key) : { ...filter, [key]: true })}>
                {t(`ledger.filter.${key}.chip`)}
              </Chip>
            ))}
          </div>
        </Group>
        <Group id="status" title={t('ledger.filter.status')}>
          <Segmented<'active' | 'voided' | 'all'>
            label={t('ledger.filter.status')}
            value={filter.status ?? 'active'}
            onChange={(status) => onChange(status === 'active' ? drop(filter, 'status') : { ...filter, status })}
            options={[
              { value: 'active', label: t('ledger.filter.status.active') },
              { value: 'voided', label: t('ledger.filter.status.voided') },
              { value: 'all', label: t('ledger.filter.status.all') },
            ]}
          />
        </Group>
      </div>
    </Sheet>
  );
}

/** «Desde» y «Hasta». Lo que no se entiende se dice y no filtra. */
function AmountFilter({ amount, minorDigits, onChange }: { amount: TxFilter['amount']; minorDigits: number; onChange: (amount: TxFilter['amount']) => void }) {
  const t = useT();
  const parse = useMoneyParse();
  const [text, setText] = useState({ min: minorToText(amount?.min, minorDigits), max: minorToText(amount?.max, minorDigits) });
  const [error, setError] = useState<string | null>(null);
  const put = (key: 'min' | 'max', value: string) => {
    const now = { ...text, [key]: value };
    setText(now);
    const next: { min?: number; max?: number } = {};
    for (const side of ['min', 'max'] as const) {
      if (now[side].trim() === '') continue;
      const r = parse(now[side]);
      if (!r.ok) return setError(t(`ledger.filter.amountError.${r.error}`, { example: amountExample(minorDigits) }));
      next[side] = r.value;
    }
    if (next.min !== undefined && next.max !== undefined && next.min > next.max) return setError(t('ledger.filter.amountError.order'));
    setError(null);
    onChange(next.min === undefined && next.max === undefined ? undefined : next);
  };
  return (
    <Group id="amount" title={t('ledger.filter.amount')}>
      <div className="lg-fs__pair">
        <FormField label={t('ledger.filter.min')} error={error ?? undefined}>
          <Input value={text.min} inputMode="decimal" onChange={(e) => put('min', e.currentTarget.value)} autoComplete="off" />
        </FormField>
        <FormField label={t('ledger.filter.max')}>
          <Input value={text.max} inputMode="decimal" onChange={(e) => put('max', e.currentTarget.value)} autoComplete="off" />
        </FormField>
      </div>
    </Group>
  );
}

function FieldFilter({ field, cond, onChange, today }: { field: Field; cond: FieldCondition | undefined; onChange: (c: FieldCondition | null) => void; today: string }) {
  const t = useT();
  const title = field.active ? field.label : t('ledger.filter.inactiveField', { label: field.label });
  switch (field.type) {
    case 'list': {
      const selected = cond?.op === 'any_of' ? cond.optionIds : [];
      const options = field.options.filter((o) => o.active || selected.includes(o.id));
      return (
        <Group id={field.id} title={title}>
          <div className="lg-fs__chips">
            {options.map((o) => (
              <Chip
                key={o.id}
                selected={selected.includes(o.id)}
                {...(o.color === null ? {} : { tint: cssColor(o.color) })}
                onClick={() => {
                  const next = toggle(selected, o.id);
                  onChange(next.length === 0 ? null : { fieldId: field.id, op: 'any_of', optionIds: next });
                }}
              >
                {o.label}
              </Chip>
            ))}
            <Chip selected={cond?.op === 'empty'} onClick={() => onChange(cond?.op === 'empty' ? null : { fieldId: field.id, op: 'empty' })}>
              {t('ledger.filter.empty')}
            </Chip>
          </div>
        </Group>
      );
    }
    case 'bool': {
      const value = cond?.op === 'is' ? (cond.value ? 'yes' : 'no') : 'any';
      return (
        <Group id={field.id} title={title}>
          <Segmented<'any' | 'yes' | 'no'>
            label={title}
            value={value}
            onChange={(v) => onChange(v === 'any' ? null : { fieldId: field.id, op: 'is', value: v === 'yes' })}
            options={[
              { value: 'any', label: t('ledger.filter.any') },
              { value: 'yes', label: t('ledger.value.yes') },
              { value: 'no', label: t('ledger.value.no') },
            ]}
          />
        </Group>
      );
    }
    case 'text':
      return (
        <FormField label={title}>
          <Input
            value={cond?.op === 'contains' ? cond.value : ''}
            onChange={(e) => {
              const v = e.currentTarget.value;
              onChange(v.trim() === '' ? null : { fieldId: field.id, op: 'contains', value: v });
            }}
            autoComplete="off"
          />
        </FormField>
      );
    case 'number': {
      const c = cond?.op === 'between' ? cond : { fieldId: field.id, op: 'between' as const };
      const set = (key: 'min' | 'max', text: string) => {
        const n = text.trim() === '' ? undefined : Number(text);
        const next = { ...c, [key]: n !== undefined && Number.isFinite(n) ? n : undefined };
        if (next.min === undefined) delete next.min;
        if (next.max === undefined) delete next.max;
        onChange(next.min === undefined && next.max === undefined ? null : next);
      };
      return (
        <Group id={field.id} title={title}>
          <div className="lg-fs__pair">
            <FormField label={t('ledger.filter.min')}>
              <Input inputMode="decimal" defaultValue={c.min ?? ''} onChange={(e) => set('min', e.currentTarget.value)} />
            </FormField>
            <FormField label={t('ledger.filter.max')}>
              <Input inputMode="decimal" defaultValue={c.max ?? ''} onChange={(e) => set('max', e.currentTarget.value)} />
            </FormField>
          </div>
        </Group>
      );
    }
    case 'date': {
      const c = cond?.op === 'date_between' ? cond : { fieldId: field.id, op: 'date_between' as const };
      const set = (key: 'from' | 'to', iso: string) => {
        const next = { ...c, [key]: iso === '' ? undefined : iso };
        if (next.from === undefined) delete next.from;
        if (next.to === undefined) delete next.to;
        onChange(next.from === undefined && next.to === undefined ? null : next);
      };
      return (
        <Group id={field.id} title={title}>
          <div className="lg-fs__pair">
            <FormField label={t('ui.period.from')}>
              <DateField value={c.from ?? ''} onChange={(v) => set('from', v)} today={today} quick={false} />
            </FormField>
            <FormField label={t('ui.period.to')}>
              <DateField value={c.to ?? ''} onChange={(v) => set('to', v)} today={today} quick={false} />
            </FormField>
          </div>
        </Group>
      );
    }
  }
}
