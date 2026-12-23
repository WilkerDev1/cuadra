// /e/:ws/impuestos/detras/:figure (hoja): lo que suma una cifra. Cada línea abre su movimiento.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import type { EntityRef, FiscalDocument, FiscalMonth, Minor, SheetBox } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, EmptyState, List, ListItem, SheetSave, Skeleton } from '../../../ui';
import { Failed } from '../components/bits';
import { taxDefs, taxHref, useFiscalMonth, useTax } from '../data';
import { cited, isBalance, it1Ids, it1Measure, signed, withheldLabel, type Measure } from '../model';
import { useBoxName, useTaxWords } from '../words';
import '../taxes.css';

const PAGE = 60;
/** Las casillas de la portada se llaman aquí como allí. */
const LINE: Record<string, string> = { '21': 'charged', '25': 'advanced', '30': 'withheld', '60': 'made' };

interface Row {
  key: string;
  ref: EntityRef;
  title: string;
  meta: string;
  minor: Minor;
}

export function Component() {
  const { figure = '' } = useParams();
  const ws = useWorkspaceId();
  const { month } = useFiscalMonth();
  const on = month !== undefined;
  const m = useTax(taxDefs.month(ws, month ?? ''), on);
  const docs = useTax(taxDefs.documents(ws, month ?? ''), on);
  const ir17 = useTax(taxDefs.ir17(ws, month ?? ''), on && figure.startsWith('ir17-'));
  if (m.isError || docs.isError) return <Failed retry={() => { void m.refetch(); void docs.refetch(); }} />;
  if (m.data === undefined || docs.data === undefined || (figure.startsWith('ir17-') && ir17.data === undefined)) return <Skeleton rows={5} />;
  if (figure === 'saldo') return <Carried m={m.data} />;
  if (figure === 'te-retuvieron' || figure === 'retuviste') return <Withheld m={m.data} side={figure === 'retuviste' ? 'made' : 'suffered'} />;
  const [form, box = ''] = figure.split(/-(.*)/s);
  if (form === 'ir17') {
    const boxes = ir17.data?.boxes ?? [];
    const found = boxes.find((b) => b.box === box);
    return found === undefined ? <Gone /> : <Box form="ir17" box={found} list={boxes} m={m.data} docs={cited(docs.data, new Set(found.ids))} measure="isrWithheldMinor" />;
  }
  const { sheet } = m.data.vat;
  const list = box.startsWith('A') ? sheet.annex : sheet.boxes;
  const found = list.find((b) => b.box === box);
  return found === undefined ? <Gone /> : <Box form="it1" box={found} list={list} m={m.data} docs={cited(docs.data, it1Ids(sheet, box))} measure={it1Measure(box)} />;
}

function Gone() {
  const t = useT();
  return <EmptyState variant="no-results" message={t('taxes.behind.gone')} />;
}

function useTitle(title: string) {
  const { setTitle } = useSheet();
  useEffect(() => setTitle(title), [setTitle, title]);
}

function Box({ form, box, list, m, docs, measure }: { form: 'it1' | 'ir17'; box: SheetBox; list: readonly SheetBox[]; m: FiscalMonth; docs: readonly FiscalDocument[]; measure: Measure }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const words = useTaxWords();
  const nameOf = useBoxName();
  const line = form === 'it1' ? LINE[box.box] : undefined;
  const name = line === undefined ? (nameOf(form, box, list)) : t(`taxes.line.${line}`);
  useTitle(name);
  const parts = list.filter((b) => box.of.includes(b.box) && b.amountMinor !== 0);
  const rows = docs.filter((d) => d[measure] !== 0).map((d): Row => {
    const who = d.contact?.name ?? '';
    const title = who === '' ? d.description : who;
    return { key: d.id, ref: d.ref, title, meta: [title === d.description ? null : d.description, d.number, words.date(d.date)].filter(Boolean).join(' · '), minor: signed(d, measure) };
  });
  return (
    <div className="tx-behind">
      <Total name={t('taxes.behind.of', { box: box.box, month: words.month(m.month) })} minor={box.amountMinor} />
      {isBalance(form, box) ? (
        <List label={name}>
          {parts.map((b) => {
            const to = taxHref(ws, `detras/${b.box === '29' && form === 'it1' ? 'saldo' : `${form}-${b.box}`}`, m.month);
            return <ListItem key={b.box} title={nameOf(form, b, list)} meta={t('taxes.box', { box: b.box })} wrap trailing={<AmountText minor={b.amountMinor} currency={currency} neutral />} chevron href={hrefOf(to)} onOpen={() => go(to)} />;
          })}
        </List>
      ) : (
        <Rows rows={rows} label={name} />
      )}
    </div>
  );
}

function Total({ name, minor }: { name: string; minor: Minor }) {
  const currency = useCurrency();
  return (
    <header className="tx-behind__sum">
      <AmountText minor={minor} currency={currency} size="l" neutral />
      <p>{name}</p>
    </header>
  );
}

function Rows({ rows, label }: { rows: readonly Row[]; label: string }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const [shown, setShown] = useState(PAGE);
  if (rows.length === 0) return <EmptyState variant="no-results" message={t('taxes.behind.none')} />;
  return (
    <>
      <List label={label}>
        {rows.slice(0, shown).map((r) => (
          <ListItem key={r.key} className="tx-row" title={r.title} meta={r.meta} trailing={<AmountText minor={r.minor} currency={currency} neutral />} href={hrefOf(hrefFor(r.ref, ws))} onOpen={() => go(hrefFor(r.ref, ws))} />
        ))}
      </List>
      {rows.length <= shown ? null : <Button variant="ghost" onClick={() => setShown(shown + PAGE)}>{t('taxes.more.rows', { n: rows.length - shown })}</Button>}
    </>
  );
}

function Withheld({ m, side }: { m: FiscalMonth; side: 'made' | 'suffered' }) {
  const t = useT();
  const words = useTaxWords();
  const { vat, isr, vatMinor, isrMinor } = m.withheld[side];
  useTitle(t(withheldLabel(side, m.withheld[side])));
  const rows = (list: typeof vat, name: string) => list.map((l, i): Row => ({ key: `${name}${l.ref.id}${i}`, ref: l.ref, title: l.contact?.name ?? l.description, meta: [l.contact === null ? null : l.description, words.date(l.date)].filter(Boolean).join(' · '), minor: l.amountMinor }));
  return (
    <div className="tx-behind">
      {([['vat', vat, vatMinor], ['isr', isr, isrMinor]] as const).map(([name, list, minor]) =>
        list.length === 0 ? null : (
          <section key={name} className="tx-part">
            <Total name={t(`taxes.withheld.${name}.full`)} minor={minor} />
            <Rows rows={rows(list, name)} label={t(`taxes.withheld.${name}.full`)} />
          </section>
        ),
      )}
    </div>
  );
}

/** El saldo a favor con el que se empezó el mes: de dónde sale y dónde se corrige. */
function Carried({ m }: { m: FiscalMonth }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const { carried } = m.vat;
  useTitle(t('taxes.line.carried'));
  return (
    <div className="tx-behind">
      <Total name={t(`taxes.carried.${carried.from}`, { month: carried.month === null ? '' : words.month(carried.month) })} minor={carried.amountMinor} />
      {carried.confirmed ? null : <p>{t('taxes.carried.check')}</p>}
      <SheetSave>
        <Button variant="primary" size="lg" fullWidth onClick={() => go(resolveTo('workspace', 'ajustes/impuestos', ws))}>{t('taxes.carried.fix')}</Button>
      </SheetSave>
    </div>
  );
}
