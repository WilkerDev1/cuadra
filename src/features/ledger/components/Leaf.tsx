// La hoja de la libreta: se escribe como en papel, una cosa por renglón, y en la columna del dinero sale lo que se entendió.
// «Anotar» abre el formulario con todo leído; nada se guarda desde aquí.
import { useDeferredValue, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, FileDown } from 'lucide-react';
import { useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, QUICK_TEXT_MAX_LENGTH, type TransactionRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayTitle } from '../../../i18n/format';
import { AmountText, Button, LeafRows, Textarea } from '../../../ui';
import { useCurrency, useLookups } from '../data';
import { leafDays, readLeaf } from '../logic/leaf';
import { RowAmount, useRowText } from './rowParts';

function Leaf({ written: rows }: { written: readonly TransactionRow[] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const { accounts, fields } = useLookups();
  const [text, setText] = useState('');
  const settled = useDeferredValue(text);
  const lines = useMemo(() => readLeaf(settled, { today, currency, accounts, fields, suggestions: [] }), [settled, today, currency, accounts, fields]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() !== '') go(`/e/${ws}/nuevo?${new URLSearchParams({ modo: 'texto', texto: text.trim() }).toString()}`);
  };
  const room = Math.max(rows.length === 0 ? 4 : 2, lines.length);
  const said = useRowText();
  const ctx = { accounts, fields, currency, singleAccount: false };
  const days = leafDays(rows, today).map((day) => ({
    ...day,
    list: (
      <LeafRows
        rows={day.rows.map((item) => {
          const to = `/e/${ws}/movimientos/${item.row.id}`;
          return {
            id: item.key,
            title: said.title(item.row),
            meta: said.meta(item, ctx).filter((part) => part !== null).join(' · '),
            amount: <RowAmount row={item.row} currency={currency} />,
            href: hrefOf(to),
            onOpen: () => go(to),
          };
        })}
      />
    ),
  }));
  const now = days.pop();
  return (
    <form className="lg-leaf" onSubmit={submit}>
      {days.map((day) => (
        <div key={day.date} className="lg-leaf__day">
          <h3>{formatDayTitle(day.date, today)}</h3>
          {day.list}
        </div>
      ))}
      <div className="lg-leaf__head">
        <h3>{formatDayTitle(today, today)}</h3>
        {text.trim() === '' ? null : <Button type="submit" variant="filled">{t('ledger.leaf.go', { n: lines.filter((l) => l !== null).length })}</Button>}
      </div>
      {now?.list}
      <div className="lg-leaf__open">
        <div className="lg-leaf__paper" style={{ '--rows': room } as CSSProperties}>
          <Textarea
            aria-label={t('ledger.leaf.label')}
            // Con algo ya escrito, un ejemplo en gris parecía otro movimiento.
            {...(rows.length === 0 ? { placeholder: t('ledger.leaf.example') } : {})}
            rows={room}
            maxLength={QUICK_TEXT_MAX_LENGTH}
            wrap="off"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e);
            }}
          />
          <ol className="lg-leaf__sums" aria-hidden="true">
            {lines.map((line, i) => <li key={i}>{line === null ? null : <AmountText minor={line.minor} currency={currency} kind={line.kind} size="row" />}</li>)}
          </ol>
        </div>
      </div>
    </form>
  );
}

/** El libro sin estrenar, o con tan pocos que todavía son el principio de la hoja. */
export function StartLedger({ written = [] }: { written?: readonly TransactionRow[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const { templateId } = useSpaceProfile();
  const { accounts } = useLookups();
  const sells = templateId === 'negocio';
  const items: StartItem[] = [
    { id: 'in', label: t(sells ? 'ledger.start.sale' : 'ledger.start.in'), icon: ArrowDownLeft, tint: 1, to: `/e/${ws}/nuevo?tipo=entrada` },
    { id: 'out', label: t('ledger.start.out'), icon: ArrowUpRight, tint: 6, to: `/e/${ws}/nuevo?tipo=salida` },
    ...(accounts.filter(isOpenAccount).length < 2 ? [] : [{ id: 'move', label: t('ledger.start.move'), icon: ArrowLeftRight, tint: 3, to: `/e/${ws}/transferencia` } as const]),
    { id: 'bring', label: t('ledger.start.bring'), icon: FileDown, tint: 7, to: `/e/${ws}/importar` },
  ];
  return <Start ask={t(written.length > 0 ? 'ledger.start.more' : 'ledger.start')} said={t('ledger.start.none')} items={items} lead={<Leaf written={written} />} />;
}
