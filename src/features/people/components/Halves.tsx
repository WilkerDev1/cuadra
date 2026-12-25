// Las dos mitades en blanco: lo que te deben y lo que debes, con sus renglones esperando. Tocar una empieza por ese lado.
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import type { DebtSide } from '../../../core';
import { cx, LeafRows, tap } from '../../../ui';
import { sideWord, usePlace } from '../use';
import '../people.css';

export function Halves({ to }: { to: (side: DebtSide) => string }) {
  const { href, go } = usePlace();
  return (
    <div className="ui-inout ppl-halves">
      {(['owed', 'owe'] as const).map((side) => {
        const path = to(side);
        const Icon = side === 'owed' ? ArrowDownLeft : ArrowUpRight;
        return (
          <a key={side} className={cx('ui-inout__half ui-state', side === 'owed' ? 'ui-inout__half--in' : 'ui-inout__half--out')} href={href(path)} onClick={tap(() => go(path))}>
            <span className="ui-inout__label">
              <Icon aria-hidden="true" />
              {sideWord(side, true)}
            </span>
            <LeafRows blank={3} marks />
          </a>
        );
      })}
    </div>
  );
}
