// La cifra que contesta, y las otras dos al lado para cambiar de pregunta. Al entrar en una parte dice por dónde se va, y
// se vuelve de un toque. Debajo, cuánto cambió y quién lo movió.
import { Fragment } from 'react';
import { ArrowUpRight, ChevronLeft } from 'lucide-react';
import type { Field } from '../../../core';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { periodText } from '../../../app/data/period';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatShortDate, getLocale } from '../../../i18n/format';
import { AmountText, IconButton, MoneyNotes } from '../../../ui';
import type { Answer } from '../data';
import { mover, type Part } from '../model/look';
import { measureOf } from '../model/series';
import type { Measure } from '../model/state';

export interface FigureProps {
  answer: Answer;
  measure: Measure;
  parts: readonly Part[];
  fields: readonly Field[];
  today: string;
  /** Cómo se llama cada paso del camino. */
  names: readonly string[];
  onMeasure: (m: Measure) => void;
  /** Volver antes del paso `i`. */
  onBack: (i: number) => void;
  onEnter: (part: Part) => void;
  nameOf: (part: Part) => string;
}

const SIDES = ['in', 'out', 'net'] as const;

export function Figure({ answer, measure, parts, fields, today, names, onMeasure, onBack, onEnter, nameOf }: FigureProps) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const value = measureOf(answer.flows, measure);
  const label = t(`insights.measure.${measure}`);
  const dates = periodText(answer.counted.from, answer.counted.to, today);
  const last = answer.state.path.at(-1);
  const card = last === undefined || last.key === null ? null : last.groupBy.by === 'account' ? hrefFor({ type: 'account', id: last.key }, ws) : last.groupBy.by === 'field' && fields.find((f) => f.id === (last.groupBy as { fieldId: string }).fieldId)?.role === 'contact' ? hrefFor({ type: 'contact', id: last.key }, ws) : null;
  const later = measure === 'count' ? 0 : measureOf({ ...answer.later, netMinor: answer.later.inMinor - answer.later.outMinor, count: 0 }, measure);
  return (
    <section className="ins-figure" aria-labelledby="ins-figure">
      {names.length === 0 ? (
        <h2 id="ins-figure" className="ins-figure__label">{label}<span>{dates}</span></h2>
      ) : (
        <div className="ins-trail">
          <IconButton icon={ChevronLeft} label={t('insights.back')} onClick={() => onBack(names.length - 1)} />
          <div className="ins-trail__where">
            <nav aria-label={t('insights.trail')}>
              {[label, ...names.slice(0, -1)].map((name, i) => (
                <Fragment key={i}>
                  {i === 0 ? null : <i aria-hidden="true">/</i>}
                  <button type="button" onClick={() => onBack(i)}>{name}</button>
                </Fragment>
              ))}
              <span>{dates}</span>
            </nav>
            <h2 id="ins-figure">{names.at(-1)}</h2>
          </div>
          {card === null ? null : (
            <a className="ins-trail__card" href={hrefOf(card)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(card); }}>
              <span>{t('insights.card')}</span><ArrowUpRight aria-hidden="true" />
            </a>
          )}
        </div>
      )}
      <div className="ins-figure__value">
        {measure === 'count' ? <span className="ui-amount ui-amount--hero num">{new Intl.NumberFormat(getLocale()).format(value)}</span> : <AmountText minor={value} currency={currency} size="hero" animate neutral={measure !== 'net' || value >= 0} />}
      </div>
      {names.length > 0 ? null : (
        <div className="ins-figure__others" role="group" aria-label={t('insights.others')}>
          {SIDES.filter((m) => m !== measure).map((m) => (
            <button key={m} type="button" onClick={() => onMeasure(m)}>
              <small>{t(`insights.measure.${m}`)}</small>
              <AmountText minor={measureOf(answer.flows, m)} currency={currency} symbol={false} neutral animate />
            </button>
          ))}
        </div>
      )}
      <Change answer={answer} measure={measure} value={value} parts={parts} today={today} onEnter={onEnter} nameOf={nameOf} />
      {later === 0 ? null : <MoneyNotes todayMinor={value} scheduledMinor={later} currency={currency} className="ins-figure__later" />}
    </section>
  );
}

/** «33,865.00 más que al 24 nov, sobre todo Regalos y donaciones». */
function Change({ answer, measure, value, parts, today, onEnter, nameOf }: Pick<FigureProps, 'answer' | 'measure' | 'parts' | 'today' | 'onEnter' | 'nameOf'> & { value: number }) {
  const t = useT();
  const money = useMoneyFormat();
  const { before } = answer;
  if (before === null || before.flows.count === 0) return null;
  const diff = value - measureOf(before.flows, measure);
  const when = answer.open ? t('insights.cmp.at', { day: formatShortDate(before.span.to, today) }) : periodText(before.span.from, before.span.to, today);
  if (diff === 0) return <p className="ins-figure__change">{t('insights.cmp.same', { when })}</p>;
  const amount = measure === 'count' ? new Intl.NumberFormat(getLocale()).format(Math.abs(diff)) : money(Math.abs(diff));
  const by = mover(parts, diff);
  return (
    <p className="ins-figure__change">
      <strong className="num">{amount}</strong> {t(diff > 0 ? 'insights.cmp.more' : 'insights.cmp.less', { when })}
      {by === null || parts.length < 2 ? null : <>, {t('insights.cmp.mainly')} <button type="button" onClick={() => onEnter(by)}>{nameOf(by)}</button></>}
    </p>
  );
}
