// Las filas de Ajustes. Todas viven en una `List`: se pueden mezclar con `ListItem` (lo que abre otra pantalla).
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import type { Id } from '../../core';
import { useT } from '../../i18n';
import { ButtonGroup, ChoiceTiles, cx, List, Select, Switch, type GroupOption } from '../../ui';
import { settingDef } from '../registry/hooks';
import type { SettingDef } from '../registry/types';
import { useBreakpoint } from '../state/breakpoint';
import { useSettingsSpace } from './space';

export interface SettingGroupProps {
  /** Sin título cuando es el único grupo de la pantalla. */
  title?: ReactNode;
  /** A la derecha del título: un botón de texto. */
  action?: ReactNode;
  /** Una consecuencia que no se ve en la pantalla. Una línea. */
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Un grupo de filas con su nombre encima. */
export function SettingGroup({ title, action, note, children, className }: SettingGroupProps) {
  const id = useId();
  return (
    <section className={cx('ajgroup', className)} aria-labelledby={title === undefined ? undefined : id}>
      {title === undefined ? null : (
        <div className="ajgroup__head">
          <h2 id={id} className="ajgroup__title">
            {title}
          </h2>
          {action}
        </div>
      )}
      <List>{children}</List>
      {note === undefined ? null : <p className="ajgroup__note">{note}</p>}
    </section>
  );
}

interface RowProps {
  title: ReactNode;
  hint?: ReactNode | undefined;
  icon?: LucideIcon | undefined;
  /** La fila que se buscó: entra a la vista y se señala un momento. */
  anchor?: string | undefined;
  className?: string | undefined;
}

/** Se llegó aquí buscando este ajuste: se pone a la vista, con el foco dentro y señalado un momento. */
function useArrival(anchor: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const { state } = useLocation() as { state: { setting?: string } | null };
  const arrived = anchor !== undefined && state?.setting === anchor;
  useEffect(() => {
    if (!arrived) return;
    const el = ref.current;
    // Un tic después del marco, que lleva el foco al título de la pantalla nueva.
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        el?.scrollIntoView({ block: 'center' });
        el?.querySelector<HTMLElement>('input, select, button:not([tabindex="-1"])')?.focus({ preventScroll: true });
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [arrived]);
  return { ref, 'data-arrived': arrived ? '' : undefined };
}

/** Encender y apagar: toda la fila es el interruptor. */
export function SwitchRow({ title, hint, icon: Icon, anchor, checked, disabled, onChange, className }: RowProps & { checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div role="listitem" className={cx('ajrow ajrow--switch', className)} {...useArrival(anchor)}>
      {Icon === undefined ? null : <Icon aria-hidden="true" className="ajrow__icon" />}
      <Switch label={title} {...(hint === undefined ? {} : { description: hint })} checked={checked} disabled={disabled} onChange={onChange} />
    </div>
  );
}

/** Una cosa que se hace desde la fila: a la derecha, su botón. */
export function ControlRow({ title, hint, icon: Icon, anchor, className, children }: RowProps & { children: ReactNode }) {
  return (
    <div role="listitem" className={cx('ajrow', className)} {...useArrival(anchor)}>
      {Icon === undefined ? null : <Icon aria-hidden="true" className="ajrow__icon" />}
      <span className="ajrow__text">
        <span className="ajrow__title">{title}</span>
        {hint === undefined ? null : <span className="ajrow__hint">{hint}</span>}
      </span>
      <div className="ajrow__control">{children}</div>
    </div>
  );
}

/** Elegir una: de 2 a 5, a la vista; más, en su lista. Si no cabe al lado, baja entera. */
export function ChoiceRow<V extends string>({ options, value, onChange, disabled, ...row }: RowProps & { title: string; options: readonly GroupOption<V>[]; value: V | undefined; onChange: (value: V) => void; disabled?: boolean }) {
  return (
    <ControlRow {...row} className={cx('ajrow--choice', row.className)}>
      {options.length > 5 ? (
        <Select
          aria-label={row.title}
          disabled={disabled}
          options={options.map((o) => ({ value: o.value, label: String(o.label) }))}
          value={value ?? ''}
          onChange={(v) => onChange(v as V)}
        />
      ) : (
        <ButtonGroup label={row.title} options={disabled === true ? options.map((o) => ({ ...o, disabled })) : options} value={value ?? ('' as V)} onChange={onChange} />
      )}
    </ControlRow>
  );
}

/** Un ajuste del registro, pintado por su id. Es el mismo en su pantalla y en el buscador. */
export function SettingRow({ id }: { id: string }) {
  const def = settingDef(id);
  const wsId = useSettingsSpace()?.id;
  return <DefRow def={def} wsId={wsId} anchor={id} />;
}

export function DefRow({ def, wsId, path, anchor, icon }: { def: SettingDef; wsId: Id | undefined; path?: string; anchor?: string; icon?: LucideIcon }) {
  const t = useT();
  useBreakpoint(); // `available` puede depender del ancho (la barra del teléfono)
  if (def.available?.() === false || def.control === undefined) return null;
  const hint = path ?? (def.hintKey === undefined ? undefined : t(def.hintKey));
  const row = { title: t(def.labelKey), hint, anchor, icon };
  return def.control.kind === 'switch' ? <DefSwitch key={def.id} control={def.control} wsId={wsId} row={row} /> : <DefChoice key={def.id} control={def.control} wsId={wsId} row={row} />;
}

type RowOf = RowProps & { title: string };
function DefSwitch({ control, wsId, row }: { control: Extract<SettingDef['control'], { kind: 'switch' }>; wsId: Id | undefined; row: RowOf }) {
  const { use: useControl } = control;
  const [on, set] = useControl(wsId);
  return <SwitchRow {...row} checked={on === true} disabled={on === undefined} onChange={set} />;
}
function DefChoice({ control, wsId, row }: { control: Extract<SettingDef['control'], { kind: 'choice' }>; wsId: Id | undefined; row: RowOf }) {
  const t = useT();
  const { use: useControl } = control;
  const [value, set] = useControl(wsId);
  const name = useId();
  if (control.options.some((o) => o.picture !== undefined)) {
    const tiles = control.options.map(({ value: v, labelKey, picture: Picture }) => ({ value: v, label: t(labelKey), ...(Picture === undefined ? {} : { picture: <Picture /> }) }));
    return (
      <ControlRow {...row} title={<span id={name}>{row.title}</span>} className="ajrow--choice ajrow--picture">
        <ChoiceTiles labelledBy={name} options={tiles} value={value ?? null} onChange={set} />
      </ControlRow>
    );
  }
  const options = control.options.map((o) => ({ value: o.value, label: t(o.labelKey), ...(o.icon === undefined ? {} : { icon: o.icon }) }));
  if (value !== undefined && control.otherKey !== undefined && !options.some((o) => o.value === value)) options.push({ value, label: t(control.otherKey, { n: Number(value) }) });
  return <ChoiceRow {...row} options={options} value={value} onChange={set} disabled={value === undefined} />;
}
