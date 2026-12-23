import { DoneMark } from '../../../ui';
import { useT } from '../../../i18n';

/** Fin del recorrido: se dice que el espacio existe y la vista pasa a él. */
export function Created({ name }: { name: string }) {
  const t = useT();
  return (
    <section className="onb-run onb-run--created" role="status" aria-live="polite">
      <DoneMark size="6rem" />
      <h1 className="onb-run__done-h" tabIndex={-1}>
        {t('onboarding.done')}
      </h1>
      <p className="onb-run__profile">{name}</p>
    </section>
  );
}
