// La cabecera de Facturas: lo que falta por cobrar, lo ya cobrado y, en medio, cuánto lleva esperando cada papel contra lo que
// la gente suele tardar. Tocar una cifra filtra.
import { useCurrency } from '../../../app/data/hooks';
import type { InvoiceOutlook } from '../../../core';
import { useT } from '../../../i18n';
import { SumBand, SumBands, type SumPart } from '../../../ui';
import { waitLine, type InvoiceView } from '../logic/invoices';
import { usePlace } from '../use';
import { PaperMark } from './PaperMark';

/** Las que caben en un tramo; las demás se cuentan. */
const STACK = 3;

export function InvoiceHead({ outlook, view = 'all', onView }: { outlook: InvoiceOutlook; view?: InvoiceView; onView?: (next: InvoiceView) => void }) {
  const t = useT();
  const currency = useCurrency();
  const { paid } = outlook;
  // Otra vez lo mismo, lo quita.
  const press = onView === undefined ? undefined : (next: InvoiceView) => onView(view === next ? 'all' : next);
  const parts: SumPart[] = [
    { id: 'overdue', label: t('invoices.part.overdue'), minor: outlook.overdueMinor, tone: 'late' as const, pieces: [] },
    { id: 'onTime', label: t('invoices.part.onTime'), minor: outlook.onTimeMinor, tone: 'now' as const, pieces: [] },
  ].filter((p) => p.minor > 0);
  return (
    <SumBands {...(outlook.waiting.length + paid.days.length === 0 ? {} : { drawing: <WaitLine outlook={outlook} view={view} /> })}>
      <SumBand
        label={t('invoices.pending')} way="in" minor={outlook.pendingMinor} currency={currency} parts={parts}
        pressed={view === 'waiting' ? 'all' : view === 'overdue' || view === 'onTime' ? view : null}
        {...(press === undefined ? {} : { onPress: (part: string) => press(part === 'all' ? 'waiting' : (part as InvoiceView)) })}
      />
      {paid.count === 0 ? null : (
        <SumBand
          label={t('invoices.paidYear')} swatch={<i className="ppl-wait__swatch" data-is="paid" aria-hidden="true" />} minor={paid.totalMinor} currency={currency} parts={[]}
          {...(paid.typicalDays === null ? {} : { note: <span className="ppl-wait__usual"><i className="ppl-wait__swatch" data-is="usual" aria-hidden="true" />{t('invoices.typical', { n: paid.typicalDays })}</span> })}
          pressed={view === 'paid' ? 'all' : null}
          {...(press === undefined ? {} : { onPress: () => press('paid') })}
        />
      )}
    </SumBands>
  );
}

/** De izquierda a derecha, los días desde que se dio. Arriba, las hojas que esperan; colgando, las que se cobraron a esos días. */
function WaitLine({ outlook, view }: { outlook: InvoiceOutlook; view: InvoiceView }) {
  const t = useT();
  const { go } = usePlace();
  const { bins, typical } = waitLine(outlook);
  const most = Math.max(1, ...bins.map((b) => b.paid));
  const off = (overdue: boolean) => (view === 'paid' || (view === 'overdue' && !overdue) || (view === 'onTime' && overdue) ? true : undefined);
  return (
    <div className="ppl-wait" data-dim={view === 'paid' || undefined}>
      {bins.map((b, i) => (
        <div key={b.from} className="ppl-wait__bin" data-typical={i === typical || undefined}>
          <div className="ppl-wait__stack">
            {b.waiting.slice(0, STACK).map((w) => (
              <span key={w.id} data-off={off(w.overdue)} title={`${w.contact?.name ?? t('invoices.noCustomer')}, ${t('invoices.waiting', { n: w.days })}`} onClick={() => go(`facturas/${w.id}`)}>
                <PaperMark contact={w.contact} state={w.overdue ? 'overdue' : 'open'} kind="invoice" />
              </span>
            ))}
            {b.waiting.length > STACK ? <small>+{b.waiting.length - STACK}</small> : null}
          </div>
          <div className="ppl-wait__paid">{b.paid === 0 ? null : <i title={t('invoices.axis.paid', { n: b.paid })} style={{ blockSize: `${Math.max(25, (b.paid / most) * 100)}%` }} />}</div>
          {i % 3 !== 0 ? null : <span className="ppl-wait__day">{i === 0 ? t('invoices.axis.start') : t('invoices.axis', { n: b.from })}</span>}
        </div>
      ))}
    </div>
  );
}
