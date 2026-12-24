import type { ReactNode } from 'react';
import { CircleAlert, Coins, CopyCheck, CircleHelp, EyeOff, Landmark, Scale, Sparkles, Tag, type LucideIcon } from 'lucide-react';
import { useAccounts, useMoneyFormat } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { useToday } from '../../../app/state/day';
import { DOUBT_ISSUES, doubtsOf, newOptionsOf, type Decision, type Doubt, type Id, type ImportIssue, type ImportPreview, type Review } from '../../../core';
import { useT } from '../../../i18n';
import { Button, List, ListItem, Switch } from '../../../ui';
import { outOf, taxedOf, type Showing } from '../logic';
import type { Paper } from '../source';

const ICON: Record<Doubt, LucideIcon> = { unread: CircleAlert, kind: CircleHelp, known: CopyCheck, twice: CopyCheck, date: CircleHelp, alike: Sparkles, other: CircleHelp };

export interface DoubtsProps {
  preview: ImportPreview;
  review: Review;
  /** Un PDF: sus saldos se comprueban contra lo que se leyó. */
  paper: Paper | null;
  /** La cuenta cuyo descuadre ya se dice arriba. */
  shown: Paper['checks'][number] | undefined;
  /** Líneas ilegibles de las que no hay texto que enseñar: se cuentan. */
  unlisted: number;
  /** null: el espacio no lleva impuestos, no hay nada que preguntar. */
  taxes: boolean | null;
  onTaxes: (on: boolean) => void;
  onShow: (showing: Showing) => void;
  onDecide: (...ds: Decision[]) => void;
  /** Qué cuenta de aquí es la que el archivo llama así. */
  onAccount: (name: string, id: Id) => void;
}

/** Lo que conviene mirar, junto por causa y con su respuesta al lado. Lo demás no se pregunta. */
export function Doubts({ preview, review, paper, shown, unlisted, taxes, onTaxes, onShow, onDecide, onAccount }: DoubtsProps) {
  const t = useT();
  const money = useMoneyFormat();
  const accounts = useAccounts().data ?? [];
  const today = useToday();
  const answers = (doubt: Doubt, rows: number[]): ReactNode => {
    const settle: Decision = { do: 'settle', rows, issues: DOUBT_ISSUES[doubt] ?? otherIssues(review, rows) };
    const say = (key: string, ...ds: Decision[]) => (
      <Button key={key} size="sm" onClick={() => onDecide(...ds)}>
        {t(`import.answer.${key}`)}
      </Button>
    );
    switch (doubt) {
      case 'unread':
        return undefined;
      case 'kind':
        return [say('in', { do: 'change', rows, change: { kind: 'income' } }), say('out', { do: 'change', rows, change: { kind: 'expense' } })];
      case 'known':
      case 'twice':
        return [say('leave', { do: 'include', rows, on: false }), say('bring', settle)];
      case 'alike':
        return say('accept', { do: 'accept', rows });
      default:
        return say('fine', settle);
    }
  };
  const options = newOptionsOf(review, preview);
  const similar = options.filter((o) => o.similar.length > 0);
  const fresh = options.filter((o) => o.similar.length === 0);
  const taxed = taxes === null ? 0 : taxedOf(review).length;
  const out = outOf(review);
  // Las de otra moneda se leyeron bien: se cuentan aparte de las que no.
  const foreign = review.rows.filter((r) => r.issues.includes('foreign_currency')).map((r) => r.index);
  const doubts = doubtsOf(review).flatMap((d) => {
    const rows = d.doubt === 'unread' ? d.rows.filter((i) => !foreign.includes(i)) : d.rows;
    return rows.length === 0 ? [] : [{ doubt: d.doubt, rows }];
  });
  const wrong = paper?.checks.filter((c) => c.check.differenceMinor !== 0 && c !== shown) ?? [];
  // Un estado de cuenta no trae lo que aún no pasó: si lo dice, alguna fecha se leyó mal o el papel está mal fechado.
  const ahead = paper === null ? [] : review.rows.flatMap((r) => (review.include.has(r.index) && r.draft !== null && r.draft.date > today ? [r.index] : []));
  if (ahead.length + wrong.length + doubts.length + options.length + preview.unknownAccounts.length + preview.wrongTotals.length + taxed + out.length + foreign.length === 0) return null;
  return (
    <List label={t('import.doubts')} className="imp-doubts">
      {wrong.map(({ account, check: { differenceMinor, page } }) => (
        <ListItem
          key={`c${account ?? ''}`}
          icon={Scale}
          title={t(account === null ? 'import.unbalanced' : 'import.unbalanced.of', { amount: money(Math.abs(differenceMinor)), account: account ?? '' })}
          meta={page === null ? t('import.unbalanced.somewhere') : t('import.unbalanced.page', { page })}
          {...(page === null ? {} : { onOpen: () => onShow({ rows: paper!.pages.flatMap((p, i) => (p === page ? [i] : [])), label: t('import.showing.page', { page }) }) })}
        />
      ))}
      {ahead.length === 0 ? null : <ListItem icon={CircleHelp} title={t('import.ahead', { n: ahead.length })} onOpen={() => onShow({ rows: ahead, label: t('import.showing.ahead') })} />}
      {preview.unknownAccounts.map((a) => (
        <ListItem
          key={`a${a.name}`}
          icon={Landmark}
          title={t('import.unknownAccount', { name: a.name })}
          meta={t('import.rows', { n: a.rowCount })}
          control={<AccountPicker label={t('import.unknownAccount.pick', { name: a.name })} accounts={accounts} value={null} onChange={(id) => onAccount(a.name, id)} />}
        />
      ))}
      {preview.wrongTotals.map((w) => (
        <ListItem key={`t${w.index}`} icon={CircleAlert} title={t('import.wrongTotal')} meta={t('import.wrongTotal.meta', { stated: money(w.statedMinor), sum: money(w.sumMinor) })} />
      ))}
      {doubts.map(({ doubt, rows }) => (
        <ListItem
          key={doubt}
          icon={ICON[doubt]}
          title={t(`import.doubt.${doubt}`, { n: rows.length + (doubt === 'unread' ? unlisted : 0) })}
          onOpen={() => onShow(doubt === 'unread' ? { rows, label: t('import.showing.unread') } : doubt)}
          control={answers(doubt, rows)}
        />
      ))}
      {foreign.length === 0 ? null : <ListItem icon={Coins} title={t('import.foreign', { n: foreign.length })} onOpen={() => onShow({ rows: foreign, label: t('import.showing.foreign') })} />}
      {similar.map((o) => (
        <ListItem
          key={`o${o.fieldId}${o.label}`}
          icon={Tag}
          title={t('import.newOption', { label: o.label })}
          meta={t('import.rows', { n: o.rowCount })}
          onOpen={() => onShow({ rows: o.rows, label: o.label })}
          control={
            <Button size="sm" onClick={() => onDecide({ do: 'change', rows: o.rows, change: { fieldId: o.fieldId, value: { type: 'list', optionId: o.similar[0]!.id } } })}>
              {t('import.useOption', { label: o.similar[0]!.label })}
            </Button>
          }
        />
      ))}
      {fresh.length === 0 ? null : (
        <ListItem icon={Tag} title={t('import.newOptions', { n: fresh.length })} meta={fresh.map((o) => o.label).join(', ')} onOpen={() => onShow({ rows: fresh.flatMap((o) => o.rows), label: t('import.newOptions', { n: fresh.length }) })} />
      )}
      {taxed === 0 ? null : <div role="listitem" className="imp-switch"><Switch label={t('import.taxes', { n: taxed })} checked={taxes === true} onChange={onTaxes} /></div>}
      {out.length === 0 ? null : <ListItem icon={EyeOff} title={t('import.out', { n: out.length })} meta={whyOut(out, t)} onOpen={() => onShow('out')} />}
    </List>
  );
}

/** «3 ya están en el libro · 2 totales». */
function whyOut(rows: ReturnType<typeof outOf>, t: ReturnType<typeof useT>): string {
  const count = new Map<string, number>();
  for (const r of rows) {
    const why = r.status === 'duplicate' ? 'known' : r.status === 'opening_suspect' ? 'opening' : r.status === 'ignored' ? (r.issues[0] ?? 'total_row') : 'chosen';
    count.set(why, (count.get(why) ?? 0) + 1);
  }
  return [...count].map(([why, n]) => t(`import.out.${why}`, { n })).join(' · ');
}

const otherIssues = ({ rows }: Review, which: readonly number[]): ImportIssue[] => {
  const at = new Set(which);
  const named = new Set(Object.values(DOUBT_ISSUES).flat());
  return [...new Set(rows.filter((r) => at.has(r.index)).flatMap((r) => r.issues.filter((i) => !named.has(i))))];
};
