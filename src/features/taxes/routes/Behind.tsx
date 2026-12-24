// /e/:ws/impuestos/detras/:figure (hoja): lo que suma una cifra. Cada línea abre su movimiento.
import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefFor, hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import type { EntityRef, FiscalDocument, FiscalMonth, Ir17Sheet, Minor, SheetBox } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, EmptyState, List, ListItem, SheetSave, Skeleton } from '../../../ui';
import { Failed } from '../components/bits';
import { taxDefs, taxHref, useFiscalMonth, useTax } from '../data';
import { cited, dots, isBalance, isPaidBox, it1Box, it1Ids, it1Measure, signed, withheldLabel, without, type Measure } from '../model';
import { useBoxName, useTaxWords } from '../words';
import '../taxes.css';

const PAGE = 60;
/** Las casillas de la portada se llaman aquí como allí. */
const LINE: Record<string, string> = { '21': 'charged', '25': 'advanced', '30': 'withheld', '60': 'made' };

interface Row {
  key: string;
  /** Qué abre: un movimiento o, lo anotado a mano, su hoja. */
  to: { movement: EntityRef } | { path: string };
  title: string;
  meta: string;
  /** null: de ese comprobante no se sabe cuánto va en la casilla. */
  minor: Minor | null;
  /** Bajo la cifra, donde no la corta una segunda línea larga. */
  note?: string;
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
    if (found === undefined) return <Gone />;
    const line = ir17.data?.lines.find((l) => found.from === 'entries' && String(l.box) === box);
    return <Box form="ir17" box={found} list={boxes} m={m.data} docs={cited(docs.data, new Set(found.ids))} measure="isrWithheldMinor" {...(line === undefined ? {} : { line })} />;
  }
  const { sheet } = m.data.vat;
  const list = box.startsWith('A') ? sheet.annex : sheet.boxes;
  const found = it1Box(sheet, box);
  if (found === undefined) return <Gone />;
  const ids = it1Ids(sheet, box);
  return <Box form="it1" box={found} list={list} m={m.data} docs={cited(docs.data, ids)} measure={it1Measure(box)} card={ids.has(`card:${m.data.month}`)} />;
}

function Gone() {
  const t = useT();
  return <EmptyState variant="no-results" message={t('taxes.behind.gone')} />;
}

function useTitle(title: string) {
  const { setTitle } = useSheet();
  useEffect(() => setTitle(title), [setTitle, title]);
}

function Box({ form, box, list, m, docs, measure, line, card = false }: { form: 'it1' | 'ir17'; box: SheetBox; list: readonly SheetBox[]; m: FiscalMonth; docs: readonly FiscalDocument[]; measure: Measure; /** Un concepto del IR-17: en la casilla va su monto imponible. */ line?: Ir17Sheet['lines'][number]; /** Lleva lo que retuvo la tarjeta, que no es de ningún movimiento. */ card?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const words = useTaxWords();
  const nameOf = useBoxName();
  const known = form === 'it1' ? LINE[box.box] : undefined;
  const name = known === undefined ? (nameOf(form, box, list)) : t(`taxes.line.${known}`);
  useTitle(name);
  const parts = list.filter((b) => box.of.includes(b.box) && b.amountMinor !== 0);
  const rows = docs.filter((d) => d[measure] !== 0).map((d): Row => {
    const who = d.contact?.name ?? '';
    const title = who === '' ? d.description : who;
    // El monto imponible de cada uno, cuando la tasa lo confirma: un pago a medias no lleva el del comprobante entero.
    const base = line?.rateBp != null && Math.abs(Math.round((d.baseMinor * line.rateBp) / 10_000) - d.isrWithheldMinor) <= 1 ? t('taxes.behind.on', { amount: words.money(d.baseMinor) }) : null;
    return { key: d.id, to: { movement: d.ref }, title, meta: dots([who === '' ? null : without(d.description, who), d.number, words.date(d.date)]), minor: signed(d, measure), ...(base === null ? {} : { note: base }) };
  });
  if (card && m.cardWithheldMinor !== null && m.cardWithheldMinor !== 0) rows.push({ key: 'card', to: { path: taxHref(ws, 'tarjeta', m.month) }, title: t('taxes.card.title'), meta: t('taxes.card.noted'), minor: m.cardWithheldMinor });
  // La hoja calcula sobre el total y cada comprobante por su lado: lo que sobra o falta, en su línea.
  const off = box.amountMinor - rows.reduce((n, r) => n + (r.minor ?? 0), 0);
  const rounding = rows.length > 0 && Math.abs(off) <= rows.length ? off : 0;
  // En una columna del pagado puede ir solo parte del ITBIS de un comprobante (al costo, en proporcionalidad): entonces
  // no se le pone cifra a cada uno, que no sumarían la casilla.
  const split = form === 'it1' && isPaidBox(box.box) && rounding !== off;
  const listed = split ? rows.map((r): Row => ({ ...r, note: t('taxes.behind.vat', { amount: words.money(r.minor ?? 0) }), minor: null })) : rows;
  const isBase = line !== undefined;
  return (
    <div className="tx-behind">
      <Total name={t(isBase ? 'taxes.behind.base' : 'taxes.behind.of', { box: box.box, month: words.month(m.month) })} minor={line?.baseMinor ?? box.amountMinor}>
        {!isBase ? null : <p className="num">{line.rateBp === null ? t('taxes.ir17.withheldOn', { amount: words.money(line.withheldMinor) }) : t('taxes.ir17.taxOn', { amount: words.money(line.taxMinor) })}</p>}
        {!split ? null : <p>{t('taxes.behind.split')}</p>}
      </Total>
      {isBalance(form, box) ? (
        <List label={name}>
          {parts.map((b) => {
            const to = taxHref(ws, `detras/${b.box === '29' && form === 'it1' ? 'saldo' : `${form}-${b.box}`}`, m.month);
            const meta = t(form === 'ir17' && b.from === 'entries' ? 'taxes.ir17.taxOfBox' : 'taxes.box', { box: b.box });
            return <ListItem key={b.box} title={nameOf(form, b, list)} meta={meta} wrap trailing={<AmountText minor={b.amountMinor} currency={currency} neutral />} chevron href={hrefOf(to)} onOpen={() => go(to)} />;
          })}
        </List>
      ) : (
        <Rows rows={listed} label={isBase ? t('taxes.behind.held') : name} rounding={split ? 0 : rounding} heading={isBase} />
      )}
    </div>
  );
}

function Total({ name, minor, children }: { name: string; minor: Minor; children?: ReactNode }) {
  const currency = useCurrency();
  return (
    <header className="tx-behind__sum">
      <AmountText minor={minor} currency={currency} size="l" neutral />
      <p>{name}</p>
      {children}
    </header>
  );
}

function Rows({ rows, label, rounding = 0, heading = false }: { rows: readonly Row[]; label: string; rounding?: Minor; /** El nombre de la lista se ve: sus cifras no son la de arriba. */ heading?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const [shown, setShown] = useState(PAGE);
  if (rows.length === 0) return <EmptyState variant="no-results" message={t('taxes.behind.none')} />;
  return (
    <>
      {heading ? <h3 className="tx-behind__of">{label}</h3> : null}
      <List label={label}>
        {rows.slice(0, shown).map((r) => {
          const to = 'path' in r.to ? r.to.path : hrefFor(r.to.movement, ws);
          return <ListItem key={r.key} className="tx-row" title={r.title} meta={r.meta} {...(r.minor === null ? {} : { trailing: <AmountText minor={r.minor} currency={currency} neutral /> })} {...(r.note === undefined ? {} : { trailingMeta: r.note })} href={hrefOf(to)} onOpen={() => go(to)} />;
        })}
        {rounding === 0 || rows.length > shown ? null : <ListItem className="tx-row" title={t('fiscal.bridge.rounding')} trailing={<AmountText minor={rounding} currency={currency} neutral notation="sign" />} />}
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
  const rows = (list: typeof vat, name: string) => list.map((l, i): Row => ({ key: `${name}${l.ref.id}${i}`, to: { movement: l.ref }, title: l.contact?.name ?? l.description, meta: dots([l.contact === null ? null : without(l.description, l.contact.name), words.date(l.date)]), minor: l.amountMinor }));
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
        {carried.from === 'filed' && carried.month !== null ? (
          // Sale de lo que se declaró: se corrige donde se anotó.
          <Button variant="primary" size="lg" fullWidth onClick={() => go(taxHref(ws, 'presentado/it1', m.month, { de: carried.month! }))}>{t('taxes.carried.see', { month: words.month(carried.month) })}</Button>
        ) : (
          <Button variant="primary" size="lg" fullWidth onClick={() => go(resolveTo('workspace', 'ajustes/impuestos', ws))}>{t('taxes.carried.fix')}</Button>
        )}
      </SheetSave>
    </div>
  );
}
