// Lo que se pregunta sin salir de la mesa: por qué queda fuera una línea, de qué cuenta vino o quién pagó. Elegir ya lo hace.
import { useState } from 'react';
import { useAccounts, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { Id, StatementLineView, StatementRecordItem } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, Combobox, Field, Input, List, ListItem, Sheet, Skeleton } from '../../../ui';
import type { Asking } from './LineRow';

export interface AsksProps {
  asking: Asking | null;
  /** La cuenta que se concilia: no se transfiere a sí misma. */
  accountId: Id;
  onClose: () => void;
  onLeave: (line: StatementLineView, reason: string) => void;
  onRecord: (line: StatementLineView, own: Partial<StatementRecordItem>) => void;
}

const REASONS = ['returned', 'inside', 'other'] as const;

export function Asks({ asking, accountId, onClose, onLeave, onRecord }: AsksProps) {
  const t = useT();
  if (asking === null) return null;
  const { what, line } = asking;
  const side = line.amountMinor < 0 ? 'out' : 'in';
  return (
    <Sheet open onClose={onClose} title={t(what === 'leave' ? 'reconciliation.leave.title' : `reconciliation.${what}.${side}`)} height={what === 'leave' ? 'auto' : 'tall'}>
      <Which line={line} />
      {what === 'leave' ? (
        <Leave onPick={(reason) => onLeave(line, reason)} />
      ) : what === 'transfer' ? (
        <Transfer line={line} accountId={accountId} onPick={(otherAccountId) => onRecord(line, { as: 'transfer', otherAccountId })} />
      ) : (
        <Debt line={line} onPick={(debtId) => onRecord(line, { as: 'debt', debtId })} />
      )}
    </Sheet>
  );
}

/** De qué línea se habla: la hoja la tapa. */
export function Which({ line }: { line: StatementLineView }) {
  const currency = useCurrency();
  return (
    <p className="rec-which">
      <span>{line.description}</span>
      <AmountText minor={line.amountMinor} currency={currency} kind={line.amountMinor < 0 ? 'expense' : 'income'} />
    </p>
  );
}

function Leave({ onPick }: { onPick: (reason: string) => void }) {
  const t = useT();
  const [own, setOwn] = useState('');
  const send = () => (own.trim() === '' ? undefined : onPick(own.trim()));
  return (
    <div className="rec-leave">
      <List label={t('reconciliation.leave.title')}>
        {REASONS.map((r) => (
          <div role="listitem" key={r}>
            <ListItem title={t(`reconciliation.leave.${r}`)} onOpen={() => onPick(t(`reconciliation.leave.${r}`))} />
          </div>
        ))}
      </List>
      <form
        className="rec-leave__own"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Field label={t('reconciliation.leave.write')}>
          <Input value={own} maxLength={200} autoComplete="off" onChange={(e) => setOwn(e.currentTarget.value)} />
        </Field>
        {own.trim() === '' ? null : (
          <Button type="submit" variant="primary" size="lg" fullWidth>
            {t('reconciliation.do.leave')}
          </Button>
        )}
      </form>
    </div>
  );
}

function Transfer({ line, accountId, onPick }: { line: StatementLineView; accountId: Id; onPick: (accountId: string) => void }) {
  const t = useT();
  const { data } = useAccounts();
  const proposed = line.proposal?.as === 'transfer' ? line.proposal.otherAccountId : null;
  if (data === undefined) return <Skeleton rows={4} />;
  return <AccountPicker layout="inline" label={t('reconciliation.do.transfer')} accounts={data.filter((a) => a.id !== accountId && a.heldFor === undefined)} value={proposed} onChange={onPick} />;
}

function Debt({ line, onPick }: { line: StatementLineView; onPick: (debtId: string) => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const { data } = useCuadraQuery(queryDefs.debts(ws, { side: line.amountMinor < 0 ? 'owe' : 'owed' }));
  if (data === undefined) return <Skeleton rows={4} />;
  if (data.length === 0) return <p className="t-meta">{t('reconciliation.debt.empty')}</p>;
  return <Combobox layout="inline" label={t('reconciliation.do.debt')} options={data.map((d) => ({ value: d.id, label: d.name, detail: <AmountText minor={d.balanceMinor} currency={currency} size="row" neutral /> }))} value={null} onChange={onPick} />;
}
