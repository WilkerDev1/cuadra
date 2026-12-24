// IT-1 e IR-17: no llevan archivo. Las casillas con su número, para copiarlas en la Oficina Virtual. Cada una enseña lo
// que va escrito en ella, y solo las que se escriben a mano tienen botón de copiar.
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { FiscalMonth, Ir17Sheet, Minor, SheetBox } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Disclosure, Skeleton } from '../../../ui';
import { taxDefs, taxHref, useTax } from '../data';
import { boxText, from607, ir17Filled, it1Count, it1Filled, it1Parts, type Filled, type PartRow, type SheetPart } from '../model';
import { useBoxName, useTaxWords } from '../words';
import { CopyButton, Failed } from './bits';

export function Boxes({ form, m }: { form: 'it1' | 'ir17'; m: FiscalMonth }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const go = useGo();
  const [all, setAll] = useState(false);
  const q = useTax(taxDefs.ir17(ws, m.month), form === 'ir17');
  if (form === 'ir17' && q.isError) return <Failed retry={() => void q.refetch()} />;
  if (form === 'ir17' && q.data === undefined) return <Skeleton rows={5} />;
  if (form === 'ir17' && q.data === null) return <p className="tx-doc__none">{t('taxes.ir17.unknown')}</p>;
  const sheet = q.data;
  const parts = form === 'it1' ? it1Parts(m.vat.sheet, all) : [];
  const ir17 = sheet == null ? [] : ir17Rows(sheet, all);
  const empty = form === 'it1' ? parts.length === 0 : ir17.length === 0;
  const differs = (sheet?.checks ?? []).flatMap((c) => (c.code === 'withheld_differs' ? [c] : []));
  const card = form === 'it1' && (m.vat.sheet.annex.find((b) => b.box === 'A14')?.amountMinor ?? 0) > 0;
  return (
    <>
      {differs.map((c) => <Banner key={c.box} tone="warn">{t('taxes.ir17.differs', { box: c.box, tax: words.money(c.taxMinor), withheld: words.money(c.withheldMinor) })}</Banner>)}
      {form === 'it1' ? <Checks m={m} /> : null}
      {empty ? (
        form === 'ir17' ? <p className="tx-doc__none">{t('taxes.none.ir17', { month: words.month(m.month) })}</p> : null
      ) : (
        <p className="tx-how">{t(`taxes.boxes.how.${form}`)}</p>
      )}
      {parts.map((p) => <It1Part key={p.id} part={p} m={m} />)}
      {form === 'ir17' && sheet != null && ir17.length > 0 ? <Ir17Boxes sheet={sheet} rows={ir17} month={m.month} /> : null}
      {card ? <Button variant="ghost" className="tx-all" onClick={() => go(taxHref(ws, 'tarjeta', m.month))}>{t('taxes.card.go')}</Button> : null}
      <Button variant="ghost" className="tx-all" onClick={() => setAll(!all)}>{t(all ? 'taxes.boxes.some' : 'taxes.boxes.all')}</Button>
    </>
  );
}

/** Una casilla: su número, cómo se llama, lo que va en ella y, si se escribe a mano, cómo copiarlo. */
function Box({ n, name, to, value, filled, copy, copyName, meta, total = false, children }: {
  n: string;
  name: string;
  /** Lo que hay detrás. null: no lleva nada. */
  to: string | null;
  value: ReactNode;
  filled: Filled;
  /** Lo que se pega. null: no hay nada que escribir. */
  copy: string | null;
  copyName?: string;
  meta?: string | null;
  total?: boolean;
  /** Las tres columnas del ITBIS pagado, en vez de una sola cifra. */
  children?: ReactNode;
}) {
  const t = useT();
  // La flecha va pegada a la última palabra: sola en su línea no dice nada.
  const cut = name.lastIndexOf(' ') + 1;
  return (
    <li className="tx-box" data-write={copy !== null || undefined} data-total={total || undefined}>
      <span className="tx-box__n num">{n}</span>
      {to === null ? (
        <span className="tx-box__name">{name}</span>
      ) : (
        <Link className="tx-box__name" to={to} viewTransition>
          {name.slice(0, cut)}
          <span className="tx-box__end">
            {name.slice(cut)}
            <ChevronRight aria-hidden="true" />
          </span>
        </Link>
      )}
      {children ?? (
        <>
          {value}
          {copy === null ? null : <CopyButton text={copy} name={copyName ?? name} />}
          {filled === 'hand' ? null : <span className="visually-hidden">{t(`taxes.boxes.${filled}`)}</span>}
        </>
      )}
      {meta == null ? null : <span className="tx-box__meta num">{meta}</span>}
    </li>
  );
}

const useAmount = () => {
  const currency = useCurrency();
  return (minor: Minor) => <AmountText minor={minor} currency={currency} neutral />;
};
const copyOf = (filled: Filled, minor: Minor): string | null => (filled === 'hand' && minor !== 0 ? boxText(minor) : null);

function It1Part({ part, m }: { part: SheetPart; m: FiscalMonth }) {
  const t = useT();
  const ws = useWorkspaceId();
  const nameOf = useBoxName();
  const amount = useAmount();
  const all = [...m.vat.sheet.annex, ...m.vat.sheet.boxes];
  const sent607 = from607(m.profile);
  const href = (box: string) => taxHref(ws, `detras/${box === '29' ? 'saldo' : `it1-${box}`}`, m.month);
  const words = useTaxWords();
  // Los centavos sumados a una base se dicen en su casilla: no hay nada que hacer con ellos.
  const rounded = new Map(m.vat.sheet.checks.flatMap((c) => (c.code === 'withheld_rounded' ? [[c.box, c.addedMinor] as const] : [])));
  const rows = part.rows.map((b) => ({ b, filled: it1Filled(b.box, sent607) }));
  const sent = rows.some((r) => r.filled === 'sent');
  const line = ({ b, filled }: { b: PartRow; filled: Filled }) => {
    const name = nameOf('it1', b, all);
    const count = filled === 'hand' && b.amountMinor !== 0 ? it1Count(b) : null;
    const added = rounded.get(b.box);
    const meta = added !== undefined ? t('taxes.boxes.rounded', { amount: words.money(added) }) : count === null ? null : t('taxes.boxes.count', { n: count });
    return <Box key={b.box} n={b.box} name={name} to={b.amountMinor === 0 ? null : href(b.box)} value={amount(b.amountMinor)} filled={filled} copy={copyOf(filled, b.amountMinor)} meta={meta} total={b.box === '68'} />;
  };
  return (
    <section className="tx-boxpart">
      <h3>{t(`taxes.part.${part.id}`)}</h3>
      {sent ? <p className="tx-note">{t(part.id === 'info' ? 'taxes.boxes.sent606' : 'taxes.boxes.sent607')}</p> : null}
      <ul className="tx-boxes">{part.id === 'paid' ? <Paid part={part} m={m} href={href} /> : rows.map(line)}</ul>
    </section>
  );
}

/** El ITBIS pagado: cada casilla, con lo que va en cada columna del formulario. La 54 es el coeficiente. */
function Paid({ part, m, href }: { part: SheetPart; m: FiscalMonth; href: (box: string) => string }) {
  const t = useT();
  const nameOf = useBoxName();
  const amount = useAmount();
  const sent607 = from607(m.profile);
  const boxes = [...new Set(part.rows.map((b) => b.box))];
  const coefficient = () => {
    if (part.coefficientBp === null) return null;
    const percent = boxText(part.coefficientBp);
    const name = t('taxes.box.coefficient');
    return <Box key="A54" n="A54" name={name} to={null} value={<span className="num tx-box__percent">{t('taxes.box.percent', { value: percent })}</span>} filled="hand" copy={percent} />;
  };
  const before = boxes.filter((n) => Number(n.slice(1)) < 54);
  const group = (box: string) => {
    const columns = part.rows.filter((b) => b.box === box);
    const filled = it1Filled(box, sent607);
    const name = nameOf('it1', columns[0]!, []);
    return (
      <Box key={box} n={box} name={name} to={columns.some((b) => b.amountMinor !== 0) ? href(box) : null} value={null} filled={filled} copy={null}>
        <ul className="tx-cols">
          {columns.map((b) => {
            const column = t(`taxes.column.${b.column!}`);
            const copy = copyOf(filled, b.amountMinor);
            return (
              <li key={b.column} data-write={copy !== null || undefined}>
                <span>{column}</span>
                {amount(b.amountMinor)}
                {copy === null ? null : <CopyButton text={copy} name={`${name}, ${column}`} />}
              </li>
            );
          })}
        </ul>
        {filled === 'hand' ? null : <span className="visually-hidden">{t(`taxes.boxes.${filled}`)}</span>}
      </Box>
    );
  };
  return (
    <>
      {before.map(group)}
      {coefficient()}
      {boxes.filter((n) => !before.includes(n)).map(group)}
    </>
  );
}

type Ir17Row = { b: SheetBox; line: Ir17Sheet['lines'][number] | null };
/** Los conceptos, con su monto imponible, y la liquidación. */
function ir17Rows(sheet: Ir17Sheet, all: boolean): Ir17Row[] {
  return sheet.boxes
    .map((b): Ir17Row => ({ b, line: b.from === 'entries' ? (sheet.lines.find((l) => String(l.box) === b.box) ?? null) : null }))
    .filter(({ b, line }) => all || b.amountMinor !== 0 || (line !== null && line.baseMinor !== 0));
}

function Ir17Boxes({ sheet, rows, month }: { sheet: Ir17Sheet; rows: readonly Ir17Row[]; month: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useTaxWords();
  const nameOf = useBoxName();
  const amount = useAmount();
  return (
    <ul className="tx-boxes">
      {rows.map(({ b, line }) => {
        const filled = ir17Filled(sheet.boxes, b);
        const name = nameOf('ir17', b, sheet.boxes);
        // En un concepto se escribe el monto imponible; el impuesto que sale, al lado, para comprobarlo.
        const minor = line?.baseMinor ?? b.amountMinor;
        const meta = line === null ? null : line.rateBp === null ? t('taxes.ir17.withheldOn', { amount: words.money(line.withheldMinor) }) : t('taxes.ir17.baseNote', { amount: words.money(line.taxMinor) });
        return (
          <Box key={b.box} n={b.box} name={name} to={minor === 0 && b.amountMinor === 0 ? null : taxHref(ws, `detras/ir17-${b.box}`, month)} value={amount(minor)} filled={filled} copy={copyOf(filled, minor)} meta={meta} {...(line === null ? {} : { copyName: t('taxes.box.base', { name }) })} />
        );
      })}
    </ul>
  );
}

/** Lo que la hoja no ve claro, cada cosa una vez. */
function Checks({ m }: { m: FiscalMonth }) {
  const t = useT();
  const seen = new Set(m.vat.sheet.checks.map((c) => c.code));
  seen.delete('withheld_rounded');
  // Sin casilla para una retención, la 60 no cuadra por eso: se dice solo la causa.
  if (seen.has('withholding_box_missing')) seen.delete('withheld_differs');
  return [...seen].map((code) => <Banner key={code} tone="warn">{t(`fiscal.check.${code}`)}</Banner>);
}

/** Por qué el ITBIS de aquí no es el que dicen los libros por fecha. */
export function Bridge({ m }: { m: FiscalMonth }) {
  const t = useT();
  const currency = useCurrency();
  const { bridge, byDateMinor, bySheetMinor } = m.vat;
  if (bridge.length === 0) return null;
  return (
    <section className="tx-doc tx-doc--more">
      <Disclosure label={t('taxes.bridge')}>
        <ul className="tx-boxes">
          <li><span className="tx-box__name">{t('taxes.bridge.book')}</span><AmountText minor={byDateMinor} currency={currency} neutral /></li>
          {bridge.map((s) => <li key={s.reason}><span className="tx-box__name">{t(`fiscal.bridge.${s.reason}`)}</span><AmountText minor={s.effectMinor} currency={currency} neutral notation="sign" /></li>)}
          <li data-total=""><span className="tx-box__name">{t('taxes.bridge.sheet')}</span><AmountText minor={bySheetMinor} currency={currency} neutral /></li>
        </ul>
      </Disclosure>
    </section>
  );
}
