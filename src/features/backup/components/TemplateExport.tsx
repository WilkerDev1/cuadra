import { Download } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useSpaceProfile } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { saveTextFile } from '../../../app/data/download';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useUiStore } from '../../../app/state/uiStore';
import { useT } from '../../../i18n';
import { Banner, Button, ctrlEnterSaves, Field, FieldGroup, FieldNote, InfoTip, Input, Switch, Textarea } from '../../../ui';
import { includeCount, normalizeInclude, pruneTemplate, viewsAvailable, type TemplateInclude } from '../logic';
import { LoadError } from './LoadError';

/** «Guardar este espacio como plantilla»: estructura sin movimientos ni saldos, con lo que se elija incluir. */
export function TemplateExport({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const cuadra = useCuadra();
  const toast = useUiStore((s) => s.pushToast);

  // Los módulos puestos, contando los de la plantilla con la que nació: el núcleo solo sabe de los puestos a mano.
  const { modules } = useSpaceProfile(workspaceId);
  const exported = useCuadraQuery({
    key: ['templates.export', workspaceId, modules.join()],
    tables: ['workspaces', 'accounts', 'fields', 'field_options', 'saved_views', 'settings'],
    fn: (c) => c.templates.exportFromWorkspace(workspaceId, { modules }),
  });
  const base = exported.data;

  // Se propone el nombre del espacio; lo escrito manda.
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? base?.name ?? '';
  const [description, setDescription] = useState('');
  const [include, setInclude] = useState<TemplateInclude>({ accounts: true, fields: true, views: true });
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLInputElement>(null);

  const inc = normalizeInclude(include);
  const pruned = useMemo(() => (base === undefined ? null : pruneTemplate(base, inc, { name, description })), [base, inc, name, description]);
  const validation = useMemo(() => (pruned === null ? null : cuadra.templates.validate(pruned)), [cuadra, pruned]);
  const problem = validation !== null && !validation.ok ? validation.issues[0]?.message : undefined;
  const nothing = includeCount(inc) === 0;
  const noName = name.trim() === '';

  const download = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || base === undefined) return;
    setTried(true);
    if (noName) return nameInput.current?.focus();
    if (nothing) return first.current?.focus();
    if (validation === null || !validation.ok) return;
    setBusy(true);
    try {
      // Sale con los módulos de verdad aunque se guarde antes de que llegue el perfil.
      const profile = await queryDefs.spaceProfile(workspaceId).fn(cuadra);
      const fresh = await cuadra.templates.exportFromWorkspace(workspaceId, { modules: profile.modules });
      const file = cuadra.templates.serialize(pruneTemplate(fresh, inc, { name, description }));
      const res = await saveTextFile(file.json, file.fileName, 'application/json', { ask: t('backup.tpl.nav') });
      if (res !== 'cancelled') toast({ message: 'backup.tpl.downloaded' });
    } catch (error) {
      toast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const set = (key: keyof TemplateInclude) => (v: boolean) => setInclude((s) => ({ ...s, [key]: v }));

  if (exported.isError) return <LoadError onRetry={() => void exported.refetch()} />;
  if (base === undefined) return null;
  return (
    <section aria-label={t('backup.tpl.nav')}>
      <form className="bk-stack" onSubmit={(e) => void download(e)} onKeyDown={ctrlEnterSaves} noValidate>
        <FieldGroup>
          <Field label={t('backup.tpl.templateName')} lead error={tried && noName ? t('backup.tpl.templateNameRequired') : undefined}>
            <Input ref={nameInput} value={name} maxLength={80} autoComplete="off" enterKeyHint="done" onChange={(e) => setTyped(e.target.value)} />
          </Field>
          <Field label={t('backup.tpl.description')} aside={t('backup.tpl.optional')}>
            <Textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </FieldGroup>
        <FieldGroup title={t('backup.tpl.include')} aside={<InfoTip>{t('backup.tpl.exportTip')}</InfoTip>}>
          <Switch ref={first} label={`${t('backup.tpl.accounts')} · ${base.accounts.length}`} checked={include.accounts} onChange={set('accounts')} />
          <Switch label={`${t('backup.tpl.fields')} · ${base.fields.length}`} checked={include.fields} onChange={set('fields')} />
          <Switch
            label={`${t('backup.tpl.views')} · ${base.views.length}`}
            checked={inc.views}
            disabled={!viewsAvailable(include)}
            description={viewsAvailable(include) ? undefined : t('backup.tpl.includeViewsOff')}
            onChange={set('views')}
          />
        </FieldGroup>
        {tried && nothing ? <FieldNote>{t('backup.tpl.nothing')}</FieldNote> : null}
        {problem === undefined || nothing || noName ? null : <Banner tone="warn">{t('backup.tpl.exportInvalid', { message: problem })}</Banner>}
        <div className="bk-actions">
          <Button type="submit" variant="filled" icon={Download} loading={busy}>
            {t('backup.tpl.download')}
          </Button>
        </div>
      </form>
    </section>
  );
}
