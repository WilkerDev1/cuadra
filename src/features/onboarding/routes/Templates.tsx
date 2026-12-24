import { Building2, Calculator, FileUp, HandHeart, Square, Store, Wallet, type LucideIcon } from 'lucide-react';
import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import type { TemplateFile } from '../../../core';
import { useT } from '../../../i18n';
import { List, ListItem, PageHeader } from '../../../ui';
import { currencyFor, freeName } from '../flow';
import { useLeave } from '../leave';
import '../onboarding.css';

const ICON: Record<string, LucideIcon> = { negocio: Store, despacho: Calculator, organizacion: HandHeart, personal: Wallet, blanco: Square };

/** `/bienvenida/plantillas`: empezar un espacio tal como viene una plantilla, sin preguntas. */
export function Component() {
  const t = useT();
  const navigate = useNavigate();
  const { leave } = useLeave();
  const templates = useCuadra().templates.list();
  // Los nombres se miran al crear: tocar antes de que llegue la lista no repite ninguno.
  const create = useCuadraMutation(async (c, file: TemplateFile) => {
    const taken = (await c.workspaces.list({ includeArchived: true })).map((w) => w.name);
    return c.templates.apply(file.id, { name: freeName(file.name, taken), currency: currencyFor(navigator.languages) });
  });
  // Dos toques seguidos no crean dos.
  const creating = useRef(false);
  const start = (file: TemplateFile) => {
    if (creating.current) return;
    creating.current = true;
    create.mutate(file, { onSuccess: (m) => leave(`/e/${m.value.id}`), onError: () => (creating.current = false) });
  };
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
            onOpen={() => start(file)}
          />
        ))}
        <ListItem icon={FileUp} title={t('onboarding.templates.file')} chevron onOpen={() => void navigate('/plantillas', { viewTransition: true })} />
      </List>
    </div>
  );
}
