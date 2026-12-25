// Asiento de ajuste. Mientras se escribe se ve cuánto falta y en qué lado; sin cuadrar no se guarda.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { Money, type AdjustmentInput, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { formatMonthName, getLocale } from '../../../i18n/format';
import { Banner, Button, ctrlEnterSaves, DateField, EditableRows, Field, FieldGroup, FieldNote, Input, SheetSave, Skeleton, Stamp, Textarea } from '../../../ui';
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
  // Desde un asiento, el título dice lo que se le está haciendo.
  const { setTitle } = useSheet();
  useEffect(() => {
    if (from !== null) setTitle(t(as === 'reverse' ? 'books.adjust.reverseTitle' : 'books.adjust.repeatTitle'));
  }, [from, as, setTitle, t]);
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
  const currency = useCurrency();
  const write = useWrite();
  const nextKey = useRef(Math.max(...start.lines.map((l) => l.key)) + 1);
  // Siempre queda un renglón en blanco al final: escribir en él es añadir una línea.
  const withBlank = (lines: DraftLine[]) => {
    const last = lines.at(-1);
    return last !== undefined && isBlank(last) && lines.length > 1 ? lines : [...lines, emptyLine(nextKey.current++)];
  };
  const [draft, setDraft] = useState(() => ({ ...start, lines: withBlank(start.lines) }));
  const [tried, setTried] = useState(false);
  const accounts = postable(useBook(booksDefs.catalog(ws)).data);
  const save = useAdjust();

  const check = checkDraft(draft, (text) => { const r = parse(text); return r.ok ? r.value : null; });
  const change = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch, lines: withBlank(patch.lines ?? d.lines) })); sheet.setDirty(true); };
  const setLine = (key: number, patch: Partial<DraftLine>) => change({ lines: draft.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const err = (at: DraftProblem['at'], text: string, line?: number) => (tried && check.problems.some((p) => p.at === at && p.line === line) ? { error: t(text) } : {});
  const written = check.debitMinor > 0 || check.creditMinor > 0;
  const rows = draft.lines.map((line, i) => ({ id: String(line.key), name: t('books.adjust.line', { n: i + 1 }), line }));
  const blank = rows.at(-1)!;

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
  const amount = (value: string, patch: (text: string) => Partial<DraftLine>, key: number) => (
    <Input value={value} inputMode="decimal" autoComplete="off" prefix={currency.symbol ?? currency.code} onChange={(e) => setLine(key, patch(e.currentTarget.value))} />
  );

  return (
    <form className="lb-form" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field id="adj-memo" label={t('books.adjust.memo')} {...err('memo', 'books.adjust.memoEmpty')}>
          {/* Dos renglones si hace falta: el de un reverso no cabe en uno. Es un solo párrafo, así que Enter guarda. */}
          <Textarea
            rows={1}
            value={draft.memo}
            maxLength={200}
            autoComplete="off"
            autoFocus={start.memo === ''}
            placeholder={t('books.adjust.memoPlaceholder')}
            onChange={(e) => change({ memo: e.target.value.replace(/[\r\n]+/g, ' ') })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
        </Field>
        <Field id="adj-date" label={t('books.adjust.date')} {...err('date', 'books.adjust.dateEmpty')}>
          <DateField posting value={draft.date} today={today} onChange={(date) => change({ date })} />
        </Field>
      </FieldGroup>
      <EditableRows label={t('books.adjust.lines')} rows={rows.slice(0, -1)} blank={blank} sortable={false} min={1} className="lb-entry" onChange={(next) => change({ lines: [...next.map((r) => r.line), blank.line] })}>
        {({ line: l, name }) => (
          <div className="lb-entry-line" role="group" aria-label={name}>
            <Field id={`adj-account-${l.key}`} className="lb-entry-line__account" label={t('books.col.account')} aside={accounts.find((a) => a.id === l.accountId)?.code} {...err('account', 'books.adjust.accountEmpty', l.key)}>
              <AccountPicker codeApart accounts={accounts} value={l.accountId} placeholder={t('books.fix.placeholder')} onChange={(accountId) => setLine(l.key, { accountId })} />
            </Field>
            <Field id={`adj-amount-${l.key}`} label={t('books.col.debit')} {...err('amount', 'books.adjust.amountBad', l.key)}>
              {amount(l.debit, (debit) => ({ debit, ...(debit === '' ? {} : { credit: '' }) }), l.key)}
            </Field>
            <Field label={t('books.col.credit')}>
              {amount(l.credit, (credit) => ({ credit, ...(credit === '' ? {} : { debit: '' }) }), l.key)}
            </Field>
          </div>
        )}
      </EditableRows>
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
            <FieldNote>{t('books.adjust.linesEmpty')}</FieldNote>
          ) : null}
        </div>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {t('books.adjust.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
