// «Claude está editando · Parar»: mientras una IA puede cambiar el libro, se ve en todas las pantallas y se corta de un toque.
import { useT } from '../../i18n';
import { Button } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { errorToast } from '../data/errorMessage';
import { useOptionalWorkspaceId, usePushToast } from '../data/hooks';
import { hrefOf } from '../registry/links';
import { useEditing } from './connections';
import { ProgramMark } from './ProgramMark';
import { didPath } from './Waiting';
import './proposals.css';

export function EditingStrip() {
  const t = useT('assistant');
  const tAll = useT();
  const cuadra = useCuadra();
  const toast = usePushToast();
  const ws = useOptionalWorkspaceId();
  const editing = useEditing();
  if (editing.length === 0) return null;
  const stop = (id: string, name: string) =>
    cuadra.connections.stopEditing(id).then(
      () => toast({ message: 'assistant.editing.stopped', params: { name } }),
      (error: unknown) => toast(errorToast(error, tAll)),
    );
  return (
    <aside className="prop-strips" aria-label={t('did')}>
      {editing.map(({ connection: c, left }) => (
        <div key={c.id} className="prop-strip">
          <ProgramMark program={c.program} state="on" size="2rem" />
          <p className="prop-strip__text">
            <strong>{t('editing', { name: c.name })}</strong>
            {left === null ? null : <span className="num">{t('editing.left', { n: left })}</span>}
          </p>
          {ws === undefined || !c.spaces.includes(ws) ? null : (
            <a className="ui-btn ui-btn--ghost prop-strip__did" href={hrefOf(didPath(ws, c.id))}>
              <span className="ui-btn__label">{t('did')}</span>
            </a>
          )}
          <Button variant="filled" onClick={() => void stop(c.id, c.name)} aria-label={t('editing.stopIt', { name: c.name })}>
            {t('editing.stop')}
          </Button>
        </div>
      ))}
    </aside>
  );
}
