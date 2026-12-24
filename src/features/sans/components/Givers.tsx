// Quién ha dado en la ronda de ahora: cada quien es un botón, y tocarlo lo apunta.
import { useId } from 'react';
import { Check } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useAsked } from '../../../app/data/useAsked';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import type { SanView } from '../../../core';
import { useT } from '../../../i18n';
import { Chip } from '../../../ui';
import { roundOf } from '../logic';
import { useTurnName } from './parts';

export function Givers({ san }: { san: SanView }) {
  const t = useT();
  const id = useId();
  const nameOf = useTurnName();
  const q = useCuadraQuery(queryDefs.san(useWorkspaceId(), san.id));
  const n = roundOf(san);
  const setPaid = useCuadraMutation((c, i: { number: number; paid: boolean }) => c.sans.setPaid(san.id, { round: n, ...i }));
  const put = useAsked((number: number, paid: boolean) => setPaid.mutateAsync({ number, paid }), q.refetch);
  const round = san.board?.rounds[n - 1];
  if (round === undefined || san.closedAt !== null || n <= san.terms.priorRounds) return null;
  const missing = new Set(round.missing);
  return (
    <section className="san-givers" aria-labelledby={id}>
      <h3 id={id}>{missing.size === 0 ? t('sans.given.all') : t('sans.given.missing', { n: missing.size })}</h3>
      <div role="group" aria-labelledby={id}>
        {san.turns.map((m) => {
          // Lo tuyo se marca al poner tu cuota.
          if (m.mine) return <Chip key={m.number} variant="info" {...(missing.has(m.number) ? {} : { icon: Check })}>{san.terms.mine.length === 1 ? nameOf(m) : `${nameOf(m)}, ${m.number}`}</Chip>;
          const gave = put.shown(m.number, !missing.has(m.number));
          return <Chip key={m.number} selected={gave} {...(gave ? { icon: Check } : {})} onClick={() => void put.ask(m.number, !gave)}>{nameOf(m)}</Chip>;
        })}
      </div>
    </section>
  );
}
