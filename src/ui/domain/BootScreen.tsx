import { useT } from '../../i18n';

/**
 * Arranque en curso. Es la misma marca que `index.html` pinta antes de que llegue nada (`.boot`, con su estilo allí): el
 * relevo no se nota y nunca hay una pantalla vacía.
 */
export function BootScreen() {
  const t = useT();
  return (
    <div className="boot" role="status" aria-label={t('common.loading')}>
      <p className="boot__name" aria-hidden="true">
        {t('ui.brand')}
      </p>
      <div className="boot__bar" />
    </div>
  );
}
