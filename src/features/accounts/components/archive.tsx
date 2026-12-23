// Archivar dice antes lo que pasa: el dinero que queda, los fijos, la conciliación a medias. Sin nada que decir, se
// archiva y se puede deshacer.
import { useState } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useMoneyFormat, usePushToast } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import type { Account, AccountArchiveCheck } from '../../../core';
import { useT } from '../../../i18n';
import { Dialog } from '../../../ui';

type Target = Pick<Account, 'id' | 'name'>;

export function useArchive() {
  const t = useT();
  const cuadra = useCuadra();
  const pushToast = usePushToast();
  const money = useMoneyFormat();
  const [asking, setAsking] = useState<{ account: Target; check: AccountArchiveCheck } | null>(null);
  const archive = useCuadraMutation((c, a: Target) => c.accounts.archive(a.id), {
    successToast: (_, a) => ({ key: 'accounts.toast.archived', params: { name: a.name } }),
    undo: (c, a) => c.accounts.unarchive(a.id),
  });
  const restore = useCuadraMutation((c, a: Target) => c.accounts.unarchive(a.id), {
    successToast: (_, a) => ({ key: 'accounts.toast.unarchived', params: { name: a.name } }),
    undo: (c, a) => c.accounts.archive(a.id),
  });

  const start = async (account: Target) => {
    try {
      const check = await cuadra.accounts.archiveCheck(account.id);
      if (check.goals.length === 0 && check.balanceMinor === 0 && check.openStatement === null && check.schedules === 0) archive.mutate(account);
      else setAsking({ account, check });
    } catch (error) {
      pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    }
  };
  const close = () => setAsking(null);

  const check = asking?.check;
  const name = asking?.account.name ?? '';
  const blocked = check !== undefined && check.goals.length > 0;
  const lines =
    check === undefined || blocked
      ? []
      : [
          ...(check.balanceMinor === 0 ? [] : [t(check.balanceMinor > 0 ? 'accounts.archive.balance' : 'accounts.archive.owed', { amount: money(Math.abs(check.balanceMinor)) })]),
          ...(check.openStatement === null ? [] : [t('accounts.archive.statement')]),
          ...(check.schedules === 0 ? [] : [t('accounts.archive.schedules', { n: check.schedules })]),
        ];
  const dialog = blocked ? (
    <Dialog open onClose={close} variant="info" title={t('accounts.archive.goalsTitle', { name })} description={t('accounts.archive.goals', { list: new Intl.ListFormat('es').format(check.goals.map((g) => `«${g.name}»`)) })} />
  ) : (
    <Dialog
      open={asking !== null}
      onClose={close}
      title={t('accounts.archive.title', { name })}
      confirmLabel={t('accounts.archive.confirm')}
      confirmLoading={archive.isPending}
      onConfirm={() => asking !== null && archive.mutate(asking.account, { onSettled: close })}
    >
      <ul className="acc-consequences">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Dialog>
  );
  return { start: (a: Target) => void start(a), restore: (a: Target) => restore.mutate(a), restoring: restore.isPending, dialog };
}
