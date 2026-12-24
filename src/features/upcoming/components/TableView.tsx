// Ver una pantalla de Por venir como tabla: el mismo botón, en el mismo sitio, y en la dirección (`?vista=tabla`).
import { useSearchParams } from 'react-router';
import { Table2, type LucideIcon } from 'lucide-react';
import { useT } from '../../../i18n';
import { IconButton } from '../../../ui';

const KEY = 'vista';

export function useTableView(): boolean {
  return useSearchParams()[0].get(KEY) === 'tabla';
}

export function TableToggle({ icon, label }: { /** Cómo se vuelve: el dibujo que deja la tabla. */ icon: LucideIcon; label: string }) {
  const t = useT();
  const [, setParams] = useSearchParams();
  const table = useTableView();
  const turn = () =>
    setParams((p) => {
      const out = new URLSearchParams(p);
      if (table) out.delete(KEY);
      else out.set(KEY, 'tabla');
      return out;
    }, { replace: true });
  return <IconButton icon={table ? icon : Table2} label={table ? label : t('upcoming.table')} onClick={turn} />;
}
