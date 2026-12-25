// Avisos suaves en vivo (duplicado, saldo negativo, fecha lejana…): una línea discreta por aviso, nunca bloquean.
import { CircleAlert } from 'lucide-react';
import { useAccounts, useMoneyFormat } from '../../../app/data/hooks';
import { warningText } from '../../../app/data/warningText';
import type { Warning } from '../../../core';
import { useT } from '../../../i18n';

export function SoftWarnings({ warnings }: { warnings: readonly Warning[] }) {
  const t = useT('capture');
  const accounts = useAccounts({ includeArchived: true }).data ?? [];
  const money = useMoneyFormat();
  const lines = warnings.map((w) => ({ w, s: warningText(w, t, { accounts, money }) })).filter((x): x is { w: Warning; s: string } => x.s !== null);
  return (
    <ul className="cap-warnings" role="status" aria-live="polite">
      {lines.map(({ w, s }, i) => (
        <li key={`${w.code}-${i}`} className="cap-warnings__item">
          <CircleAlert aria-hidden="true" />
          <span>{s}</span>
        </li>
      ))}
    </ul>
  );
}
