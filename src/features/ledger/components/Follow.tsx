// Al pie de un movimiento: poner su categoría a los que se le parecen, y lo que se ha preguntado sobre él.
import { MessageCircleQuestion } from 'lucide-react';
import type { Transaction } from '../../../core';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Button, DetailSection, tap } from '../../../ui';
import { ledgerDefs, useBulkApply, useLookups } from '../data';

export function Similar({ tx }: { tx: Transaction }) {
  const t = useT();
  const { fields } = useLookups();
  const ws = useWorkspaceId();
  const change = useBulkApply();
  const field = fields.find((f) => f.active && f.role === 'category');
  const value = field === undefined ? undefined : tx.values[field.id];
  const others = useCuadraQuery({ ...ledgerDefs.similar(ws, tx.id, field?.id, value), enabled: field !== undefined && value !== undefined && tx.status === 'active' }).data;
  if (field === undefined || value?.type !== 'list' || others === undefined || others === null) return null;
  const option = field.options.find((o) => o.id === value.optionId)?.label ?? '';
  const n = others.ids.length;
  const apply = () => change({ ids: others.ids }, { set: { [field.id]: value } }, { key: 'ledger.bulk.done', params: { n, value: option, rest: '' } });
  return (
    <Button className="lg-similar" fullWidth onClick={() => void apply()}>
      {t('ledger.similar', { n, name: others.label, value: option })}
    </Button>
  );
}

/** ¿Se pregunta aquí? Donde alguien revisa el libro: las copias y los negocios que declaran. */
export function useAsks(): boolean {
  const copy = useCuadraQuery(queryDefs.bookCopy(useWorkspaceId())).data;
  const declares = useModule('taxes');
  return declares || (copy !== undefined && copy !== null);
}

/** Lo preguntado sobre este movimiento, y preguntar. */
export function Asked({ tx }: { tx: Transaction }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const asks = useAsks();
  const questions = useCuadraQuery(ledgerDefs.asked(ws, tx.id)).data;
  if (questions === undefined || (questions.length === 0 && !asks)) return null;
  return (
    <DetailSection
      title={t('ledger.asked.title')}
      action={
        <Button variant="ghost" size="sm" icon={MessageCircleQuestion} onClick={() => go(`/e/${ws}/preguntar?mov=${tx.id}`)}>
          {t('ledger.asked.ask')}
        </Button>
      }
    >
      {questions.length === 0 ? null : (
        <dl className="lg-asked">
          {questions.map((q) => {
            const to = `/e/${ws}/preguntas?pregunta=${q.id}`;
            return (
              <div key={q.id}>
                <dt>
                  {/* Una cerrada se lee aquí; lo que aún se puede contestar lleva a su conversación. */}
                  {q.closedAt === null ? (
                    <a href={hrefOf(to)} onClick={tap(() => go(to))}>
                      {q.text}
                    </a>
                  ) : (
                    q.text
                  )}
                </dt>
                <dd>{q.answer ?? t('ledger.asked.open')}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </DetailSection>
  );
}
