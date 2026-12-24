import { thingMark } from '../../../app/registry/marks';
import { PersonMark, TintMark } from '../../../ui';

/** De quién es: su inicial. Una deuda que no es de nadie lleva el distintivo de las deudas. */
export function WhoMark({ contactId, name }: { contactId: string | null; name: string }) {
  return contactId === null ? <TintMark soft {...thingMark('debt')} /> : <PersonMark id={contactId} name={name} />;
}
