import { useT } from '../../../i18n';
import { Banner, Button } from '../../../ui';

/** Error de carga con reintento (DESIGN §10.16: errores de carga). */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <Banner
      tone="warn"
      action={
        <Button variant="secondary" onClick={onRetry}>
          {t('backup.retry')}
        </Button>
      }
    >
      {t('backup.error')}
    </Banner>
  );
}
