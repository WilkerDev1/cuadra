// Asiento de ajuste. Mientras se escribe se ve cuánto falta y en qué lado; sin cuadrar no se guarda.
import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { addDays, Money, type AdjustmentInput, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatMonthName, getLocale } from '../../../i18n/format';
import { Banner, Button, DateField, Field, IconButton, Input, SheetSave, Skeleton, Stamp } from '../../../ui';
import { useAdjust } from '../actions';
import { AccountPicker, postable } from '../components/AccountPicker';
import { booksDefs, useBook } from '../data';
import { checkDraft, emptyLine, fillMissing, isBlank, isTemplate, templateDraft, type Draft, type DraftLine, type DraftProblem } from '../model';
import '../books.css';

const fieldId = (p: DraftProblem) => (p.line === undefined ? `adj-${p.at === 'memo' || p.at === 'date' ? p.at : 'balance'}` : `adj-${p.at}-${p.line}`);

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const today = useToday();
  const currency = useCurrency();
  const [search] = useSearchParams();
  const from = search.get('de');
  const as = search.get('como') === 'revertir' ? 'reverse' : 'repeat';
  const write = useWrite();
  const template = search.get('plantilla');
  const catalog = useBook(booksDefs.catalog(ws)).data;
  // Una plantilla necesita las cuentas antes de poder escribirlas.
  const ready = !isTemplate(template) || catalog !== undefined;
  const [start, setStart] = useState<Draft | null>(null);
  useEffect(() => {
    let alive = true;
    const blank = (): Draft => ({ date: today, memo: '', lines: [emptyLine(1), emptyLine(2)] });
    if (from === null) {
      if (!ready) return;
      setStart(isTemplate(template) ? templateDraft(template, postable(catalog), today, t(`books.adjust.tpl.${template}.memo`, { month: formatMonthName(Number(today.slice(5, 7))).toLocaleLowerCase(getLocale()) })) : blank());
    } else {
      cuadra.books.draftFrom(from, as).then(
        (d: AdjustmentInput) => {
          if (alive) setStart({ date: d.date, memo: d.memo, lines: d.lines.map((l, i) => ({ key: i + 1, accountId: l.ledgerAccountId, debit: write(l.debitMinor ?? 0), credit: write(l.creditMinor ?? 0), note: l.note ?? '' })) });
        },
        () => { if (alive) setStart(blank()); },
      );
    }
    return () => { alive = false; };
  }, [from, as, currency.code, template, ready]);
  return start === null ? <Skeleton rows={4} /> : <Form key={`${from}:${as}:${template}`} start={start} />;
}

/** Un monto tal como se escribe en su campo. Cero es vacío. */
function useWrite(): (minor: Minor) => string {
  const currency = useCurrency();
  return (minor) => (minor === 0 ? '' : Money.format(minor, { locale: getLocale(), currency, display: 'none' }));
}

function Form({ start }: { start: Draft }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const go = useGo();
  const today = useToday();
  const money = useMoneyFormat();
  const parse = useMoneyParse();
  const write = useWrite();
  const [draft, setDraft] = useState(start);
  const [tried, setTried] = useState(false);
  const nextKey = useRef(Math.max(...start.lines.map((l) => l.key)) + 1);
  const accounts = postable(useBook(booksDefs.catalog(ws)).data);
  const closed = useBook(booksDefs.closed(ws)).data ?? null;
  const save = useAdjust();

  const check = checkDraft(draft, (text) => { const r = parse(text); return r.ok ? r.value : null; });
  const change = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); sheet.setDirty(true); };
  const setLine = (key: number, patch: Partial<DraftLine>) => { setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })); sheet.setDirty(true); };
  const err = (at: DraftProblem['at'], text: string, line?: number) => (tried && check.problems.some((p) => p.at === at && p.line === line) ? { error: t(text) } : {});
  const written = check.debitMinor > 0 || check.creditMinor > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const [first] = check.problems;
    if (first !== undefined) {
      document.getElementById(fieldId(first))?.focus();
      return;
    }
    save.mutate(
      { workspaceId: ws, date: draft.date, memo: draft.memo.trim(), lines: check.lines },
      { onSuccess: (r) => { sheet.setDirty(false); go(hrefFor({ type: 'journal', id: r.value.id }, ws), { replace: true }); } },
    );
  };

  return (
    <form className="lb-form" onSubmit={submit}>
      <Field id="adj-memo" label={t('books.adjust.memo')} {...err('memo', 'books.adjust.memoEmpty')}>
        <Input value={draft.memo} maxLength={200} autoComplete="off" placeholder={t('books.adjust.memoPlaceholder')} onChange={(e) => change({ memo: e.target.value })} />
      </Field>
      <Field id="adj-date" label={t('books.adjust.date')} {...(closed === null ? {} : { help: t('books.adjust.closed', { date: formatDate(closed.throughDate) }) })} {...err('date', 'books.adjust.dateEmpty')}>
        <DateField quick={false} value={draft.date} today={today} min={closed === null ? undefined : addDays(closed.throughDate, 1)} onChange={(date) => change({ date })} />
      </Field>
      <ol className="lb-lines">
        {draft.lines.map((l, i) => (
          <li key={l.key}>
            <fieldset>
              <legend className="visually-hidden">{t('books.adjust.line', { n: i + 1 })}</legend>
              <Field id={`adj-account-${l.key}`} className="lb-lines__account" label={t('books.col.account')} {...err('account', 'books.adjust.accountEmpty', l.key)}>
                <AccountPicker accounts={accounts} value={l.accountId} placeholder={t('books.fix.placeholder')} onChange={(accountId) => setLine(l.key, { accountId })} />
              </Field>
              {draft.lines.length > 2 ? (
                <IconButton className="lb-lines__drop" icon={X} label={t('books.adjust.drop', { n: i + 1 })} onClick={() => change({ lines: draft.lines.filter((x) => x.key !== l.key) })} />
              ) : null}
              <Field id={`adj-amount-${l.key}`} label={t('books.col.debit')} {...err('amount', 'books.adjust.amountBad', l.key)}>
                <Input className="num" inputMode="decimal" autoComplete="off" value={l.debit} onChange={(e) => setLine(l.key, { debit: e.target.value, ...(e.target.value === '' ? {} : { credit: '' }) })} />
              </Field>
              <Field label={t('books.col.credit')}>
                <Input className="num" inputMode="decimal" autoComplete="off" value={l.credit} onChange={(e) => setLine(l.key, { credit: e.target.value, ...(e.target.value === '' ? {} : { debit: '' }) })} />
              </Field>
            </fieldset>
          </li>
        ))}
      </ol>
      <Button variant="ghost" icon={Plus} onClick={() => change({ lines: [...draft.lines, emptyLine(nextKey.current++)] })}>
        {t('books.adjust.addLine')}
      </Button>
      {save.error === null ? null : <Banner tone="error">{errorMessage(save.error, t)}</Banner>}
      <SheetSave>
        <div id="adj-balance" tabIndex={-1} className="lb-balance" role="status">
          {check.missing !== null ? (
            <>
              <strong>{t(`books.adjust.missing.${check.missing.side}`, { amount: money(check.missing.minor) })}</strong>
              <Button variant="ghost" onClick={() => change({ lines: fillMissing(draft.lines, check.missing!, write, nextKey.current++) })}>{t('books.adjust.fill')}</Button>
            </>
          ) : written ? (
            <>
              <Stamp size="1.5rem" />
              <strong>{t('books.adjust.even', { amount: money(check.debitMinor) })}</strong>
            </>
          ) : tried && draft.lines.every(isBlank) ? (
            <strong>{t('books.adjust.linesEmpty')}</strong>
          ) : null}
        </div>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {t('books.adjust.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
