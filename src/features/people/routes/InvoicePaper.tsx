// El papel de un documento a su tamaño, para leerlo entero o sacarlo de la app.
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import { useT } from '../../../i18n';
import { Banner, IconButton, PageHeader, Skeleton } from '../../../ui';
import { PaperActions } from '../components/PaperActions';
import { invoicePaper, invoiceTitle } from '../paper/invoicePaper';
import { usePaperWords, usePlace, useScreenPaperWords } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const { go } = usePlace();
  const money = useMoneyFormat();
  const words = usePaperWords();
  const seen = useScreenPaperWords();
  const { invoiceId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.invoiceDocument(useWorkspaceId(), invoiceId));
  const paper = useMemo(() => (q.data === undefined ? null : invoicePaper(q.data, words)), [q.data, words]);
  const onScreen = useMemo(() => (q.data === undefined ? null : invoicePaper(q.data, seen)), [q.data, seen]);
  const back = <IconButton className="ppl-back" icon={ArrowLeft} label={t('invoices.back')} onClick={() => go(`facturas/${invoiceId}`)} />;
  if (q.isError) return <div className="ppl-doc"><PageHeader lead={back} title={t('invoices.one')} /><Banner tone="info">{t('contacts.gone')}</Banner></div>;
  if (q.data === undefined || paper === null || onScreen === null) return <div className="ppl-doc"><PageHeader lead={back} title={t('invoices.one')} /><Skeleton rows={8} /></div>;
  const title = invoiceTitle(q.data, t);
  return (
    <div className="ppl-doc">
      <PageHeader lead={back} title={title} actions={<PaperActions paper={paper} />} />
      <div className="ppl-doc__paper">
        <PaperView paper={onScreen} label={t('invoices.paper.says', { title, name: q.data.customer?.name ?? t('invoices.noCustomer'), amount: money(q.data.totals.totalMinor) })} />
      </div>
    </div>
  );
}
