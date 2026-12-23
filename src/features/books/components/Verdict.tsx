import type { ReactNode } from 'react';
import { useT } from '../../../i18n';
import { Banner, Stamp } from '../../../ui';

/** «¿Cuadra?»: el sello, porque son dos sumas hechas por separado que dan lo mismo. Si no dan, se dice qué hacer. */
export function Verdict({ ok, children }: { ok: boolean; children: ReactNode }) {
  const t = useT();
  if (!ok) return <Banner tone="error" title={t('books.verdict.no')}>{t('books.verdict.noHelp')}</Banner>;
  return (
    <div className="lb-verdict">
      <Stamp size="2.75rem" />
      <p>
        <strong className="t-title-lg">{t('books.verdict.yes')}</strong>
        <span>{children}</span>
      </p>
    </div>
  );
}
