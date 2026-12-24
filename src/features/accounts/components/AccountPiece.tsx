// Una cuenta con sitio de sobra: cuánto hay (o el hueco para escribirlo), lo último que pasó en ella y el siguiente paso.
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useQuickActions } from '../../../app/registry/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { ACCOUNT_TINT } from '../../../app/registry/startAccounts';
import { useToday } from '../../../app/state/day';
import { askOpening } from '../../../app/state/setupStep';
import type { AccountStanding, AccountWithBalance, TransactionRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { ACCOUNT_ICON, AmountText, Button, Hole, LeafRows, Piece, TintMark } from '../../../ui';
import { notesOf } from '../logic/accounts';
import { checkPath, reconciles } from './checks';
import { useWords } from './Movements';
import { Notes } from './notes';

/** Lo último; lo demás está en su página. */
const LINES = 3;

export function AccountPiece({ account: a, standing, can, alone }: { account: AccountWithBalance; standing: AccountStanding | undefined; /** Si aquí se invita a escribir. */ can: boolean; /** La única del espacio: con más de sí. */ alone: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const words = useWords();
  const records = useQuickActions().length > 0;
  const rows = useCuadraQuery(queryDefs.transactions(ws, { accountIds: [a.id], period: { preset: 'all' } }, { limit: LINES })).data?.items;
  const untouched = a.lastMovementDate === null;
  const owes = a.type === 'card' && a.balanceMinor < 0;
  const to = `/e/${ws}/cuentas/${a.id}`;
  const count = a.type === 'cash' && !untouched ? checkPath(ws, a) : null;
  const notes = untouched ? [] : notesOf(a, standing, reconciles(ws));
  const meta = [
    ...(a.reservedMinor === 0 ? [] : [t('accounts.reserved', { amount: money(a.reservedMinor) })]),
    ...(notes.length === 0 ? [] : [<Notes notes={notes} />]),
  ];
  const tint = ACCOUNT_TINT[a.type];
  // Sola en la pantalla, dice además lo que entró y salió de ella este mes. Cada cifra abre su lista.
  const month = { accountIds: [a.id], period: { preset: 'this_month' as const } };
  const totals = useCuadraQuery({ ...queryDefs.totals(ws, month), enabled: alone && !untouched }).data;
  const moved = [
    { id: 'in', kind: 'income' as const, minor: totals?.inMinor ?? 0 },
    { id: 'out', kind: 'expense' as const, minor: totals?.outMinor ?? 0 },
  ].filter((f) => f.minor !== 0);
  const facts = moved.map((f) => ({
    id: f.id,
    label: t(f.id === 'in' ? 'accounts.piece.in' : 'accounts.piece.out'),
    value: (
      <a href={hrefOf(movementsHref(ws, { ...month, kinds: [f.kind] }))}>
        <AmountText minor={f.minor} currency={currency} neutral />
      </a>
    ),
  }));
  const amount = (r: TransactionRow) =>
    r.kind === 'transfer' ? (
      <AmountText minor={r.direction === 'out' ? -r.amountMinor : r.amountMinor} currency={currency} neutral />
    ) : (
      <AmountText minor={r.amountMinor} kind={r.kind} currency={currency} />
    );
  return (
    <Piece
      tint={tint}
      mark={<TintMark tint={tint} icon={ACCOUNT_ICON[a.type]} />}
      name={a.name}
      href={hrefOf(to)}
      onOpen={() => go(to)}
      amount={
        untouched && can ? (
          <Hole symbol={currency.symbol ?? currency.code} label={t(a.type === 'card' ? 'home.open.owe' : 'home.open.have', { name: a.name })} onOpen={() => askOpening(a, 'accounts')} />
        ) : (
          <AmountText minor={owes ? -a.balanceMinor : a.balanceMinor} currency={currency} size="m" animate />
        )
      }
      of={owes ? t('accounts.page.owed') : null}
      meta={meta}
      warn={notes.some((n) => n.warn)}
      facts={facts}
      // Sin estrenar y entre otras, el hueco basta: varias hojas en blanco seguidas son solo sitio vacío.
      {...(untouched && !alone
        ? {}
        : {
            drawing: (
              <div className="ui-piece__page">
                <LeafRows
                  label={t('accounts.page.movementsOf', { name: a.name })}
                  rows={(rows ?? []).map((r) => ({
                    id: r.id,
                    title: words.title(r),
                    meta: [formatShortDate(r.date, today), words.about(r)].filter(Boolean).join(' · '),
                    amount: amount(r),
                    href: hrefOf(`/e/${ws}/movimientos/${r.id}`),
                    onOpen: () => go(`/e/${ws}/movimientos/${r.id}`),
                  }))}
                  // Mientras llega, los renglones en blanco: la pieza no cambia de tamaño al llenarse.
                  blank={LINES - (rows?.length ?? 0)}
                />
              </div>
            ),
          })}
      actions={
        records ? (
          <>
            <Button size="sm" variant="secondary" aria-label={t('accounts.piece.record', { name: a.name })} onClick={() => go(`/e/${ws}/nuevo?cuenta=${a.id}`)}>
              {t('accounts.page.record')}
            </Button>
            {count === null ? null : (
              <Button size="sm" variant="secondary" aria-label={t('accounts.piece.count', { name: a.name })} onClick={() => go(count)}>
                {t('accounts.action.countShort')}
              </Button>
            )}
          </>
        ) : null
      }
    />
  );
}
