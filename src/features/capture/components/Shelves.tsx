// Lo que se pone en el estante (`Shelf`): categorías, cuentas, conceptos de antes y lo de siempre con su monto. Lo comparten
// Anotar y Transferencia, en el teléfono y en el panel de escritorio.
import { ClipboardPaste, LayoutGrid, Plus, Split } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../../../app/data/hooks';
import { categoryIn } from '../../../app/data/categories';
import { useUses } from '../../../app/data/pickers';
import { restOf, type PartLine } from '../../../app/record/split';
import type { AccountWithBalance, DescriptionSuggestion, Field, FieldOption, Id, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { ACCOUNT_ICON, AmountText, CategoryMark, Shelf, categoryLook } from '../../../ui';
import { useCurrency, useOptionCounts } from '../hooks';
import { onShelf, type EntryKind } from '../logic/entry';

type ListField = Field & { options: readonly FieldOption[] };

/** Siete y «Todas»: dos filas justas de cuatro. */
const TILES = 7;
/** Tres cuentas y «Todas», cada una con su saldo. */
const ACCOUNTS = 3;
/** Partes de un recibo dividido que caben. */
const PARTS = 3;

export interface CategoryShelfProps {
  field: ListField;
  kind: EntryKind;
  value: Id | null;
  onChange: (optionId: Id) => void;
  onClear: () => void;
  onMore: () => void;
  error?: ReactNode;
}

export function CategoryShelf({ field, kind, value, onChange, onClear, onMore, error }: CategoryShelfProps) {
  const t = useT('capture');
  const counts = useOptionCounts(field.id, kind);
  const options = field.options.filter((o) => (o.active && o.mergedIntoId === null) || o.id === value);
  return (
    <Shelf
      label={field.label}
      items={onShelf(options, counts, value, TILES).map((o) => ({ value: o.id, label: o.label, mark: <CategoryMark category={o} />, tint: categoryLook(o).tint }))}
      value={value}
      onChange={onChange}
      onClear={onClear}
      more={{ label: options.length > TILES ? t('shelf.all') : t('shelf.another'), icon: options.length > TILES ? LayoutGrid : Plus, onPress: onMore }}
      error={error}
    />
  );
}

export interface AccountShelfProps {
  label: string;
  accounts: readonly AccountWithBalance[];
  value: Id | null;
  onChange: (id: Id) => void;
  onMore: () => void;
}

export function AccountShelf({ label, accounts, value, onChange, onMore }: AccountShelfProps) {
  const t = useT('capture');
  const currency = useCurrency();
  const lent = useAuth().lent !== null;
  const uses = useUses({ by: 'account' });
  // Con cuatro justas no hace falta «Todas»: caben. Prestado no se crea ninguna.
  const all = accounts.length <= ACCOUNTS + (lent ? 1 : 0);
  const shown = onShelf(accounts, [...uses].map(([key, count]) => ({ key, count })), value, all ? accounts.length : ACCOUNTS);
  return (
    <Shelf
      shape="row"
      label={label}
      items={shown.map((a) => {
        const Icon = ACCOUNT_ICON[a.type];
        return { value: a.id, label: a.name, mark: <Icon aria-hidden="true" />, detail: <AmountText minor={a.balanceMinor} size="row" currency={currency} /> };
      })}
      value={value}
      onChange={onChange}
      more={all && lent ? undefined : { label: all ? t('shelf.newAccount') : t('shelf.all'), icon: all ? Plus : LayoutGrid, onPress: onMore }}
    />
  );
}

export interface ConceptShelfProps {
  suggestions: readonly DescriptionSuggestion[];
  fields: readonly ListField[];
  onPick: (s: DescriptionSuggestion) => void;
}

/** Los conceptos de antes, con el icono de su categoría, encima del teclado del sistema. */
export function ConceptShelf({ suggestions, fields, onPick }: ConceptShelfProps) {
  const t = useT('capture');
  return (
    <Shelf
      shape="row"
      className="cap-concepts"
      keepFocus
      label={t('shelf.concepts')}
      items={suggestions.map((s) => ({ value: s.description, label: s.description, mark: markOf(s, fields) }))}
      value={null}
      onChange={(description) => {
        const s = suggestions.find((x) => x.description === description);
        if (s !== undefined) onPick(s);
      }}
    />
  );
}

export interface StartShelfProps {
  often: ReadonlyArray<DescriptionSuggestion & { usualMinor: Minor }>;
  fields: readonly ListField[];
  onPick: (s: DescriptionSuggestion & { usualMinor: Minor }) => void;
}

/** Antes de la primera cifra: lo que se repite, con su monto. */
export function StartShelf({ often, fields, onPick }: StartShelfProps) {
  const t = useT('capture');
  const currency = useCurrency();
  if (often.length === 0) return null;
  return (
    <Shelf
      shape="row"
      className="cap-start"
      label={t('shelf.start')}
      items={often.map((s) => ({ value: s.description, label: s.description, mark: markOf(s, fields), detail: <AmountText minor={s.usualMinor} size="row" currency={currency} neutral /> }))}
      value={null}
      onChange={(description) => {
        const s = often.find((x) => x.description === description);
        if (s !== undefined) onPick(s);
      }}
    />
  );
}

export interface BesideProps {
  /** Escribir o pegar una frase, mientras no hay monto y si aquí se puede. */
  onText?: (() => void) | undefined;
  /** Lo ya anotado sin cerrar la hoja: cada monto con su signo. */
  tape?: readonly Minor[];
  /** De dónde salió el monto. */
  mark?: ReactNode;
}

/** Al otro lado del monto: rellenarlo todo con una frase, de dónde salió y cuánto va en esta tanda. */
export function Beside({ onText, tape = [], mark }: BesideProps) {
  const t = useT('capture');
  const currency = useCurrency();
  return (
    <div className="cap-beside">
      {mark}
      {onText === undefined ? null : (
        <button type="button" className="cap-paste ui-state" aria-label={t('text.open')} title={t('text.open')} onClick={onText}>
          <ClipboardPaste aria-hidden="true" />
          {tape.length === 0 ? <span aria-hidden="true">{t('text.open')}</span> : null}
        </button>
      )}
      {/* Con la marca de un papel puesta, la cuenta de la tanda se aparta: juntas, la marca parecía suya. */}
      {tape.length === 0 || mark ? null : (
        <span className="cap-tally">
          <span>{t('tally', { n: tape.length })}</span>
          <AmountText reveal minor={tape.reduce((sum, m) => sum + m, 0)} size="row" currency={currency} neutral />
        </span>
      )}
    </div>
  );
}

const markOf = (s: DescriptionSuggestion, fields: readonly ListField[]): ReactNode => <CategoryMark category={categoryIn(s.lastValues, fields as Field[]) ?? { label: s.description }} size="sm" />;

export interface DividedProps {
  lines: readonly PartLine[];
  totalMinor: Minor;
  category: ListField;
  onOpen: () => void;
}

/** Un recibo dividido, en el sitio de las categorías: cada parte con lo suyo. Tocarlo abre el reparto. */
export function Divided({ lines, totalMinor, category, onOpen }: DividedProps) {
  const t = useT('capture');
  const tCommon = useT('common');
  const currency = useCurrency();
  const shown = lines.length > PARTS ? lines.slice(0, PARTS - 1) : lines;
  return (
    <button type="button" className="cap-divided ui-state" aria-label={t('split.change', { n: lines.length })} onClick={onOpen}>
      {shown.map((l, i) => {
        const option = category.options.find((o) => o.id === l.optionId);
        // La primera parte se queda con lo que no llevan las demás.
        const minor = i === 0 ? restOf(totalMinor, lines) : l.minor;
        return (
          <span key={l.key} className="cap-divided__part">
            {option === undefined ? <span className="cap-divided__none"><Split aria-hidden="true" /></span> : <CategoryMark category={option} size="sm" />}
            <span className="cap-divided__name">{option?.label ?? tCommon('split.part', { n: i + 1 })}</span>
            {minor === null ? null : <AmountText minor={minor} currency={currency} neutral reveal symbol={false} />}
          </span>
        );
      })}
      {shown.length === lines.length ? null : <span className="cap-divided__more">{t('split.more', { n: lines.length - shown.length })}</span>}
    </button>
  );
}
