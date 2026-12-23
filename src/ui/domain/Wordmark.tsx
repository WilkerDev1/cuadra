import { useT } from '../../i18n';

/** «Cuadra» con el sello como punto final. Toma el tamaño de letra de quien la contiene; `stamp` estampa el punto al aparecer. */
export function Wordmark({ stamp = false }: { stamp?: boolean }) {
  const t = useT();
  return (
    <span className="ui-wordmark" data-stamp={stamp ? '' : undefined}>
      {t('ui.brand')}
      <span className="ui-wordmark__seal" aria-hidden="true" />
    </span>
  );
}
