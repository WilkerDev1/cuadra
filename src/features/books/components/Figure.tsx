import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import type { BookOpen, Currency, Minor } from '../../../core';
import { AmountText, cx } from '../../../ui';
import { openHref } from '../open';

/** Una cifra de una tabla contable: sin símbolo, negativos entre paréntesis y los decimales en línea. Un cero es una raya. */
export function Cell({ minor, currency, blank = false, className }: { minor: Minor | null; currency: Currency; /** Un cero no se escribe (debe y haber). */ blank?: boolean; className?: string }) {
  return (
    <td className={cx('is-end', className)}>
      {minor === null || (blank && minor === 0) ? null : (
        <span className={cx('lb-num', minor < 0 && 'is-paren')}>
          <AmountText minor={minor} currency={currency} size="table" notation="parens" symbol={false} neutral />
        </span>
      )}
    </td>
  );
}

/** El nombre de una fila, que abre lo que la forma. En el papel, solo el nombre. */
export function RowName({ open, paper, children }: { open: BookOpen; paper: boolean; children: string }) {
  const ws = useWorkspaceId();
  const href = paper ? null : openHref(ws, open);
  return href === null ? <span className="lb-name">{children}</span> : <Link className="lb-name lb-open" to={href} viewTransition>{children}</Link>;
}
