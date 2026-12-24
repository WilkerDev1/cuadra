// Los números de un san en su cuadro, como en la libreta de quien lo lleva: se toca el tuyo y el san queda empezado.
import { useId, type CSSProperties } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { tap } from '../../../ui';
import { newSanPath, USUAL_NUMBERS } from '../logic';

export function PickNumber() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const id = useId();
  return (
    <div className="san-ten">
      <h3 id={id} className="t-title">{t('sans.start.number')}</h3>
      <ol aria-labelledby={id} style={{ '--cols': 5 } as CSSProperties}>
        {Array.from({ length: USUAL_NUMBERS }, (_, i) => i + 1).map((number) => {
          const to = newSanPath(ws, { number });
          return <li key={number}><a className="ui-state" href={hrefOf(to)} aria-label={t('sans.turn.number', { n: number })} onClick={tap(() => go(to))}>{number}</a></li>;
        })}
      </ol>
    </div>
  );
}
