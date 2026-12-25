// Recién cerrado, o cerrado hasta hoy: el momento, con su saldo, su código y lo que se puede hacer con él.
import type { PeriodClosing } from '../../../core';
import { formatCode } from '../../../core';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { useMoment } from '../../../app/moments';
import { hrefFor } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { AmountText, Button, Card, DoneMark, Stamp } from '../../../ui';
import { useClosingName } from '../names';

export function Sealed({ closing, onNext }: { closing: PeriodClosing; /** Ver el mes que va corriendo. */ onNext?: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const nameOf = useClosingName();
  const play = useMoment('month_closed', closing.id) === 'play';
  return (
    <Card as="section" variant="forest" className="cls-sealed" role="status">
      {/* El sello solo si lo de antes y los movimientos dan el saldo: si no, está cerrado y ya. */}
      {closing.run.squares ? <Stamp play={play} size="6rem" /> : <DoneMark size="6rem" play={play} />}
      <div className="cls-sealed__what">
        <h2 className="cls-sealed__title">{t('closing.done', { name: nameOf(closing.throughDate) })}</h2>
        <AmountText minor={closing.run.balanceMinor} currency={currency} size="hero" onForest />
        {closing.code === null ? null : <p className="cls-sealed__code">{t('closing.codeOf', { code: formatCode(closing.code) })}</p>}
      </div>
      <div className="cls-sealed__actions">
        <Button variant="on-forest" onClick={() => go(hrefFor({ type: 'closing', id: closing.id }, ws))}>
          {t('closing.see')}
        </Button>
        {onNext === undefined ? null : (
          <Button variant="on-forest" onClick={onNext}>
            {t('closing.next')}
          </Button>
        )}
      </div>
    </Card>
  );
}
