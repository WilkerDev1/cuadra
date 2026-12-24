// Lo que hay que decidir ahora, en tres filas: las primeras de Pendientes, iguales. Sin nada pendiente no está; si se vacía
// delante de la persona, se dice.
import { useRef } from 'react';
import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useAttentionLines, usePostable, type Pending } from '../../../app/data/useAttentionLines';
import { useKeepFocus } from '../../../app/state/useKeepFocus';
import { useT } from '../../../i18n';
import { DoneMark, List } from '../../../ui';
import { PendingRow } from '../components/PendingRow';
import { useSettling } from '../components/useSettling';
import '../home.css';

const SHOWN = 3;

export function Component() {
  const ws = useWorkspaceId();
  const { data } = useAttentionLines();
  // Una por espacio: al cambiar, la tarjeta sigue montada y no debe heredar lo que se vio en el otro.
  return data === undefined ? null : <Now key={ws} ws={ws} data={data} />;
}

function Now({ ws, data: { lines: now, later, waiting } }: { ws: string; data: Pending }) {
  const t = useT();
  const dates = usePostable();
  const { lines, done } = useSettling(now, later);
  const box = useKeepFocus<HTMLElement>();
  const had = useRef(false);
  if (lines.length > 0) had.current = true;
  if (!had.current) return null;
  return (
    <section ref={box} className="pend" aria-labelledby="pend-h">
      <div className="pend__head">
        {/* El nombre va entero en un solo texto: partido entre piezas, el lector mete un espacio antes de la coma. */}
        <h2 id="pend-h" className="t-title-lg">
          {waiting === 0 ? (
            t('attention.title')
          ) : (
            <>
              <span aria-hidden="true">{t('attention.title')}</span>
              <span className="pend__count num" aria-hidden="true">{waiting}</span>
              <span className="visually-hidden">{`${t('attention.title')}, ${t('attention.badge', { n: waiting })}`}</span>
            </>
          )}
        </h2>
        {now.length === 0 ? null : (
          <Link to={`/e/${ws}/pendientes`} className="home-link" aria-label={t('attention.seeLong', { n: now.length })} viewTransition>
            {t('attention.see', { n: now.length })}
          </Link>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="pend__none" role="status">
          {later.length > 0 ? null : <DoneMark size="2rem" play />}
          {t(later.length > 0 ? 'attention.later.only' : 'attention.none')}
        </p>
      ) : (
        <List label={t('attention.title')}>
          {lines.slice(0, SHOWN).map((line) => (
            <PendingRow key={line.id} line={line} dates={dates(line)} done={done.has(line.id)} />
          ))}
        </List>
      )}
    </section>
  );
}
