import type { InvoiceKind, InvoiceState } from '../../../core';
import { Check } from 'lucide-react';
import { PersonMark } from '../../../ui';

/** Una hoja en pequeño, con la cara de para quién es: su borde dice en qué está. Decora: el estado va escrito al lado. */
export function PaperMark({ contact, state, kind }: { contact: { id: string; name: string } | null; state: InvoiceState; kind: InvoiceKind }) {
  return (
    <span className="ppl-paper" data-state={state} data-kind={kind} aria-hidden="true">
      {contact === null ? <span className="ppl-paper__blank" /> : <PersonMark id={contact.id} name={contact.name} />}
      {state === 'paid' || state === 'accepted' ? <Check className="ppl-paper__ok" /> : null}
    </span>
  );
}
