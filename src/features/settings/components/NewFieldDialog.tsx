// «Nuevo campo»: su nombre, cómo se va a ver y, si es lista, sus primeras opciones. El tipo no se elige por su nombre
// técnico: se elige viendo el campo, con el nombre que se le acaba de poner. Lo demás se afina en su pantalla.
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Calendar, ChevronDown } from 'lucide-react';
import type { Field, FieldRole, FieldType } from '../../../core';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Banner, Button, Field as FormField, FieldGroup, Input, Sheet, TextList } from '../../../ui';
import { FIELD_TYPES, findDuplicateLabel } from '../lib/fieldRules';
import { useRun } from '../lib/useRun';

/** Lo que ya se sabe del campo antes de abrir: el que se tocó en la pantalla. */
export interface FieldStart {
  label: string;
  type: FieldType;
  /** Para qué lo usa la app: «Quién» llena Personas. */
  role?: FieldRole | undefined;
}

export function NewFieldDialog({ open, onClose, fields, initial }: { open: boolean; onClose: () => void; fields: readonly Field[]; initial?: FieldStart | undefined }) {
  const t = useT('settings');
  const [dirty, setDirty] = useState(false);
  // Cada vez que se abre, en blanco. No al cerrar: se vería vaciarse mientras se va.
  const [turn, setTurn] = useState({ open, n: 0 });
  if (turn.open !== open) setTurn({ open, n: open ? turn.n + 1 : turn.n });
  const close = () => {
    setDirty(false);
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title={t('new.title')} dirty={dirty}>
      <NewField key={turn.n} onClose={close} onDirty={() => setDirty(true)} fields={fields} initial={initial} />
    </Sheet>
  );
}

function NewField({ onClose, onDirty, fields, initial }: { onClose: () => void; onDirty: () => void; fields: readonly Field[]; initial?: FieldStart | undefined }) {
  const t = useT('settings');
  const wsId = useWorkspaceId();
  const go = useGo();
  const name = useRef<HTMLInputElement>(null);
  const { run, error, busy } = useRun();
  const [label, setLabel] = useState(initial?.label ?? '');
  const [type, setType] = useState<FieldType>(initial?.type ?? 'list');
  const [options, setOptions] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);

  const missing = label.trim() === '';
  const duplicate = findDuplicateLabel(label, fields);
  const nameError = duplicate ? t('new.duplicate') : submitted && missing ? t('new.nameRequired') : undefined;

  // Con otro tipo ya no es el campo que se propuso: queda como uno cualquiera.
  const role = type === initial?.type ? initial.role : undefined;
  const create = async () => {
    setSubmitted(true);
    if (missing || duplicate) {
      name.current?.focus();
      return;
    }
    const r = await run(
      (c) => c.fields.create({ workspaceId: wsId, label: label.trim(), type, ...(role === undefined ? {} : { role }), ...(type === 'list' && options.length > 0 ? { options: options.map((o) => ({ label: o })) } : {}) }),
      (m) => ({ key: 'settings.new.created', params: { label: m.value.label } }),
    );
    if (!r.ok) return;
    onClose();
    go(`/e/${wsId}/ajustes/campos/${r.value.value.id}`);
  };

  return (
    <form
      className="set-new"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      {error === null ? null : <Banner tone="warn">{error}</Banner>}
      <FieldGroup>
        <FormField lead label={t('new.name')} error={nameError}>
          <Input ref={name} value={label} maxLength={60} onChange={(e) => { setLabel(e.currentTarget.value); onDirty(); }} autoComplete="off" autoFocus />
        </FormField>
      </FieldGroup>
      <Looks name={label.trim() || t('new.sample')} value={type} onChange={setType} />
      {type === 'list' ? (
        <FieldGroup title={t('new.options')}>
          <TextList label={t('new.options')} values={options} onChange={setOptions} placeholder={t('new.option')} maxLength={80} />
        </FieldGroup>
      ) : null}
      <div className="ui-sheet__save">
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
          {t('new.create')}
        </Button>
      </div>
    </form>
  );
}

/** «Lista» cierra: ocupa la fila entera y sus opciones salen justo debajo. */
const ORDER: readonly FieldType[] = [...FIELD_TYPES.filter((ft) => ft !== 'list'), 'list'];

/** Los cinco tipos, cada uno con la cara que tendrá al anotar. */
function Looks({ name, value, onChange }: { name: string; value: FieldType; onChange: (type: FieldType) => void }) {
  const t = useT('settings');
  const today = useToday();
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const face: Record<FieldType, ReactNode> = {
    text: <span className="set-look__line">{t('new.face.text')}</span>,
    number: <span className="set-look__line num">1,250</span>,
    date: (
      <span className="set-look__line num">
        {formatShortDate(today, today)}
        <Calendar aria-hidden="true" />
      </span>
    ),
    list: (
      <span className="set-look__line" data-pick="">
        {t('new.face.list')}
        <ChevronDown aria-hidden="true" />
      </span>
    ),
    bool: <span className="set-look__switch" />,
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const at = (i + step + ORDER.length) % ORDER.length;
    onChange(ORDER[at]!);
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus();
  };
  return (
    <div className="ui-fields">
      <div className="ui-fields__head">
        <p id={id} className="ui-fields__title">
          {t('new.type')}
        </p>
      </div>
      <div ref={group} role="radiogroup" aria-labelledby={id} className="set-looks">
        {ORDER.map((ft, i) => (
          <button key={ft} type="button" role="radio" aria-checked={ft === value} aria-label={t(`type.${ft}`)} tabIndex={ft === value ? 0 : -1} className="set-look" data-type={ft} onClick={() => onChange(ft)} onKeyDown={(e) => onKey(e, i)}>
            <span className="set-look__field" aria-hidden="true">
              <span className="set-look__label">{name}</span>
              {face[ft]}
            </span>
            <span className="set-look__type">{t(`type.${ft}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
