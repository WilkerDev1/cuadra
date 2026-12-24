// Elegir un dato para todas las filas, para una o para las marcadas: siempre la misma hoja. Elegir la cierra.
import { useEffect, useState } from 'react';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import type { FieldValue, Id, QuickKind } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { Button, DayShelf, FieldInput, Sheet } from '../../../ui';
import { isoToDmy, parseLooseDate } from '../logic/dates';
import { fieldValue } from '../logic/grid';
import { cellOf, narrow, type ListField } from '../logic/sheet';
import type { ManySheet } from './useManySheet';

export type PickWhat = { on: 'account'; to?: boolean } | { on: 'date' } | { on: 'field'; field: ListField };

export interface PickSheetProps {
  sheet: ManySheet;
  what: PickWhat | null;
  title: string;
  /** Lo que hay ahora, como en la celda. */
  value: string;
  /** Para qué tipo de fila: decide qué categorías salen. */
  kind?: QuickKind | undefined;
  onPick: (text: string) => void;
  /** Se puede quitar. */
  onClear?: (() => void) | undefined;
  onClose: () => void;
}

export function PickSheet({ what, title, onClear, onClose, ...rest }: PickSheetProps) {
  const t = useT('capture');
  return (
    <Sheet
      open={what !== null}
      onClose={onClose}
      title={title}
      height={what?.on === 'date' ? 'auto' : 'tall'}
      {...(onClear === undefined
        ? {}
        : {
            footer: (
              <Button variant="ghost" fullWidth onClick={() => { onClear(); onClose(); }}>
                {t('many.pick.none')}
              </Button>
            ),
          })}
    >
      {what === null ? null : <Body key={what.on === 'field' ? what.field.id : what.on} what={what} title={title} onClose={onClose} {...rest} />}
    </Sheet>
  );
}

function Body({ sheet, what, title, value, kind, onPick, onClose }: Omit<PickSheetProps, 'what' | 'onClear'> & { what: PickWhat }) {
  const pick = (text: string) => {
    onPick(text);
    onClose();
  };
  if (what.on === 'date') return <DayShelf posting label={title} today={sheet.today} value={parseLooseDate(value, sheet.today) ?? sheet.data.date} onChange={(iso) => pick(isoToDmy(iso))} />;
  if (what.on === 'account') return <Accounts sheet={sheet} title={title} value={value} onPick={pick} />;
  if (what.field.type === 'list') return <Options sheet={sheet} field={what.field} value={value} kind={kind} onPick={pick} />;
  return <Plain sheet={sheet} field={what.field} value={value} onPick={pick} />;
}

/** Lo recién creado llega a las listas un instante después de crearse: se espera a saber su nombre. */
function useNamed(find: (id: Id) => string | undefined, onPick: (text: string) => void): (id: Id) => void {
  const [wanted, setWanted] = useState<Id | null>(null);
  const name = wanted === null ? undefined : find(wanted);
  useEffect(() => {
    if (name === undefined) return;
    setWanted(null);
    onPick(name);
  }, [name]);
  return setWanted;
}

function Accounts({ sheet, title, value, onPick }: { sheet: ManySheet; title: string; value: string; onPick: (text: string) => void }) {
  const choose = useNamed((id) => sheet.accounts.find((a) => a.id === id)?.name, onPick);
  return <AccountPicker layout="inline" label={title} accounts={sheet.accounts} value={sheet.accounts.find((a) => a.name === value)?.id ?? null} onChange={choose} />;
}

function Options({ sheet, field, value, kind, onPick }: { sheet: ManySheet; field: ListField; value: string; kind: QuickKind | undefined; onPick: (text: string) => void }) {
  const fresh = sheet.fields.find((f) => f.id === field.id) ?? field;
  const choose = useNamed((id) => fresh.options.find((o) => o.id === id)?.label, onPick);
  const shown = kind === undefined ? fresh : narrow(fresh, kind);
  const now = fieldValue(shown, value, sheet.ctx);
  return (
    <OptionPicker
      layout="inline"
      label={field.label}
      field={shown}
      value={now !== undefined && now !== 'bad' && now.type === 'list' ? now.optionId : null}
      onChange={choose}
      {...(kind === 'income' || kind === 'expense' ? { kinds: [kind] } : {})}
    />
  );
}

function Plain({ sheet, field, value, onPick }: { sheet: ManySheet; field: ListField; value: string; onPick: (text: string) => void }) {
  const t = useT('capture');
  const start = fieldValue(field, value, sheet.ctx);
  const [now, setNow] = useState<FieldValue | undefined>(start === 'bad' ? undefined : start);
  return (
    <form
      className="bt-plain"
      onSubmit={(e) => {
        e.preventDefault();
        onPick(now === undefined ? '' : cellOf(field, now, tGlobal('ui.yes'), tGlobal('ui.no')));
      }}
    >
      <FieldInput field={field} value={now} today={sheet.today} onChange={setNow} />
      <Button type="submit" variant="filled" size="lg" fullWidth>
        {t('done')}
      </Button>
    </form>
  );
}
