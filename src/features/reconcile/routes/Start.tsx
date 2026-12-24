// Empezar a conciliar: cuánto dice el banco y a qué fecha. Con el archivo se va a Traer, que ya lo lee. Si hay una a
// medias, se sigue esa.
import { FileUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { typedBalance } from '../../../app/data/bankBalance';
import { BankSays, focusBalance, type Says } from '../../../app/data/BankSays';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import type { AccountWithBalance } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, SheetSave, Skeleton } from '../../../ui';
import '../reconcile.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { accountId = '' } = useParams();
  const accounts = useAccounts({ includeArchived: true });
  const open = useCuadraQuery(queryDefs.openStatement(ws, accountId));
  const account = accounts.data?.find((a) => a.id === accountId);
  if (accounts.data !== undefined && account === undefined) return <Banner tone="info">{t('reconciliation.start.missing')}</Banner>;
  // Lo guardado puede ser la que se acaba de descartar o terminar: antes de llevar a una, se espera a saberlo.
  if (account === undefined || open.data === undefined || (open.data !== null && open.isFetching)) return <Skeleton rows={4} />;
  if (open.data !== null) return <Navigate to={`/e/${ws}/conciliaciones/${open.data.statement.id}`} replace />;
  if (account.archivedAt !== null) return <Banner tone="info">{t('reconciliation.paused.account')}</Banner>;
  return <Start account={account} />;
}

function Start({ account }: { account: AccountWithBalance }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const today = useToday();
  const { setDirty } = useSheet();
  const card = account.type === 'card';
  const last = useCuadraQuery(queryDefs.statements(ws, account.id)).data?.[0]?.statement.throughDate;
  const [says, setSays] = useState<Says>({ closing: null, date: today });
  const [asked, setAsked] = useState(false);
  const start = useCuadraMutation((c, input: { closingMinor: number; throughDate: string }) => c.reconciliation.start({ accountId: account.id, ...input }), { errorToast: false });
  useEffect(() => setDirty(false), [setDirty]);
  const submit = (form: HTMLFormElement) => {
    setAsked(true);
    if (says.closing === null) return focusBalance(form);
    if (says.date === '') return;
    start.mutate({ closingMinor: typedBalance(says.closing, card), throughDate: says.date }, { onSuccess: ({ value }) => go(`/e/${ws}/conciliaciones/${value.statement.id}`, { replace: true }) });
  };
  // Traer sabe que se vino a conciliar, y lo que ya se escribió vale si el archivo no lo dice.
  const toFile = () => {
    const q = new URLSearchParams({ cuenta: account.id, conciliar: '1' });
    if (says.closing !== null) {
      q.set('saldo', String(typedBalance(says.closing, card)));
      if (says.date !== '') q.set('fecha', says.date);
    }
    go(`/e/${ws}/importar?${q}`, { replace: true });
  };
  return (
    <form
      className="rec-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <BankSays card={card} says={says} onChange={setSays} today={today} min={last} asked={asked} error={start.error === null ? null : errorMessage(start.error, t)} />
      <SheetSave>
        <div className="rec-start__go">
          <Button type="submit" variant="primary" size="lg" fullWidth loading={start.isPending}>
            {t('reconciliation.start.go')}
          </Button>
          <Button size="lg" fullWidth icon={FileUp} onClick={toFile}>
            {t('reconciliation.start.file')}
          </Button>
        </div>
      </SheetSave>
    </form>
  );
}
