// Las opciones de una lista: una sola casilla las busca y las añade; al tocar una se abre lo suyo, y del asa se ordenan.
import { Combine, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { MAX_LABEL_LENGTH, type Cuadra, type Field, type FieldOption, type Id, type OptionUse } from '../../../core';
import { optionMark } from '../../../app/data/categories';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible, type Undo } from '../../../app/data/useReversible';
import { AutoText, FoldRow, SortGrip, useSortable } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, cleanList, FieldGroup, FieldNote, Input, List } from '../../../ui';
import { APPLIES_OPTIONS, canDeleteOption, canReactivateOption, findOptions, NO_USE, splitActive, valuesBefore } from '../lib/fieldRules';
import { settingsDefs } from '../data';
import { Group } from './Group';
import { MergeDialog } from './MergeDialog';
import { TintPicker } from './TintPicker';

type Toast = { key: string; params: Record<string, string | number> };
type OptionPatch = Partial<Pick<FieldOption, 'label' | 'color' | 'appliesTo'>>;
type Act = (act: (c: Cuadra) => Promise<Undo>, toast?: Toast) => Promise<boolean>;

export function OptionsEditor({ field }: { field: Field }) {
  const t = useT('settings');
  const say = useT();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [merging, setMerging] = useState<FieldOption | null>(null);
  /** Por qué no se añadió lo último. */
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  // Enter dos veces no añade dos.
  const adding = useRef(false);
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

  /** Las añade de una vez y «Deshacer» las quita todas. */
  const addAll = async (labels: string[]) => {
    if (adding.current) return false;
    adding.current = true;
    const ok = await act(
      async (c) => {
        const made: Id[] = [];
        for (const label of labels) made.push((await c.fields.addOption(field.id, { label })).value.id);
        return async () => {
          for (const id of made) await c.fields.deleteOption(id);
        };
      },
      labels.length === 1 ? { key: 'settings.options.added', params: { label: labels[0]! } } : { key: 'settings.options.addedMany', params: { n: labels.length } },
    );
    adding.current = false;
    return ok;
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const label = text.trim();
    if (label === '') return box.current?.focus();
    if (found.exact) return setNote(t('options.exists'));
    if (await addAll([label])) setText('');
  };
  // Varias líneas pegadas son varias opciones; las que ya están no se repiten.
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const lines = cleanList(e.clipboardData.getData('text').split(/\r?\n/));
    if (lines.length < 2) return;
    e.preventDefault();
    // Se miran todas antes de añadir ninguna: con una que no cabe, lo pegado se queda en la casilla para arreglarlo.
    if (lines.some((line) => [...line].length > MAX_LABEL_LENGTH)) {
      setText(lines.join(', '));
      return setNote(say('errors.text_too_long.label'));
    }
    const fresh = lines.filter((line) => !findOptions(field.options, line).exact);
    if (fresh.length === 0) return setNote(t('options.exists'));
    void addAll(fresh);
  };

  const row = (option: FieldOption, grip?: ReturnType<typeof sort.grip>) => {
    const target = option.mergedIntoId === null ? undefined : field.options.find((o) => o.id === option.mergedIntoId)?.label;
    const use = uses === undefined ? undefined : (uses[option.id] ?? NO_USE);
    const used = use === undefined ? '' : use.movements === 0 && use.elsewhere ? t('options.usedElsewhere') : t('options.uses', { n: use.movements });
    const hint = [used, option.appliesTo === 'both' ? '' : t(`applies.${option.appliesTo}`)].filter((x) => x !== '').join(' · ');
    if (target !== undefined) {
      return (
        <div key={option.id} role="listitem" className="ajrow set-merged">
          {optionMark(field, option)}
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
        lead={optionMark(field, option)}
        title={option.label}
        hint={hint}
        muted={!option.active}
        open={open === option.id}
        onOpen={(on) => setOpen(on ? option.id : null)}
        {...(grip === undefined ? {} : { sort: sort.itemProps(option.id), control: <SortGrip bind={grip} /> })}
      >
        <OptionDetail field={field} option={option} use={use} act={act} {...(option.active && field.options.filter((o) => o.active).length > 1 ? { onMerge: () => setMerging(option) } : {})} />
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
        <Input
          ref={box}
          aria-label={prompt}
          placeholder={prompt}
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setNote(null);
          }}
          onPaste={paste}
          autoComplete="off"
          enterKeyHint="done"
        />
        <Button type="submit" variant="secondary" icon={Plus}>
          {t('options.addAction')}
        </Button>
      </form>
      {note === null ? null : <FieldNote>{note}</FieldNote>}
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

/** Quién usa cada opción (`fields.optionUses`). */
function useOptionUses(field: Field): Record<Id, OptionUse> | undefined {
  const ws = useWorkspaceId();
  return useCuadraQuery(settingsDefs.optionUses(ws, field.id)).data;
}

function OptionDetail({ field, option, use, act, onMerge }: { field: Field; option: FieldOption; use: OptionUse | undefined; act: Act; onMerge?: () => void }) {
  const t = useT('settings');
  const { id, label, color, appliesTo } = option;
  const save = (patch: OptionPatch, toast?: Toast) =>
    act(async (c) => {
      const before = valuesBefore<OptionPatch>(option, patch);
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
        {canDeleteOption(option, use) ? (
          <Button variant="danger" icon={Trash2} onClick={() => void remove()}>
            {t('options.delete')}
          </Button>
        ) : null}
      </div>
    </>
  );
}
