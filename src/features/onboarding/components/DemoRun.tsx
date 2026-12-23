import type { DemoPhase } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, Progress } from '../../../ui';

export interface DemoState {
  /** 0 a 100, solo sube. */
  percent: number;
  phase: DemoPhase;
  /** Nombre del libro que se está creando (Colmado La Esquina…). */
  profileName: string;
  failed: string | null;
}

/** Mientras se escriben los libros de ejemplo. */
export function DemoRun({ state, onRetry, onBack }: { state: DemoState; onRetry: () => void; onBack: () => void }) {
  const t = useT();
  return (
    <section className="start__run" aria-labelledby="start-run">
      <h1 id="start-run" className="start__q" tabIndex={-1}>
        {t('onboarding.demo.title')}
      </h1>
      {state.failed === null ? (
        <Progress label={state.profileName === '' ? t('onboarding.demo.title') : state.profileName} value={state.percent / 100} />
      ) : (
        <>
          <Banner tone="error" action={<Button variant="secondary" onClick={onRetry}>{t('onboarding.demo.retry')}</Button>}>
            {t('onboarding.demo.error')}
          </Banner>
          <Button variant="ghost" onClick={onBack}>
            {t('onboarding.back')}
          </Button>
        </>
      )}
    </section>
  );
}
