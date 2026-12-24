// El mayor de una cuenta (`mayor/:accountId`): a donde lleva cualquier cifra de los libros.
import { useParams, useSearchParams } from 'react-router';
import { useAnalysisPeriod } from '../../../app/data/period';
import { Frame } from '../components/Frame';
import { LedgerPane } from '../components/LedgerPane';
import { readLedger } from '../open';

export function Component() {
  const { accountId = '' } = useParams();
  const [search] = useSearchParams();
  const { from, to } = useAnalysisPeriod();
  return (
    <Frame book="ledger">
      <LedgerPane view={{ ...readLedger(accountId, search), from, to }} />
    </Frame>
  );
}
