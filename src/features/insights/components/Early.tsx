// El resumen de un libro que empieza: sin nada, el eje de los meses y a dónde ir; con hasta tres movimientos, los tres.
// Todavía no hay qué sumar ni con qué comparar.
import { FileDown, ReceiptText } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf, resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start } from '../../../app/registry/start';
import { useToday } from '../../../app/state/day';
import type { TransactionRow } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayHeader, formatMonthName } from '../../../i18n/format';
import { AmountText, LeafRows } from '../../../ui';

/** Los meses que llevaría el resumen lleno, solo con su eje. */
const MONTHS = 6;

function BlankBars() {
  const now = Number(useToday().slice(5, 7));
  return (
    <div className="ins-blank" aria-hidden="true">
      {Array.from({ length: MONTHS }, (_, i) => (
        <span key={i} className={i === MONTHS - 1 ? 'is-now' : undefined}>{formatMonthName(((now - MONTHS + i + 12) % 12) + 1).slice(0, 3)}</span>
      ))}
    </div>
  );
}

export function Early({ rows }: { rows: readonly TransactionRow[] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  if (rows.length === 0)
    return (
      <Start
        ask={t('insights.start')}
        said={t('insights.start.said')}
        lead={<BlankBars />}
        items={[
          { id: 'write', label: t('insights.start.write'), icon: ReceiptText, tint: 1, to: resolveTo('workspace', 'movimientos', ws) },
          { id: 'import', label: t('insights.start.import'), icon: FileDown, tint: 7, to: resolveTo('workspace', 'importar', ws) },
        ]}
      />
    );
  return (
    <section className="ins-first" aria-labelledby="ins-first">
      <h2 id="ins-first" className="t-title-lg">{t('insights.first.title')}</h2>
      <LeafRows
        label={t('insights.first.title')}
        blank={Math.max(0, 3 - rows.length)}
        rows={rows.map((r) => {
          const to = `${resolveTo('workspace', 'movimientos', ws)}/${r.id}`;
          return {
            id: r.id,
            title: r.description.trim() === '' ? t(`ui.kind.${r.kind}`) : r.description,
            meta: formatDayHeader(r.date, today),
            amount: <AmountText minor={r.amountMinor} kind={r.kind} currency={currency} />,
            href: hrefOf(to),
            onOpen: () => go(to),
          };
        })}
      />
    </section>
  );
}
