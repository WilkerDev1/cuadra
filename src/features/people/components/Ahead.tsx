// Lo que sigue a lo primero en los paneles de Personas, Deudas y Facturas: lo vencido con su nombre, y aparte lo siguiente.
import { useId } from 'react';
import { useT } from '../../../i18n';
import { Agenda, type AgendaItem } from '../../../ui';

export function Ahead({ items }: { items: readonly AgendaItem[] }) {
  const t = useT();
  return (
    <>
      <Part title={t('contacts.when.overdue')} items={items.filter((x) => x.late === true)} />
      <Part title={t('contacts.today.next')} items={items.filter((x) => x.late !== true)} />
    </>
  );
}

function Part({ title, items }: { title: string; items: readonly AgendaItem[] }) {
  const id = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <Agenda items={items} />
    </section>
  );
}
