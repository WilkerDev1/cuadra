import { type Ref } from 'react';
import { Link } from 'react-router';
import type { Currency, Id, ImportCheck, ImportResult } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, DoneMark, Stamp } from '../../../ui';

export interface OutcomeProps {
  workspaceId: Id;
  result: ImportResult;
  fileName: string;
  currency: Currency;
  heading: Ref<HTMLHeadingElement>;
  onAnother: () => void;
}

/** Cómo terminó: cuánto entró y si el archivo y el libro suman lo mismo. El sello solo sale si suman lo mismo. */
export function Outcome({ workspaceId, result, fileName, currency, heading, onAnother }: OutcomeProps) {
  const t = useT();
  const { check } = result;
  const matches = check?.matches === true;
  return (
    <section className="imp-done" aria-labelledby="imp-done-h">
      {matches ? <Stamp play delay={350} size="4rem" label={t('import.check.matches')} /> : <DoneMark size="4rem" />}
      <div className="imp-done__text">
        <h2 id="imp-done-h" className="imp-h2" ref={heading} tabIndex={-1}>
          {t('import.done.title', { n: result.imported })}
        </h2>
        {check === null ? <p className="imp-note">{t('import.check.unread')}</p> : <Sums check={check} currency={currency} />}
        {matches ? <p className="imp-done__verdict">{t('import.check.matches')}</p> : null}
        {result.skipped > 0 ? <p className="imp-done__verdict num">{t('import.done.skipped', { n: result.skipped })}</p> : null}
        {check !== null && !matches && result.skipped === 0 ? <Banner tone="warn">{t('import.check.differs')}</Banner> : null}
        <p className="imp-note num">
          {t('import.done.body', { name: fileName })}
          {result.createdOptions > 0 ? ` ${t('import.done.options', { n: result.createdOptions })}` : ''}
        </p>
        <div className="imp-actions">
          <Link className="imp-primarylink" to={`/e/${workspaceId}/lotes/${result.batchId}`}>
            {t('import.done.open')}
          </Link>
          <Button variant="ghost" onClick={onAnother}>
            {t('import.done.another')}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Las dos sumas, una sobre otra. */
function Sums({ check, currency }: { check: ImportCheck; currency: Currency }) {
  const t = useT();
  const opening = check.file.openingMinor !== 0 || check.book.openingMinor !== 0;
  const cell = (minor: number) => (
    <td>
      <AmountText minor={minor} currency={currency} size="row" notation="sign" symbol={false} neutral />
    </td>
  );
  return (
    <table className="imp-sums num">
      <thead>
        <tr>
          <td />
          {opening ? <th scope="col">{t('import.check.opening')}</th> : null}
          <th scope="col">{t('import.check.in')}</th>
          <th scope="col">{t('import.check.out')}</th>
        </tr>
      </thead>
      <tbody>
        {(['file', 'book'] as const).map((side) => (
          <tr key={side}>
            <th scope="row">{t(`import.check.${side}`)}</th>
            {opening ? cell(check[side].openingMinor) : null}
            {cell(check[side].inMinor)}
            {cell(check[side].outMinor)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
