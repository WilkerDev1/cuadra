// ajustes/espacio: nombre, titular, color y moneda, que se guardan solos; al final, archivar y eliminar.
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Money, type Currency, type Workspace } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useTotals, useWorkspace } from '../../../app/data/hooks';
import { useReversible } from '../../../app/data/useReversible';
import { useGo } from '../../../app/registry/navigation';
import { AutoText, PurgeDialog, SettingGroup, SettingsPage } from '../../../app/settings';
import { getLocale } from '../../../i18n/format';
import { useT } from '../../../i18n';
import { Banner, Button, ButtonGroup, Field, FieldGroup, InfoTip, Input, ListItem, Select } from '../../../ui';
import { Group } from '../components/Group';
import { Load } from '../components/Load';
import { TintPicker } from '../components/TintPicker';
import { buildCurrency, CURRENCY_PRESETS, currencyToDraft, decimalsLocked, MINOR_DIGITS, sameCurrency, sampleMinor, type CurrencyDraft } from '../lib/currency';
import { tintNumber } from '../lib/tint';
import '../settings.css';

export function Component() {
  return (
    <SettingsPage section="space">
      <WorkspacePanel />
    </SettingsPage>
  );
}

/** El contenido de la pantalla; también se pinta en el índice cuando hay sitio para los dos. */
export function WorkspacePanel() {
  const query = useWorkspace();
  return <Load query={query}>{(ws) => <Panel key={ws.id} workspace={ws} />}</Load>;
}

type Patch = Partial<Pick<Workspace, 'name' | 'ownerName' | 'color' | 'currency'>>;

function Panel({ workspace }: { workspace: Workspace }) {
  const t = useT('settings');
  const go = useGo();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [purging, setPurging] = useState(false);
  const archived = workspace.archivedAt !== null;

  const save = (patch: Patch, toast?: { key: string; params?: Record<string, string | number> }) =>
    reversible(async () => {
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, workspace[k as keyof Patch]])) as Patch;
      await cuadra.workspaces.update(workspace.id, patch);
      return () => cuadra.workspaces.update(workspace.id, before);
    }, toast);

  const archive = async () => {
    const ok = await reversible(
      async () => {
        await cuadra.workspaces.archive(workspace.id);
        return () => cuadra.workspaces.unarchive(workspace.id);
      },
      { key: 'settings.space.archived', params: { name: workspace.name } },
    );
    if (ok) go('/');
  };
  const unarchive = () =>
    void reversible(
      async () => {
        await cuadra.workspaces.unarchive(workspace.id);
        return () => cuadra.workspaces.archive(workspace.id);
      },
      { key: 'settings.space.unarchived', params: { name: workspace.name } },
    );

  return (
    <>
      {archived ? (
        <Banner
          action={
            <Button variant="secondary" icon={ArchiveRestore} onClick={unarchive}>
              {t('space.unarchive')}
            </Button>
          }
        >
          {t('space.isArchived')}
        </Banner>
      ) : null}
      <FieldGroup>
        <AutoText
          label={t('space.name')}
          value={workspace.name}
          maxLength={80}
          check={(v) => (v === '' ? t('new.nameRequired') : null)}
          onSave={(name) => save({ name }, { key: 'settings.space.renamed', params: { name } })}
        />
        <AutoText
          label={t('space.owner')}
          help={t('space.ownerHelp')}
          value={workspace.ownerName}
          maxLength={120}
          onSave={(ownerName) => save({ ownerName }, { key: 'settings.space.ownerSaved' })}
        />
        <Group label={t('space.color')}>
          <TintPicker label={t('space.color')} value={tintNumber(workspace.color) === null ? null : workspace.color} onChange={(color) => void save({ color })} allowNone />
        </Group>
      </FieldGroup>
      <CurrencyFields workspace={workspace} onSave={(currency) => save({ currency }, { key: 'settings.space.savedCurrency', params: { sample: formatSample(currency) } })} />

      <SettingGroup title={t('danger')}>
        {archived ? null : <ListItem icon={Archive} title={t('space.archive')} meta={t('space.archiveHint')} onOpen={() => void archive()} />}
        <ListItem className="set-destroy" icon={Trash2} title={t('space.purge')} meta={t('space.purgeHint')} onOpen={() => setPurging(true)} />
      </SettingGroup>
      <PurgeDialog ws={workspace} open={purging} onClose={() => setPurging(false)} onDone={() => go('/', { replace: true })} />
    </>
  );
}

function formatSample(currency: Currency): string {
  return Money.format(sampleMinor(currency.minorDigits), { locale: getLocale(), currency });
}

/** Una moneda conocida se guarda al elegirla. Otra pide código, símbolo y decimales, que se comprueban juntos. */
function CurrencyFields({ workspace, onSave }: { workspace: Workspace; onSave: (currency: Currency) => Promise<boolean> }) {
  const t = useT('settings');
  const totals = useTotals({ status: 'all' });
  const locked = decimalsLocked((totals.data?.count ?? 0) + (totals.data?.voidedCount ?? 0));
  const current = workspace.currency;
  const known = CURRENCY_PRESETS.find((p) => p.code === current.code && p.symbol === current.symbol);
  const [draft, setDraft] = useState<CurrencyDraft | null>(null);
  const [tried, setTried] = useState(false);
  const editing = draft ?? (known === undefined ? currencyToDraft(current) : null);
  const built = editing === null ? null : buildCurrency(editing);

  const choose = (code: string) => {
    const preset = CURRENCY_PRESETS.find((p) => p.code === code);
    if (preset === undefined) {
      setDraft(currencyToDraft(current));
      return;
    }
    setDraft(null);
    const next = buildCurrency({ ...preset, minorDigits: locked ? current.minorDigits : preset.minorDigits });
    if (next.ok && !sameCurrency(next.value, current)) void onSave(next.value);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (built?.ok === true && (await onSave(built.value))) {
      setDraft(null);
      setTried(false);
    }
  };
  const issue = tried && built?.ok === false ? built.issue : null;

  return (
    <>
      <FieldGroup>
        <Field label={t('space.currency')}>
          <Select
            value={editing === null ? current.code : 'other'}
            options={[...CURRENCY_PRESETS.map((p) => ({ value: p.code, label: `${p.symbol} · ${t(`currency.${p.code}`)}` })), { value: 'other', label: t('space.codeOther') }]}
            onChange={choose}
          />
        </Field>
      </FieldGroup>
      {editing === null ? null : (
        <form className="set-currency" onSubmit={(e) => void submit(e)} noValidate>
          <FieldGroup>
            <Field half label={t('space.code')} error={issue === 'code' ? t('space.codeInvalid') : undefined}>
              <Input value={editing.code} onChange={(e) => setDraft({ ...editing, code: e.currentTarget.value })} maxLength={3} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
            </Field>
            <Field half label={t('space.symbol')} error={issue === 'symbol' ? t('space.symbolInvalid') : undefined}>
              <Input value={editing.symbol} onChange={(e) => setDraft({ ...editing, symbol: e.currentTarget.value })} maxLength={6} autoComplete="off" />
            </Field>
            <Group label={t('space.digits')} aside={locked ? <InfoTip label={t('space.digits')}>{t('space.digitsLocked')}</InfoTip> : undefined}>
              <ButtonGroup
                label={t('space.digits')}
                value={String(editing.minorDigits)}
                onChange={(v) => setDraft({ ...editing, minorDigits: Number(v) as 0 | 2 | 3 })}
                options={MINOR_DIGITS.map((n) => ({ value: String(n), label: String(n), disabled: locked && n !== editing.minorDigits }))}
              />
            </Group>
          </FieldGroup>
          {draft !== null && !(built?.ok === true && sameCurrency(built.value, current)) ? (
            <div className="set-savebar">
              <Button type="submit" variant="primary">
                {built?.ok === true ? t('space.useCurrency', { sample: formatSample(built.value) }) : t('save')}
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                {t('cancel')}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </>
  );
}
