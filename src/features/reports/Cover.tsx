// Las portadas del estante. Se distinguen sin leer: de cuándo es, en grande y con el color de lo que abarca; qué es, por
// el dibujo (dos barras si resume, renglones si lista movimientos); y si ya se entregó, por su marca.
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import { Check } from 'lucide-react';
import { useSpaceClock, useWorkspaceId } from '../../app/data/hooks';
import { toIsoDate, type IssuedPaper } from '../../core';
import { useT } from '../../i18n';
import { formatDate, formatDayMonth } from '../../i18n/format';
import { AmountText, tintVars, type Tint } from '../../ui';
import { coverRecipe, filterLines, whenOf, type Paper, type Span } from './model';
import { isEmptyReport } from './ReportPaper';
import { useDelivery, useReportDoc } from './useReport';

/** El color dice cuánto abarca. Nunca el del aviso ni el del error. */
const TINT: Record<Span, Tint> = { month: 1, quarter: 4, year: 3, other: 8 };

export function useWhen(paper: Paper) {
  const t = useT();
  const clock = useSpaceClock();
  const when = whenOf(paper.config.period, clock) ?? { span: 'other' as const, big: t('ui.period.all'), small: '' };
  return { ...when, style: tintVars(TINT[when.span]) };
}

export function Given({ paper, short = false }: { paper: IssuedPaper; short?: boolean }) {
  const t = useT('reports');
  const day = toIsoDate(new Date(paper.issuedAt));
  return (
    <span className="rep-given" title={paper.display}>
      <Check aria-hidden="true" />
      {t('given', { date: short ? formatDayMonth(day) : formatDate(day) })}
    </span>
  );
}

export function Cover({ paper, to, children }: { paper: Paper; to: string; children?: ReactNode }) {
  const t = useT();
  const ws = useWorkspaceId();
  const doc = useReportDoc(ws, coverRecipe(paper.recipe)).data;
  const { delivered } = useDelivery(doc, paper.view?.name);
  const when = useWhen(paper);
  const { form } = paper.config;
  return (
    <li className="rep-cover" data-form={form} style={when.style}>
      <p className="rep-cover__when" data-long={when.big.length > 4 || undefined}>
        <strong>{when.big}</strong> <span>{when.small}</span>
      </p>
      {delivered === undefined ? null : <Given paper={delivered} short />}
      <div className="rep-cover__body">
        <div>
          <Link to={to} className="rep-cover__name" viewTransition>
            {paper.view?.name ?? t(`reports.form.${form}`)}
          </Link>
          {/* Con algo fuera se dice aquí: es lo que distingue a dos del mismo mes. */}
          {doc === undefined || filterLines(doc.meta.filterDescription).length === 0 ? null : <p className="rep-cover__only">{filterLines(doc.meta.filterDescription).join(' · ')}</p>}
        </div>
        {doc === undefined ? null : isEmptyReport(doc) ? (
          // Dos ceros no dicen nada: es una hoja en blanco.
          <p className="rep-lines">{t('reports.doc.empty')}</p>
        ) : form === 'detailed' ? (
          <p className="rep-lines">
            {t('reports.list.moves', { n: doc.totals.count })}
          </p>
        ) : (
          <Sides inMinor={doc.totals.inMinor} outMinor={doc.totals.outMinor} currency={doc.meta.currency} />
        )}
      </div>
      {children}
    </li>
  );
}

function Sides({ inMinor, outMinor, currency }: { inMinor: number; outMinor: number; currency: Parameters<typeof AmountText>[0]['currency'] }) {
  const t = useT();
  const top = Math.max(inMinor, outMinor, 1);
  return (
    <dl className="rep-sides">
      {([['in', inMinor], ['out', outMinor]] as const).map(([side, minor]) => (
        <div key={side} data-side={side} style={{ '--part': minor / top } as CSSProperties}>
          <dt>{t(`ui.chart.${side}`)}</dt>
          <dd>
            <AmountText minor={minor} currency={currency} symbol={false} size="table" neutral />
          </dd>
        </div>
      ))}
    </dl>
  );
}
