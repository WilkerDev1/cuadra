// /e/:wsId/captura?cuenta=&tipo= — «Anotar varios», a pantalla completa. Lo que quede a medias se retoma al volver.
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useProposed } from '../../../app/proposals/useProposed';
import type { CaptureSheetDraft } from '../../../core';
import { Many } from '../batch/Many';
import { LoadError, Loading, NoAccounts } from '../components/States';
import { useDrafts } from '../components/useDraft';
import { parseEntryParams, pickAccount } from '../logic/entry';
import { clearInbox, useInbox } from '../logic/inbox';
import '../capture.css';

export function Component() {
  const ws = useWorkspaceId();
  const [search] = useSearchParams();
  const params = parseEntryParams(search);
  const accounts = useAccounts();
  const fields = useFields();
  const incoming = useInbox(ws, 'review');
  const drafts = useDrafts(ws);
  const keep = drafts?.keep;
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws));
  const { pending, proposed } = useProposed();
  const [first] = useState(() => ({ old: true }));
  const onDraft = useCallback(
    (d: CaptureSheetDraft | undefined) => {
      keep?.('sheet', d);
      // Lo de las dos pantallas de antes ya está en la hoja.
      if (first.old) {
        first.old = false;
        keep?.('grid', undefined);
        keep?.('keypad', undefined);
      }
    },
    [keep, first],
  );
  if (accounts.isPending || fields.isPending || defaults.isPending || drafts === null || pending) return <Loading />;
  if (accounts.isError) return <LoadError error={accounts.error} onRetry={() => void accounts.refetch()} />;
  if (fields.isError) return <LoadError error={fields.error} onRetry={() => void fields.refetch()} />;
  const accountId = pickAccount(accounts.data, [params.accountId, defaults.data?.accountIds[0]]);
  if (accountId === null) return <NoAccounts />;
  return <Many key={ws} drafts={drafts.found} accountId={accountId} kind={params.kind ?? 'expense'} incoming={incoming} asked={proposed} onRead={clearInbox} onDraft={onDraft} flush={drafts.flush} />;
}
