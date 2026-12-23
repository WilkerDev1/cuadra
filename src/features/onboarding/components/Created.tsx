import { useMoment } from '../../../app/moments';
import type { Id } from '../../../core';
import { DoneMark } from '../../../ui';
import { useT } from '../../../i18n';

/** Fin del recorrido: el espacio existe, se puede anotar, y la vista pasa a él. El foco llega al título, que ya lo dice. */
export function Created({ id, name }: { id: Id; name: string }) {
  const t = useT();
  const play = useMoment('setup_done', id, { spoken: true }) === 'play';
  return (
    <section className="onb-run onb-run--created">
      <DoneMark play={play} size="6rem" />
      <h1 className="onb-run__done-h" tabIndex={-1} aria-describedby="onb-created-name">
        {t('moments.setup_done')}
      </h1>
      <p id="onb-created-name" className="onb-run__profile">
        {name}
      </p>
    </section>
  );
}
