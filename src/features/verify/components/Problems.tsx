// Lo que no coincide, uno por fila y con su ficha detrás cuando aún existe.
import type { IntegrityProblem, IntegrityReport } from '../../../core';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { List, ListItem } from '../../../ui';
import { problemRef } from '../logic';

export function Problems({ r }: { r: IntegrityReport }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const accounts = useCuadraQuery(queryDefs.accounts(ws, { includeArchived: true }));
  const words = (p: IntegrityProblem): string =>
    t(`verify.problem.${p.code}`, {
      seq: 'seq' in p ? p.seq : 0,
      account: 'accountId' in p ? (accounts.data?.find((a) => a.id === p.accountId)?.name ?? '') : '',
      date: 'throughDate' in p ? formatDate(p.throughDate) : '',
      code: 'verificationCode' in p ? p.verificationCode : '',
    });
  return (
    <div className="vfy-problems">
      <List label={t('verify.bad', { n: r.problemCount })}>
        {r.problems.map((p, i) => {
          const ref = problemRef(p);
          const to = ref === null ? null : hrefFor(ref, ws);
          return <ListItem key={i} wrap title={words(p)} {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to) })} />;
        })}
      </List>
      {r.problemCount > r.problems.length ? <p className="t-body">{t('verify.bad.more', { n: r.problemCount - r.problems.length })}</p> : null}
    </div>
  );
}
