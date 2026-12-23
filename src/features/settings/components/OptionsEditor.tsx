// Las opciones de una lista: una sola casilla las busca y las añade; al tocar una se abre lo suyo, y del asa se ordenan.
import { Combine, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useState, type CSSProperties, type FormEvent } from 'react';
import type { Cuadra, Field, FieldOption } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible, type Undo } from '../../../app/data/useReversible';
import { AutoText, FoldRow, SortGrip, useSortable } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, FieldGroup, Input, List } from '../../../ui';
import { APPLIES_OPTIONS, canDeleteOption, canReactivateOption, findOptions, splitActive } from '../lib/fieldRules';
import { tintCss } from '../lib/tint';
import { Group } from './Group';
import { MergeDialog } from './MergeDialog';
import { TintPicker } from './TintPicker';

type Toast = { key: string; params: Record<string, string> };
type Act = (act: (c: Cuadra) => Promise<Undo>, toast?: Toast) => Promise<boolean>;

export function OptionsEditor({ field }: { field: Field }) {
  const t = useT('settings');
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [merging, setMerging] = useState<FieldOption | null>(null);
  const act: Act = (run, toast) => reversible(() => run(cuadra), toast);

  const found = findOptions(field.options, text);
  const { active, inactive } = splitActive(found.options);
  const rest = field.options.filter((o) => !o.active).map((o) => o.id);
  const uses = useOptionUses(field);
  const sort = useSortable({
    items: active.map((option) => ({ id: option.id, name: option.label, option })),
    onOrder: (next) =>
      act(async (c) => {
        await c.fields.reorderOptions(field.id, [...next, ...rest]);
        return () => c.fields.reorderOptions(field.id, field.options.map((o) => o.id));
      }),
  });
  /** Buscando se ve solo una parte: ordenar eso no diría dónde cae entre las demás. */
  const movable = found.all && active.length > 1;
  const prompt = t(field.options.length > 6 ? 'options.find' : 'options.add');

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const label = text.trim();
    if (label === '' || found.exact) return;
    const ok = await act(
      async (c) => {
        const { value } = await c.fields.addOption(field.id, { label });
        return () => c.fields.deleteOption(value.id);
      },
      { key: 'settings.options.added', params: { label } },
    );
    if (ok) setText('');
  };

  const row = (option: FieldOption, grip?: ReturnType<typeof sort.grip>) => {
    const target = option.mergedIntoId === null ? undefined : field.options.find((o) => o.id === option.mergedIntoId)?.label;
    const n = uses?.get(option.id) ?? 0;
    const hint = [uses === undefined ? '' : t('options.uses', { n }), option.appliesTo === 'both' ? '' : t(`applies.${option.appliesTo}`)].filter((x) => x !== '').join(' · ');
    if (target !== undefined) {
      return (
        <div key={option.id} role="listitem" className="ajrow set-merged">
          <Dot color={option.color} />
          <span className="ajrow__text">
            <span className="ajrow__title">{option.label}</span>
            <span className="ajrow__hint">{t('options.mergedInto', { target })}</span>
          </span>
        </div>
      );
    }
    return (
      <FoldRow
        key={option.id}
        lead={<Dot color={option.color} />}
        title={option.label}
        hint={hint}
        muted={!option.active}
        open={open === option.id}
        onOpen={(on) => setOpen(on ? option.id : null)}
        {...(grip === undefined ? {} : { sort: sort.itemProps(option.id), control: <SortGrip bind={grip} /> })}
      >
        <OptionDetail field={field} option={option} uses={uses === undefined ? undefined : n} act={act} {...(option.active && field.options.filter((o) => o.active).length > 1 ? { onMerge: () => setMerging(option) } : {})} />
      </FoldRow>
    );
  };

  return (
    <section className="ajgroup" aria-labelledby="set-opts-h">
      <div className="ajgroup__head">
        <h2 id="set-opts-h" className="ajgroup__title">
          {t('options.title')}
        </h2>
      </div>
      <form className="set-add" onSubmit={(e) => void add(e)}>
        <Input aria-label={prompt} placeholder={prompt} value={text} onChange={(e) => setText(e.currentTarget.value)} autoComplete="off" enterKeyHint="done" />
        <Button type="submit" variant="secondary" icon={Plus} disabled={text.trim() === '' || found.exact}>
          {t('options.addAction')}
        </Button>
      </form>
      {active.length === 0 ? null : <List label={t('options.title')}>{sort.items.map(({ option }) => row(option, movable ? sort.grip(option.id) : undefined))}</List>}
      {sort.status}
      {inactive.length === 0 ? null : (
        <>
          <div className="ajgroup__head">
            <h3 id="set-opts-off" className="ajgroup__title">
              {t('options.inactive')}
            </h3>
          </div>
          <List label={t('options.inactive')}>{inactive.map((option) => row(option))}</List>
        </>
      )}
      <MergeDialog field={field} source={merging} onClose={() => setMerging(null)} />
    </section>
  );
}

const Dot = ({ color }: { color: string | null }) => {
  const tint = tintCss(color);
  return <span className="set-dot" data-none={tint === null || undefined} aria-hidden="true" style={tint === null ? undefined : ({ '--set-tint': tint } as CSSProperties)} />;
};

/** Cuántos movimientos, anulados incluidos, lleva cada opción. Lo fusionado cuenta por su destino. */
function useOptionUses(field: Field): ReadonlyMap<string, number> | undefined {
  const ws = useWorkspaceId();
  return useCuadraQuery({
    key: ['fields.optionUses', ws, field.id],
    tables: ['transactions', 'transaction_field_values', 'field_options'],
    fn: (c) => c.queries.summarize(ws, { filter: { status: 'all' }, groupBy: { by: 'field', fieldId: field.id } }),
    select: usesOf,
  }).data;
}
const usesOf = (r: Awaited<ReturnType<Cuadra['queries']['summarize']>>) => new Map(r.groups.flatMap((g) => (g.key === null ? [] : [[g.key, g.count] as const])));

function OptionDetail({ field, option, uses, act, onMerge }: { field: Field; option: FieldOption; uses: number | undefined; act: Act; onMerge?: () => void }) {
  const t = useT('settings');
  const { id, label, color, appliesTo } = option;
  const save = (patch: Partial<Pick<FieldOption, 'label' | 'color' | 'appliesTo'>>, toast?: Toast) =>
    act(async (c) => {
      const before = { label, color, appliesTo };
      await c.fields.updateOption(id, patch);
      return () => c.fields.updateOption(id, before);
    }, toast);
  const offer = (on: boolean) =>
    act(
      async (c) => {
        await (on ? c.fields.reactivateOption(id) : c.fields.deactivateOption(id));
        return () => (on ? c.fields.deactivateOption(id) : c.fields.reactivateOption(id));
      },
      { key: on ? 'settings.options.reactivated' : 'settings.options.deactivated', params: { label } },
    );
  /** Nunca se usó: volver a crearla igual, en su sitio, es deshacer. */
  const remove = () =>
    act(
      async (c) => {
        const order = field.options.map((o) => o.id);
        await c.fields.deleteOption(id);
        return async () => {
          const { value } = await c.fields.addOption(field.id, { label, appliesTo, ...(color === null ? {} : { color }) });
          await c.fields.reorderOptions(field.id, order.map((x) => (x === id ? value.id : x)));
          if (!option.active) await c.fields.deactivateOption(value.id);
        };
      },
      { key: 'settings.options.deleted', params: { label } },
    );
  return (
    <>
      <FieldGroup>
        <AutoText
          label={t('field.name')}
          value={label}
          check={(v) => (v === '' ? t('new.nameRequired') : findOptions(field.options.filter((o) => o.id !== id && o.active), v).exact ? t('options.duplicate') : null)}
          onSave={(next) => save({ label: next }, { key: 'settings.options.renamed', params: { label: next } })}
        />
        <Group label={t('space.color')}>
          <TintPicker label={t('options.tint', { name: label })} value={color} onChange={(next) => void save({ color: next })} allowNone />
        </Group>
        {field.appliesTo !== 'both' ? null : (
          <Group label={t('field.applies')}>
            <ButtonGroup label={t('field.applies')} value={appliesTo} onChange={(next) => void save({ appliesTo: next })} options={APPLIES_OPTIONS.map((a) => ({ value: a, label: t(`appliesShort.${a}`) }))} fullWidth />
          </Group>
        )}
      </FieldGroup>
      <div className="set-actions">
        {onMerge === undefined ? null : (
          <Button variant="secondary" icon={Combine} onClick={onMerge}>
            {t('options.merge')}
          </Button>
        )}
        {option.active || canReactivateOption(option) ? (
          <Button variant="secondary" icon={option.active ? EyeOff : Eye} onClick={() => void offer(!option.active)}>
            {t(option.active ? 'options.deactivate' : 'options.reactivate')}
          </Button>
        ) : null}
        {canDeleteOption(option, uses) ? (
          <Button variant="danger" icon={Trash2} onClick={() => void remove()}>
            {t('options.delete')}
          </Button>
        ) : null}
      </div>
    </>
  );
}
