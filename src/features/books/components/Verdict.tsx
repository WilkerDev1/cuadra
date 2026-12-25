import { Link, useSearchParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { Stamp } from '../../../ui';
import { bookHref } from '../open';

/** El sello del libro. Lo prueba la balanza, y a ella lleva. */
export function Seal({ here = false }: { /** Ya se está en la balanza. */ here?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const [search] = useSearchParams();
  const inside = (
    <>
      <Stamp size="1.75rem" label="" />
      {t('books.verdict.yes')}
    </>
  );
  return here ? <p className="lb-seal">{inside}</p> : <Link className="lb-seal" to={bookHref(ws, 'trial', search)} viewTransition>{inside}</Link>;
}
