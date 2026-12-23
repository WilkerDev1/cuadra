import { Building2, Calculator, FileUp, HandHeart, Square, Store, Wallet, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaces } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import type { TemplateFile } from '../../../core';
import { useT } from '../../../i18n';
import { List, ListItem, PageHeader } from '../../../ui';
import { currencyFor, freeName } from '../flow';
import '../onboarding.css';

const ICON: Record<string, LucideIcon> = { negocio: Store, despacho: Calculator, organizacion: HandHeart, personal: Wallet, blanco: Square };

/** `/bienvenida/plantillas`: empezar un espacio tal como viene una plantilla, sin preguntas. */
export function Component() {
  const t = useT();
  const navigate = useNavigate();
  const templates = useCuadra().templates.list();
  const spaces = useWorkspaces({ includeArchived: true });
  const create = useCuadraMutation((c, file: TemplateFile) => c.templates.apply(file.id, { name: freeName(file.name, (spaces.data ?? []).map((w) => w.name)), currency: currencyFor(navigator.languages) }));
  return (
    <div className="start-list">
      <PageHeader title={t('onboarding.templates')} />
      <List label={t('onboarding.templates')}>
        {templates.map((file) => (
          <ListItem
            key={file.id}
            icon={ICON[file.id] ?? Building2}
            title={file.name}
            chevron
            onOpen={() => {
              if (!create.isPending) create.mutate(file, { onSuccess: (m) => void navigate(`/e/${m.value.id}`, { replace: true, viewTransition: true }) });
            }}
          />
        ))}
        <ListItem icon={FileUp} title={t('onboarding.templates.file')} chevron onOpen={() => void navigate('/plantillas', { viewTransition: true })} />
      </List>
    </div>
  );
}
