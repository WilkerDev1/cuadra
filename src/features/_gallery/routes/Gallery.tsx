// Galería del sistema de diseño (#/_ui): cada pieza con sus estados, en claro y en oscuro a la vez.
// Los datos son de ejemplo. Si cambias una pieza de src/ui, compruébala aquí.
import { useId, useState, type ReactNode } from 'react';
import { ArrowLeft, Ban, Check, Copy, Download, Droplets, Eye, History, House, Landmark, Layers, LayoutGrid, Lock, Pencil, Plus, Search, Smartphone, Split, Tag, Trash2, UserRound, Wallet } from 'lucide-react';
import { useSearchParams } from 'react-router';
import type { DateRange, FieldValue, TxKind } from '../../../core/types';
import { useT } from '../../../i18n';
import {
  Agenda, ACCOUNT_ICON, AccountChip, AccountMark, AmountKeypad, AmountText, Banner, Bars, Button, ButtonGroup, Card, Checkbox, Chip, ChoiceTiles, Combobox, CountHead, DateField, DateRulesProvider, DayShelf, DEFAULT_CURRENCY,
  Detail, DetailData, DetailHistory, Dialog, Disclosure, DoneMark, DoubleRule, EditableRows, EditableValue, EmptyState, Fab, Field, FieldAction, FieldGroup, FieldInput, FilterChips, HeroAmount,
  CategoryMark, categoryLook, DayStrip, YearStrip, IconButton, InfoTip, InOut, Input,
  KIND_TONE, KindBadge, Ladder, Line, List, ListGroup, ListItem, LinkTile, LinkTiles, LoadingIndicator, LongList, Menu, Meter, MonthBars, MovementRow, PageCreateButton, PageHeader, Hole,
  PeriodPicker, PersonMark, Piece, Pieces, Progress, Projection, Radio, Select, SelectionBar, Sheet, Shelf, Skeleton, Slider, SpaceMark, Sparkline, SplitButton, Stamp, StampSlot, sortRows,
  StartLead, SumBand, SumBands, Switch, Table, Textarea, TextList, TintMark, ToastProvider, Toolbar, Total, WideRow, Wordmark, useToast, type ButtonSize, type ButtonVariant,
  type ComboOption, type StartTile, type StripDay, type SumPart, type TableColumn, type TableSort, ToggleGrid, MoneyPath, RhythmBars, type RhythmRange, River, Road, Steps, Strata, TwoSides,
  Trend, PencilCard, PencilEntry, PencilOpen, PencilRow, PencilRows, type PencilState,
} from '../../../ui';
import { Related } from '../../../app/registry/related';
import { TaskFrame, useTask } from '../../../app/registry/task';
import { useListKeys } from '../../../app/state/useListKeys';
import { useSelection } from '../../../app/state/useSelection';
import { AHEAD, BARS, FIELDS, FLOWS, LINE, RHYTHM, ROWS, SPARK, TODAY } from './sample';
import '../gallery.css';

const noop = () => {};
const THOUSANDS = Array.from({ length: 2000 }, (_, i) => i);
const DOP = DEFAULT_CURRENCY;
const LOWEST = AHEAD.reduce((a, b) => (b.balanceMinor < a.balanceMinor ? b : a));
const MENU = [
  { id: 'v', label: 'Ver', icon: Eye, onSelect: noop },
  { id: 'e', label: 'Editar', icon: Pencil, onSelect: noop },
  { id: 'd', label: 'Duplicar', icon: Copy, onSelect: noop },
  { id: 'a', label: 'Anular', icon: Ban, tone: 'danger' as const, onSelect: noop },
];

function Row({ label, children, column }: { label?: string; children: ReactNode; column?: boolean }) {
  return (
    <div className="gal-demo">
      {label === undefined ? null : <p className="t-meta">{label}</p>}
      <div className={column === true ? 'gal-column' : 'gal-row'}>{children}</div>
    </div>
  );
}

const ROLES = [
  ['page', 'on-surface'], ['card', 'on-surface'], ['surface-container-high', 'on-surface'], ['surface-container-highest', 'on-surface-variant'],
  ['primary', 'on-primary'], ['primary-container', 'on-primary-container'], ['secondary-container', 'on-secondary-container'], ['tertiary-container', 'on-tertiary-container'],
  ['highlight', 'on-highlight'], ['forest', 'on-forest'], ['inverse-surface', 'inverse-on-surface'], ['outline-variant', 'on-surface'],
  ['in', 'on-in'], ['in-container', 'on-in-container'], ['out', 'on-out'], ['out-container', 'on-out-container'],
  ['transfer', 'on-transfer'], ['transfer-container', 'on-transfer-container'], ['warn', 'on-warn'], ['warn-container', 'on-warn-container'],
] as const;

function Colors() {
  return (
    <>
      <div className="gal-roles">
        {ROLES.map(([bg, fg]) => (
          <span key={bg} style={{ background: bg === 'page' || bg === 'card' ? `var(--${bg})` : `var(--c-${bg})`, color: `var(--c-${fg})` }}>
            {bg}
          </span>
        ))}
      </div>
      <div className="gal-tints">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <span key={n} style={{ background: `var(--tint-${n}-container)` }}>
            <i style={{ background: `var(--tint-${n})` }} />
          </span>
        ))}
      </div>
    </>
  );
}

function Shapes() {
  return (
    <div className="gal-shapes">
      {['xs', 'sm', 'md', 'lg', 'lg-inc', 'xl', 'xl-inc', 'xxl', 'full'].map((s) => (
        <span key={s} style={{ borderRadius: `var(--shape-${s})` }}>
          {s}
        </span>
      ))}
    </div>
  );
}

function Typography() {
  const sizes = ['display-sm', 'headline-lg', 'headline-md', 'headline-sm', 'title-lg', 'title-md', 'body-lg', 'body-md', 'label-lg', 'label-sm'];
  return (
    <div className="gal-column">
      {sizes.map((s) => (
        <p key={s} className="gal-type" style={{ font: `var(--type-${s})` }}>
          Movimientos <b style={{ font: `var(--type-${s}-em)` }}>Movimientos</b> <span className="t-meta">{s}</span>
        </p>
      ))}
      <p className="gal-figures num">
        1,111,111.11{'\n'}8,098,760.90{'\n'}
        <b>4,040,404.04</b>
      </p>
    </div>
  );
}

function Buttons() {
  const [pressed, setPressed] = useState(true);
  const variants: Array<[ButtonVariant, string]> = [['primary', 'Guardar'], ['filled', 'Aplicar'], ['secondary', 'Editar'], ['ghost', 'Cancelar'], ['danger', 'Anular']];
  return (
    <>
      <Row>
        {variants.map(([v, text]) => (
          <Button key={v} variant={v}>
            {text}
          </Button>
        ))}
      </Row>
      <Row label="Tamaños y estados">
        {(['sm', 'md', 'lg'] as ButtonSize[]).map((s) => (
          <Button key={s} size={s} variant="filled" icon={Check}>
            {s}
          </Button>
        ))}
        <Button loading>Guardando</Button>
        <Button disabled disabledReason="Añade una fila.">
          Anotar
        </Button>
      </Row>
      <Row label="Partido, icono y conmutador">
        <SplitButton icon={Download} onClick={noop} menuLabel="Otras formas de exportar" items={[{ id: 'x', label: 'Excel', onSelect: noop }, { id: 'c', label: 'CSV', onSelect: noop }]}>
          Exportar
        </SplitButton>
        <IconButton label="Buscar" icon={Search} />
        <IconButton label="Copiar" icon={Copy} variant="secondary" />
        <IconButton label="Bloquear" icon={Lock} variant="filled" />
        <IconButton label="Marcar" icon={Tag} selected={pressed} onClick={() => setPressed(!pressed)} />
        <IconButton label="Quitar" icon={Trash2} disabled />
      </Row>
      <Row label="Anotar: tocar anota; mantener pulsado abre el menú">
        <Fab
          label="Anotar"
          icon={Plus}
          onPress={noop}
          items={[
            { id: 'i', label: 'Entrada', icon: Plus, shortcut: 'E', onSelect: noop },
            { id: 'o', label: 'Salida', icon: Plus, shortcut: 'S', onSelect: noop },
            { id: 't', label: 'Transferencia', icon: Plus, shortcut: 'T', onSelect: noop },
          ]}
        />
        <Fab label="Anotar" icon={Plus} extended={false} onPress={noop} />
      </Row>
      <Row label="Crear algo en una pantalla: flota en la esquina">
        <PageCreateButton at="float" create={{ label: 'Nuevo fijo', onSelect: noop }} />
        <PageCreateButton at="float" create={{ label: 'Nueva factura', onSelect: noop, moreLabel: 'Otras formas de facturar', more: [{ id: 'q', label: 'Nueva cotización', icon: Plus, onSelect: noop }] }} />
        <PageCreateButton at="bar" create={{ label: 'Nuevo fijo', short: 'Fijo', onSelect: noop }} />
        <PageCreateButton at="bar" create={{ label: 'Nueva factura', short: 'Factura', onSelect: noop, moreLabel: 'Otras formas de facturar', more: [{ id: 'q', label: 'Nueva cotización', icon: Plus, onSelect: noop }] }} />
      </Row>
      <Row label="Barra de herramientas">
        <Toolbar label="Acciones de lo marcado" lead="3 marcados">
          <IconButton label="Etiquetar" icon={Tag} />
          <IconButton label="A un lote" icon={Layers} />
          <IconButton label="Anular" icon={Ban} />
        </Toolbar>
      </Row>
    </>
  );
}

function Choices() {
  const [period, setPeriod] = useState('mes');
  const [kind, setKind] = useState<TxKind>('expense');
  const [chip, setChip] = useState('Materiales');
  const [on, setOn] = useState(true);
  const [more, setMore] = useState(60_000);
  const [radio, setRadio] = useState('a');
  const name = useId();
  const [tiles, setTiles] = useState<string[]>(['agua']);
  return (
    <>
      <h3 id={`${name}-tiles`} className="t-title-sm">
        Respuestas a pantalla completa
      </h3>
      <ChoiceTiles multiple labelledBy={`${name}-tiles`} columns={3} value={tiles} onChange={setTiles} options={[{ value: 'casa', label: 'Alquiler', icon: House }, { value: 'agua', label: 'Agua', icon: Droplets }, { value: 'tel', label: 'Teléfono', icon: Smartphone }]} />
      <LinkTiles label="Sitios a los que ir">
        <LinkTile icon={House} label="Alquiler" current href="#" onOpen={noop} />
        <LinkTile icon={Droplets} label="Agua" href="#" onOpen={noop} />
        <LinkTile icon={Plus} label="Nuevo espacio" onOpen={noop} />
      </LinkTiles>
      <Row label="Grupo conectado: una entre pocas">
        <ButtonGroup label="Periodo" value={period} onChange={setPeriod} options={[{ value: 'mes', label: 'Mes' }, { value: 'tri', label: 'Trimestre' }, { value: 'ano', label: 'Año' }]} />
      </Row>
      <ButtonGroup
        fullWidth
        label="Tipo"
        value={kind}
        onChange={setKind}
        options={[{ value: 'income', label: 'Entrada', tone: KIND_TONE.income }, { value: 'expense', label: 'Salida', tone: KIND_TONE.expense }, { value: 'transfer', label: 'Transferencia', tone: KIND_TONE.transfer }]}
      />
      <Row label="Chips">
        {['Materiales', 'Servicios', 'Nómina'].map((c) => (
          <Chip key={c} selected={c === chip} onClick={() => setChip(c)}>
            {c}
          </Chip>
        ))}
        <Chip variant="filter" value="Caja" onRemove={noop}>
          Cuenta:
        </Chip>
        <Chip variant="info" icon={Lock}>
          Cerrado
        </Chip>
      </Row>
      <Card>
        <Switch label="Bloquear al salir" description="Pide la contraseña al volver" checked={on} onChange={setOn} />
        <Switch label="Avisar de cierres" checked={!on} onChange={(v) => setOn(!v)} />
        <Checkbox label="Incluir anulados" defaultChecked />
        <Checkbox label="Todas las cuentas" indeterminate />
        <Checkbox label="No disponible" disabled />
        <fieldset>
          <legend className="visually-hidden">Copia</legend>
          <Radio name={name} label="Cada semana" checked={radio === 'a'} onSelect={() => setRadio('a')} />
          <Radio name={name} label="Cada mes" description="Solo si hubo cambios" checked={radio === 'b'} onSelect={() => setRadio('b')} />
        </fieldset>
        <Slider label="Si pones más en cada cuota" value={more} max={200_000} step={10_000} says={`${more / 100} pesos más`} onChange={setMore} />
      </Card>
    </>
  );
}

const PAY = [
  { value: 'cash', label: 'Contado' },
  { value: 'credit', label: 'Fiado' },
] as const;
/** Siete y «Todas»: dos filas justas de cuatro. */
const SHELF = ['Supermercado', 'Transporte', 'Luz', 'Alquiler', 'Salud', 'Restaurantes', 'Nómina'].map((label, i) => ({ label, color: `tint-${i + 1}` }));
const MANY = ['Comida', 'Transporte', 'Materiales', 'Nómina', 'Alquiler', 'Luz y agua', 'Teléfono', 'Reparaciones', 'Impuestos', 'Otros'].map((label, i) => ({ value: `c${i}`, label }));
const FEW = [
  { value: 'caja', label: 'Caja', icon: ACCOUNT_ICON.cash, hint: 'Efectivo' },
  { value: 'banco', label: 'Banco Popular', icon: ACCOUNT_ICON.bank, hint: 'Cuenta corriente' },
  { value: 'tarjeta', label: 'Tarjeta de crédito', icon: ACCOUNT_ICON.card, hint: 'Corta el 20' },
];

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => (i === 30 ? { value: '31', label: 'Último día', span: 5 } : { value: String(i + 1), label: `Día ${i + 1}`, short: String(i + 1) }));

/** Un formulario entero, como se compone: el protagonista, un bloque por asunto y las parejas de dos en dos. */
function Fields() {
  const [date, setDate] = useState(TODAY);
  const [due, setDue] = useState('2026-12-11');
  const [amount, setAmount] = useState('12500');
  const [account, setAccount] = useState('caja');
  const [category, setCategory] = useState('');
  const [phone, setPhone] = useState('809555');
  const [taxId, setTaxId] = useState('1-01-01063-2');
  const [pay, setPay] = useState<'cash' | 'credit'>('credit');
  const [note, setNote] = useState('Entregar en la obra antes del mediodía.\nPreguntar por el encargado.');
  const [on, setOn] = useState(true);
  const [picking, setPicking] = useState(false);
  const [usual, setUsual] = useState<string | null>('Supermercado');
  const [shelfDay, setShelfDay] = useState(TODAY);
  const [day, setDay] = useState('15');
  const [days, setDays] = useState<number[]>([1, 3]);
  const [values, setValues] = useState<Record<string, FieldValue | undefined>>({ 'f-qty': { type: 'number', value: 40 } });
  const [options, setOptions] = useState<string[]>(['Obra norte', 'Obra sur', 'Taller']);
  const [lines, setLines] = useState([{ id: 'l1', name: 'Cemento gris', price: '450' }, { id: 'l2', name: '', price: '' }]);
  const put = (id: string, change: { name?: string; price?: string }) =>
    setLines((all) => {
      const next = all.map((l) => (l.id === id ? { ...l, ...change } : l));
      return next.at(-1)?.name === '' ? next : [...next, { id: crypto.randomUUID(), name: '', price: '' }];
    });
  return (
    <DateRulesProvider value={{ weekStart: 1, closedThrough: '2026-10-31' }}>
      <div className="gal-forms">
        <div className="gal-column">
          <FieldGroup>
            <Field label="Monto" lead>
              <Input prefix="RD$" className="num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} />
            </Field>
            <Field label="Fecha" half>
              <DateField value={date} onChange={setDate} today={TODAY} posting />
            </Field>
            <Field label="Vence" half>
              <DateField value={due} onChange={setDue} today={TODAY} min={date} future="ok" quick={false} clearable />
            </Field>
            <Field label="Cuenta" half="wide">
              <Select value={account} onChange={setAccount} options={FEW} />
            </Field>
            <Field label="Categoría" half="wide">
              <Select value={category} placeholder="Sin categoría" onChange={setCategory} options={MANY} onCreate={noop} />
            </Field>
            <Field label="Forma de pago">
              <ButtonGroup label="Forma de pago" options={PAY} value={pay} onChange={setPay} />
            </Field>
            <Field label="Nota" aside="opcional">
              <Textarea value={note} onChange={(e) => setNote(e.currentTarget.value)} />
            </Field>
            <Switch label="Repetir cada mes" checked={on} onChange={setOn} />
          </FieldGroup>
        </div>
        <div className="gal-column">
          <FieldGroup title="Estados">
            <Field label="Vacío" help="Sale en el informe.">
              <Input placeholder="Compra de cemento" />
            </Field>
            <Field label="Monto" error="Escribe un monto mayor que cero.">
              <Input prefix="RD$" className="num" defaultValue="0.00" />
            </Field>
            <Field label="Fecha" half lock="Mes cerrado hasta el 31 oct">
              <DateField value="2026-10-15" onChange={noop} today={TODAY} />
            </Field>
            <Field label="Cuenta" half>
              <Select value="caja" disabled onChange={noop} options={FEW} />
            </Field>
            <Field label="Teléfono" half="wide">
              <Input type="tel" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} />
            </Field>
            <Field label="RNC o cédula" half="wide">
              <Input format="taxId" value={taxId} onChange={(e) => setTaxId(e.currentTarget.value)} />
            </Field>
          </FieldGroup>
          <FieldGroup title="En fila: lo de un lote" row>
            <Field label="Lote">
              <Input placeholder="Semana 48" />
            </Field>
            <Field label="Cuenta">
              <Select value={account} onChange={setAccount} options={FEW} />
            </Field>
            <Field label="Forma de pago">
              <ButtonGroup label="Forma de pago del lote" options={PAY} value={pay} onChange={setPay} />
            </Field>
          </FieldGroup>
          <FieldGroup title="Con una acción, y con la lista aparte">
            <Field label="Categoría" aside={<FieldAction aria-label="Dividir entre categorías">Dividir</FieldAction>}>
              <Select value={category} placeholder="Sin categoría" onChange={setCategory} options={MANY} />
            </Field>
            <Field label="Desde" aside={picking ? 'Lista abierta' : undefined}>
              <Select value={account} onChange={setAccount} options={FEW} panel={{ open: picking, toggle: () => setPicking((v) => !v) }} />
            </Field>
            <Field label="Contraseña">
              <Input type="password" defaultValue="una frase de ejemplo" />
            </Field>
          </FieldGroup>
          <FieldGroup title="En rejilla">
            <Field label="Qué día">
              <Select columns={7} value={day} onChange={setDay} options={MONTH_DAYS} />
            </Field>
            <Field label="Qué días">
              <ToggleGrid label="Qué días" columns={7} value={days} onChange={setDays} options={['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((label, i) => ({ value: i + 1, label }))} />
            </Field>
          </FieldGroup>
          <p className="t-meta">El estante: lo de siempre a un toque, por su dibujo</p>
          <Shelf
            label="Categorías de siempre"
            items={SHELF.map((c) => ({ value: c.label, label: c.label, mark: <CategoryMark category={c} />, tint: categoryLook(c).tint }))}
            value={usual}
            onChange={setUsual}
            onClear={() => setUsual(null)}
            more={{ label: 'Todas', icon: LayoutGrid, onPress: noop }}
          />
          <Shelf
            shape="row"
            label="Cuentas"
            items={[
              { value: 'efectivo', label: 'Efectivo', mark: <Wallet aria-hidden="true" />, detail: <AmountText minor={1_245_000} size="row" currency={DOP} /> },
              { value: 'banco', label: 'Banco Popular', mark: <Landmark aria-hidden="true" />, detail: <AmountText minor={8_730_050} size="row" currency={DOP} /> },
            ]}
            value="efectivo"
            onChange={noop}
          />
          <DayShelf label="Fecha" value={shelfDay} today={TODAY} onChange={setShelfDay} />
          <FieldGroup title="Con icono, todos o ninguno">
            <Field label="Concepto" icon={Tag}>
              <Input placeholder="Qué fue" />
            </Field>
            <Field label="Quién" icon={UserRound}>
              <Input placeholder="Nombre o negocio" />
            </Field>
          </FieldGroup>
        </div>
        <div className="gal-column">
          <p className="t-meta">Una lista de textos</p>
          <TextList label="Opciones" values={options} onChange={setOptions} placeholder="Escribe otra opción" />
          <p className="t-meta">Filas con varios datos: el concepto se escribe y sugiere. La primera no se quita.</p>
          <EditableRows label="Conceptos" rows={lines.slice(0, -1)} blank={lines.at(-1)!} keep={(row) => row.id === lines[0]!.id} onChange={(rows) => setLines([...rows, lines.at(-1)!])}>
            {(line) => (
              <div className="gal-line">
                <Field label="Concepto">
                  <Combobox options={MANY} value={null} text={line.name} onText={(name) => put(line.id, { name })} onChange={(id) => put(line.id, { name: MANY.find((m) => m.value === id)?.label ?? '' })} />
                </Field>
                <Field label="Precio">
                  <Input className="num" inputMode="decimal" value={line.price} onChange={(e) => put(line.id, { price: e.currentTarget.value })} />
                </Field>
              </div>
            )}
          </EditableRows>
          <p className="t-meta">Sueltos, sin rótulo encima</p>
          <Input aria-label="Concepto" placeholder="Compra de cemento" />
          <Input type="search" aria-label="Buscar" placeholder="Buscar" />
          <Row>
            <Select aria-label="Agrupar por" value="caja" onChange={noop} options={FEW} />
            <Button variant="secondary">Aplicar</Button>
          </Row>
        </div>
        <div className="gal-column">
          <p className="t-meta">En una fila de filtros</p>
          <div className="gal-filters">
            <DateField size="chip" aria-label="Desde" value={date} onChange={setDate} today={TODAY} clearable />
            <DateField size="chip" aria-label="Hasta" value="" onChange={noop} today={TODAY} />
            <Select size="chip" aria-label="Cuenta" placeholder="Cuenta" value={account} onChange={setAccount} options={FEW} />
            <Select size="chip" aria-label="Categoría" placeholder="Categoría" value={category} onChange={setCategory} options={MANY} />
          </div>
          <p className="t-meta">Campos propios de un espacio</p>
          <FieldGroup>
            {FIELDS.map((f) => (
              <FieldInput key={f.id} field={f} today={TODAY} value={values[f.id]} onChange={(v) => setValues((s) => ({ ...s, [f.id]: v }))} />
            ))}
          </FieldGroup>
        </div>
      </div>
    </DateRulesProvider>
  );
}

/** Por su nombre, por la clave de su plantilla, con color propio y sin reconocer. */
const CATEGORIES = [{ label: 'Colmado' }, { label: 'Luz' }, { label: 'Gasolina' }, { label: 'Lo de la distribuidora', key: 'mercancia' }, { label: 'Hielo', color: '#8a3ffc' }, { label: 'Zurrapa' }];
const ACCOUNTS = [
  { value: 'caja', label: 'Caja', icon: ACCOUNT_ICON.cash, uses: 90, detail: <AmountText currency={DOP} minor={2_845_000} size="row" /> },
  { value: 'banco', label: 'Banco Popular', icon: ACCOUNT_ICON.bank, uses: 40, detail: <AmountText currency={DOP} minor={18_420_050} size="row" /> },
  { value: 'tarjeta', label: 'Tarjeta de crédito', icon: ACCOUNT_ICON.card, uses: 12, detail: <AmountText currency={DOP} minor={-1_290_000} size="row" /> },
];
const PEOPLE: ComboOption[] = ['Distribuidora Norte', 'Ferretería Central', 'Colmado Los Primos', 'Transporte Peña', 'Electricidad del Este'].map((label, i) => ({
  value: `p${i}`, label, uses: 9 - i, mark: <PersonMark id={`p${i}`} name={label} />, hint: `Última vez, hace ${i + 2} días`, detail: <AmountText currency={DOP} minor={(i + 1) * 385_000} size="row" />,
}));

function Finders() {
  const [account, setAccount] = useState<string | null>('caja');
  const [person, setPerson] = useState<string | null>(null);
  const [people, setPeople] = useState(PEOPLE);
  const [inline, setInline] = useState<string | null>('banco');
  return (
    <div className="gal-fields">
      <Field label="Cuenta">
        <Combobox options={ACCOUNTS} value={account} onChange={setAccount} onClear={() => setAccount(null)} />
      </Field>
      <Field label="Persona" help="Escribe un nombre nuevo, o uno con una letra cambiada.">
        <Combobox
          options={people}
          value={person}
          onChange={setPerson}
          onClear={() => setPerson(null)}
          onCreate={(label) => {
            setPeople((list) => [...list, { value: label, label, uses: 0 }]);
            setPerson(label);
          }}
        />
      </Field>
      <Combobox layout="inline" featured={4} label="Quién" options={people} value={person} onChange={setPerson} onCreate={noop} />
      <Combobox layout="inline" label="Cuenta" options={ACCOUNTS} value={inline} onChange={setInline} onCreate={noop} />
    </div>
  );
}

/** Seleccionar, barra y teclas, sobre las mismas filas de ejemplo. */
function Marking() {
  const [voided, setVoided] = useState<readonly string[]>([]);
  const rows = ROWS.map((r) => ({ ...r, voided: r.voided === true || voided.includes(r.id) }));
  const [log, setLog] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const selection = useSelection(rows.map((r) => r.id), { total: 812 });
  const keys = useListKeys({ rows: rows.map((r) => r.id), selection, actions: { c: (ids) => setLog(`Categoría de ${ids.length}`), a: (ids) => setVoided((all) => [...all, ...ids]) } });
  const net = rows.filter((r) => selection.has(r.id) && !r.voided).reduce((sum, r) => sum + (r.kind === 'income' ? r.minor : r.kind === 'expense' ? -r.minor : 0), 0);
  return (
    <>
      <Row>
        <Button variant="secondary" icon={Check} onClick={selection.start}>
          Seleccionar
        </Button>
        <span className="t-meta">{log}</span>
      </Row>
      <div ref={keys.ref} {...selection.listProps}>
        <List label="Para marcar">
          {rows.map((r) => (
            <MovementRow currency={DOP} key={r.id} rowId={r.id} mark={selection.mark(r.id)} title={r.title} meta={[r.category, r.account]} kind={r.kind} minor={r.minor} voided={r.voided} selected={open === r.id} onOpen={() => setOpen(r.id)} actions={MENU} />
          ))}
        </List>
      </div>
      <Row label="Barra de lo marcado" column>
        <SelectionBar currency={DOP}
          count={selection.active ? selection.count : 5}
          netMinor={selection.active ? net : -342_000}
          offer={selection.offer === null ? null : { count: selection.offer, onAccept: selection.markAll }}
          actions={[
            { id: 'c', label: 'Categoría', icon: Tag, onSelect: noop },
            { id: 'p', label: 'Persona', icon: UserRound, onSelect: noop },
          ]}
          more={MENU}
          onClose={selection.clear}
        />
      </Row>
    </>
  );
}

function Sheets() {
  const [values, setValues] = useState({ title: 'Compra de cemento', amount: '3420.00', note: '' });
  const set = (key: keyof typeof values) => (value: string) => new Promise<void>((resolve) => setTimeout(() => resolve(setValues((v) => ({ ...v, [key]: value }))), 300));
  return (
    <div className="gal-detail">
      <Detail
        badge={<KindBadge kind="expense" iconOnly size="mark" />}
        kind="Salida"
        code="n.º 1284"
        amount={<AmountText currency={DOP} minor={342_000} kind="expense" size="l" />}
        title={<EditableValue label="Concepto" value={values.title} onSave={set('title')} validate={(v) => (v === '' ? 'Escribe un concepto.' : null)} />}
        meta="martes 24 de noviembre de 2026"
        actions={[
          { id: 'e', label: 'Editar', icon: Pencil, onSelect: noop },
          { id: 's', label: 'Dividir', icon: Split, onSelect: noop },
        ]}
        more={MENU}
      >
        <DetailData
          rows={[
            { id: 'a', label: 'Cuenta', value: 'Banco Popular', href: '#/_ui' },
            { id: 'c', label: 'Categoría', value: 'Materiales', href: '#/_ui' },
            { id: 'p', label: 'Persona', value: 'Ferretería Central', href: '#/_ui' },
            { id: 'v', label: 'Presupuestado', value: <EditableValue label="Presupuestado" type="decimal" value={values.amount} display={<AmountText currency={DOP} minor={Math.round(Number(values.amount) * 100)} />} onSave={set('amount')} validate={(v) => (/^\d+(\.\d{1,2})?$/.test(v) ? null : 'Escribe un monto, por ejemplo 1500.')} /> },
            { id: 'n', label: 'Nota', value: <EditableValue label="Nota" type="multiline" value={values.note} placeholder="Añadir nota" onSave={set('note')} /> },
          ]}
        />
        <Related currency={DOP}
          wsId=""
          items={[
            { kind: 'invoice', id: 'f', label: 'Factura n.º 42', amountMinor: 1_850_000, date: '2026-11-30', state: 'Falta por pagar' },
            { kind: 'contact', id: 'p', label: 'Ferretería Central' },
          ]}
        />
        <Disclosure label="Más" aside="2 puestos">
          <p>Lo que casi nunca hace falta.</p>
        </Disclosure>
        <DetailHistory count={3}>
          <p>Anotado el 24 nov 2026, 9:12</p>
        </DetailHistory>
      </Detail>
    </div>
  );
}

/** Con cara: la de una persona o un negocio. */
function FaceSheet() {
  return (
    <div className="gal-detail">
      <Detail
        face={<PersonMark id="c" name="Doña Carmen" size="lg" />}
        kind="Te debe"
        title="Doña Carmen"
        amount={<AmountText currency={DOP} minor={287_000} neutral size="l" />}
        meta="Vence el 29 dic"
        actions={[{ id: 'c', label: 'Cobrar', icon: Check, onSelect: noop }, { id: 'f', label: 'Fiar', icon: Plus, onSelect: noop }, { id: 'm', label: 'Mandar cuenta', icon: Copy, onSelect: noop }]}
        more={MENU}
      >
        <MonthBars title="Lo que te ha comprado" currency={DOP} tint={2} months={MONTHS} />
      </Detail>
    </div>
  );
}
const PARTS = [
  { id: 'a', name: 'Supermercado', tint: 'var(--tint-1)', values: [410, 380, 420, 450, 390, 520] },
  { id: 'b', name: 'Vivienda', tint: 'var(--tint-2)', values: [350, 350, 350, 350, 350, 350] },
  { id: 'c', name: 'Regalos de Navidad para toda la familia (ejemplo)', tint: 'var(--tint-3)', values: [0, 20, 0, 0, 40, 260] },
  { id: 'd', name: 'Transporte', tint: 'var(--tint-4)', values: [120, 140, 90, 110, 130, 95] },
];
const PART_MONTHS = ['jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const LAST = PART_MONTHS.length - 1;

/** Las cuatro formas de ver de qué está hecha una cifra. */
function Inside() {
  const [on, setOn] = useState('dic');
  const layers = PARTS.map(({ id, tint }) => ({ id, tint }));
  const row = (i: number) => <ListItem title={PARTS[i]!.name} trailing={<AmountText currency={DOP} minor={PARTS[i]!.values[LAST]! * 1_000} neutral symbol={false} />} onOpen={noop} />;
  return (
    <>
      <Row label="Capas: en qué se fue y cómo cambió" column>
        <Strata label="Lo que salió, por mes" layers={layers} row={row} columns={PART_MONTHS.map((m, i) => ({ id: m, label: m, name: m, on: i === LAST, values: PARTS.map((p) => p.values[i]!) }))} />
      </Row>
      <Row label="Río: de dónde vino y a dónde fue" column>
        <River label="De dónde vino y a dónde fue" sourceLabel="Lo que entró" sources={[{ id: 'in', label: 'Entró', value: 1_225 }]} values={PARTS.map((p) => p.values[LAST]!)} layers={layers} row={row} />
      </Row>
      <Row label="Dos mitades: lo que entró, y en qué se fue más lo que quedó" column>
        <TwoSides
          label="Lo que entró y en qué se fue"
          sides={[
            [{ id: 'in', name: 'Ingresos', value: 1_225_000, tint: 'var(--c-in)', amount: <AmountText currency={DOP} minor={1_225_000} neutral symbol={false} size="table" /> }],
            [
              ...PARTS.slice(0, 2).map((p) => ({ id: p.id, name: p.name, value: p.values[LAST]! * 1_000, tint: p.tint, amount: <AmountText currency={DOP} minor={p.values[LAST]! * 1_000} neutral symbol={false} size="table" /> })),
              { id: 'net', name: 'Ganancia', value: 355_000, tint: '', strong: true, amount: <AmountText currency={DOP} minor={355_000} neutral symbol={false} size="table" /> },
            ],
          ]}
        />
      </Row>
      <Row label="Pasos: una sola cosa, mes a mes" column>
        <Steps label="Regalos, por mes" tint="var(--tint-3)" onColumn={setOn} columns={PART_MONTHS.map((m, i) => ({ id: m, label: m, name: m, value: PARTS[2]!.values[i]!, said: String(PARTS[2]!.values[i]!), full: PARTS[2]!.values[i]!.toLocaleString('en-US', { minimumFractionDigits: 2 }), on: m === on }))} />
      </Row>
      <Row label="Camino: cómo se fue juntando, contra el mes anterior" column>
        <Road label="Lo que salió, día a día" now={[20, 60, 60, 180, 240, 410, 420]} before={[10, 90, 140, 150, 200, 260, 300, 320, 410]} length={9} tick={(i) => (i % 2 === 0 ? String(i + 1) : null)} read={(i) => `Día ${i + 1}`} />
      </Row>
    </>
  );
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'].map((label, i) => ({ id: label, label, minor: [0, 90, 70, 40, 0, 210, 60, 180, 260, 110, 190, 150][i]! * 1_000 }));

/** De dónde a dónde, con una y con dos puntas, y los datos de dos en dos. */
function PathSheet() {
  const cash = { label: 'Desde', name: 'Caja', mark: <AccountMark type="cash" />, href: '#/_ui' };
  return (
    <div className="gal-detail gal-column">
      <Row label="De dónde a dónde: las dos puntas, o la única que se sabe" column>
        <MoneyPath ends={[cash, { label: 'Hacia', name: 'Distribuidora de Alimentos y Provisiones del Este (ejemplo)', mark: <PersonMark id="d" name="Distribuidora" />, href: '#/_ui' }]} />
        <MoneyPath ends={[{ label: 'Cuenta', name: 'Banco', mark: <AccountMark type="bank" /> }]} />
      </Row>
      <Row label="Datos en casillas: lo largo, la fila entera" column>
        <DetailData
          columns
          rows={[
            { id: 'ncf', label: 'NCF', value: 'B0100000231' },
            { id: 'p', label: 'Proyecto', value: 'Local nuevo', href: '#/_ui' },
            { id: 'f', label: 'Fecha de factura', value: '23 nov 2026' },
            { id: 'i', label: 'ITBIS', value: 'RD$514.83', href: '#/_ui' },
            { id: 'n', label: 'Notas', value: 'Llegó con dos fundas rotas; las cambian en la próxima entrega.', wide: true },
          ]}
        />
      </Row>
    </div>
  );
}

const TASK = ['archivo', 'columnas', 'revisar', 'listo'] as const;
function Tasks() {
  const task = useTask(TASK);
  return (
      <TaskFrame
        task={task}
        labels={{ archivo: 'Elige el archivo', columnas: 'Di qué es cada columna', revisar: 'Revisa', listo: 'Listo' }}
        primary={{ label: task.last ? 'Traer 48 movimientos' : 'Continuar', onSelect: task.next }}
        aside={<Total currency={DOP} label="En el archivo" minor={18_420_050} />}
      >
        <p>Estado de ejemplo, noviembre 2026. 48 líneas.</p>
      </TaskFrame>
  );
}

const WIDE = [
  { id: 'a', name: 'Julio, el del taller', when: 'Venció hace 4 días', more: 'Se lo recordaste ayer', minor: 340_000, late: true },
  { id: 'b', name: 'Distribuidora de Alimentos y Provisiones del Este (ejemplo)', when: 'Vence el 30 dic', more: 'Última vez, 18 dic', minor: 98_765_432_100, late: false },
  { id: 'c', name: 'Doña Carmen', when: 'Vence mañana', more: '', minor: 287_000, late: false },
];

function Lists() {
  const [open, setOpen] = useState<string | null>('t2');
  const [voided, setVoided] = useState(true);
  const [more, setMore] = useState(false);
  return (
    <>
      <ListGroup label="Hoy" total={<AmountText currency={DOP} minor={320000} />}>
        {ROWS.map((r) => (
          <MovementRow currency={DOP}
            key={r.id}
            title={r.title}
            meta={[r.category, r.account]}
            kind={r.kind}
            minor={r.minor}
            voided={r.voided === true && voided}
            selected={open === r.id}
            onOpen={() => setOpen(r.id)}
            actions={[{ id: 'a', label: r.voided === true && voided ? 'Recuperar' : 'Anular', icon: Ban, tone: 'danger', onSelect: () => setVoided(!voided) }]}
          />
        ))}
      </ListGroup>
      <Row label="La fila que no corta: el concepto entero pasa por debajo de la cifra" column>
        <List label="Sin cortar">
          <MovementRow currency={DOP} flow symbol={false} title="Compra de harina, azúcar y levadura para la semana de Navidad en la distribuidora de la avenida (ejemplo)" meta={['Materiales', 'Banco']} kind="expense" minor={98_765_432_100} onOpen={noop} actions={MENU} />
          <MovementRow currency={DOP} flow symbol={false} title="Ventas de la tarde" meta={['Ventas', 'Caja']} kind="income" minor={520_000} onOpen={noop} actions={MENU} />
        </List>
      </Row>
      <Row label="Fila ancha: en el teléfono, dos líneas; con sitio, en columnas" column>
        <List label="Quién debe">
          {WIDE.map((w) => (
            <WideRow
              key={w.id}
              lead={<PersonMark id={w.id} name={w.name} />}
              title={w.name}
              cells={[{ id: 'when', value: w.when, ...(w.late ? { tone: 'warn' as const } : {}) }, { id: 'more', value: w.more, wide: true }]}
              minor={w.minor}
              currency={DOP}
              trailingMeta="Te debe"
              action={<Button size="sm">Cobrar</Button>}
              selected={open === w.id}
              onOpen={() => setOpen(w.id)}
            />
          ))}
        </List>
      </Row>
      <Row label="Lista de ajustes" column>
        <List label="Ajustes">
          <ListItem icon={Tag} title="Campos y listas" meta="8 activos" chevron onOpen={noop} />
          <ListItem icon={History} title="Respaldo" trailing="Hace 3 días" chevron onOpen={noop} />
          <ListItem icon={Lock} title="Bloqueo" control={<Switch label={<span className="visually-hidden">Bloqueo</span>} defaultChecked />} />
          <ListItem wrap title="Distribuidora de Alimentos y Provisiones del Este (ejemplo)" meta="Vence el 30 de diciembre · le debes RD$1,200.00" trailing={<AmountText currency={DOP} minor={435000} neutral />} trailingMeta="Te debe" control={<Button size="sm">Cobrar</Button>} />
          <ListItem icon={Layers} title="Lotes antiguos" muted control={<Menu label="Más acciones de Lotes antiguos" items={MENU} />} />
          <ListItem stacked wrap title="Compra de pan para reventa — Panadería El Sol (ejemplo)" meta="5.8 veces lo habitual en Otros gastos" trailing={<AmountText currency={DOP} minor={187000} neutral />} control={<Button size="sm" variant="secondary">Está bien</Button>} />
          <ListItem stacked wrap title="Panadería El Sol (ejemplo)" meta="Venció hace 4 días" trailing={<AmountText currency={DOP} minor={435000} neutral />} control={<Button size="sm" variant="secondary">Cobrar</Button>} />
          <ListItem icon={Tag} wrap title="Compra de harina (ejemplo)" meta="Se editó el n.º 12" extra="Motivo: el recibo decía otra cosa" trailingMeta="5:32 p. m." onOpen={noop} />
          <ListItem icon={Layers} title="Se crearon 6 fijos" meta="Luz, Agua y 4 más" trailingMeta="10:00 a. m." expanded={more} onOpen={() => setMore(!more)} />
          {more ? <ListItem title="Luz" meta="Se creó el fijo" /> : null}
        </List>
      </Row>
      <Row label="Lista muy larga: solo se pinta lo que se ve" column>
        <Disclosure label="2,000 líneas del banco">
          <LongList label="Líneas del banco" items={THOUSANDS} keyOf={(i) => String(i)}>
            {(i, place) => <ListItem title={`Pago con tarjeta ${i + 1}`} meta={`${(i % 28) + 1} nov`} trailing={<AmountText currency={DOP} minor={(i + 1) * 1_500} kind="income" />} onOpen={noop} {...(place === undefined ? {} : { place })} />}
          </LongList>
        </Disclosure>
      </Row>
    </>
  );
}

const face = (name: string) => <PersonMark id={name} name={name} />;
const OWED: readonly SumPart[] = [
  { id: 'overdue', label: 'Vencido', minor: 340_000, tone: 'late', pieces: [{ id: 'j', minor: 340_000, mark: face('Julio') }] },
  { id: 'soon', label: 'Esta semana', minor: 437_000, tone: 'now', pieces: [{ id: 'c', minor: 287_000, mark: face('Carmen') }, { id: 'r', minor: 150_000, mark: face('Rafelito') }] },
  { id: 'later', label: 'Después', minor: 158_000, tone: 'next', pieces: [{ id: 'y', minor: 158_000, mark: face('Yuleisy') }] },
];
const OWE: readonly SumPart[] = [
  { id: 'later', label: 'Después', minor: 3_850_000, tone: 'next', pieces: [{ id: 'd', minor: 3_850_000, mark: face('Distribuidora') }] },
  { id: 'undated', label: 'Sin fecha', minor: 29_200_000, tone: 'open', pieces: [{ id: 'n', minor: 29_200_000, mark: <TintMark tint={7} icon={House} soft /> }] },
];
function Sums() {
  const [on, setOn] = useState<string | null>('owed:overdue');
  const press = (side: string) => (part: string) => setOn((v) => (v === `${side}:${part}` ? null : `${side}:${part}`));
  const pressed = (side: string) => (on?.startsWith(`${side}:`) === true ? on.slice(side.length + 1) : null);
  return (
    <SumBands>
      <SumBand label="Te deben" way="in" minor={935_000} currency={DOP} parts={OWED} note={<a href="#/_ui">RD$3,400.00 de Julio</a>} pressed={pressed('owed')} onPress={press('owed')} />
      <SumBand label="Debes" way="out" minor={33_050_000} currency={DOP} parts={OWE} pressed={pressed('owe')} onPress={press('owe')} />
    </SumBands>
  );
}

const WAITING = [
  { id: '1', day: '16 dic', late: true, title: 'Boutique Brisa Marina', meta: 'Factura n.º 4', amount: <AmountText minor={4_849_800} currency={DOP} neutral />, href: '#/_ui', onOpen: noop },
  { id: '2', day: '4 ene', title: 'Clínica Vida Plena', meta: 'Factura n.º 6', amount: <AmountText minor={4_200_000} currency={DOP} neutral />, href: '#/_ui', onOpen: noop },
];
/** Lo que sale y lo que entra en la quincena, de la muestra. */
const DAYS: readonly StripDay[] = AHEAD.slice(0, 21).map((p, i): StripDay => {
  const of = ({ 0: [['Luz'], 0.12, 'late'], 3: [['Alquiler', 'Agua'], 0.6, 'now'], 6: [['Sueldo'], 0, 'next'], 9: [['Colegio', 'Internet', 'Teléfono'], 1, 'next'] } as const)[i];
  const marks = of?.[0].map((label) => <CategoryMark key={label} category={{ label }} />) ?? [];
  return { date: p.date, label: `${p.date}: ${of?.[0].join(', ') ?? ''}`, marks, weight: of?.[1] ?? 0, tone: of?.[2] ?? 'next', payday: i === 6 };
});

function Week() {
  const [day, setDay] = useState<string | null>(null);
  return <DayStrip label="Días con algo" days={DAYS} today={DAYS[1]!.date} first={DAYS[0]!.date} selected={day} onSelect={setDay} />;
}

const YEAR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'].map((short, i) => {
  const state = i < 9 ? ('closed' as const) : i === 9 ? ('open' as const) : i === 10 ? ('due' as const) : ('running' as const);
  return { id: short, short, label: short, state, level: [0.6, 0.55, 0.72, 0.8, 1, 0.9, 0.88, 0.7, 0.64, 0.58, 0.34, 0.75][i]!, ...(state === 'closed' ? { seal: 'seal' as const } : {}), href: '#/_ui' };
});

/** El monto cambia mientras se arrastra; la raya es donde se está hoy. */
function Try() {
  const [n, setN] = useState(4);
  return <Slider label="Cuánto apartar al mes" max={10} value={n} onChange={setN} notch={3} says={`RD$${n},000.00 al mes`} />;
}
/** «1 nov», «19 al 20 nov». */
const stretchName = ([a, b]: RhythmRange) => (a === b ? `${a + 1} nov` : `${a + 1} al ${b + 1} nov`);
function Days() {
  const [range, setRange] = useState<RhythmRange | null>([17, 20]);
  const [none, setNone] = useState<RhythmRange | null>(null);
  const [side, setSide] = useState<RhythmRange | null>(null);
  const [only, setOnly] = useState<'in' | 'out'>('out');
  return (
    <>
      <Row label="Dos cifras del mismo tamaño: el de la más larga" column>
        <SumBands even>
          <SumBand label="Entró" way="in" minor={98_765_432_100} currency={DOP} parts={[]} pressed={only === 'in' ? 'all' : null} onPress={() => setOnly('in')} />
          <SumBand label="Salió" way="out" minor={450_000} currency={DOP} parts={[]} pressed={only === 'out' ? 'all' : null} onPress={() => setOnly('out')} />
        </SumBands>
      </Row>
      <Row label="El dibujo de los días, con un tramo elegido" column>
        <RhythmBars label="Cada día, con un tramo" columns={RHYTHM} selected={range} onSelect={setRange} name={stretchName} />
      </Row>
      <Row label="Sin tramo: se toca un día o se arrastra" column>
        <RhythmBars label="Cada día, sin tramo" columns={RHYTHM} selected={none} onSelect={setNone} name={stretchName} />
      </Row>
      <Row label="De un solo lado, el de la cifra tocada arriba: el otro se apaga" column>
        <RhythmBars label="Cada día, de un solo lado" columns={RHYTHM} only={only} selected={side} onSelect={setSide} name={stretchName} />
      </Row>
    </>
  );
}

function Amounts() {
  const [n, setN] = useState(34653000);
  return (
    <>
      <HeroAmount currency={DOP} label="Saldo total" minor={n} meta="en 3 cuentas" action={<InfoTip>Suma de las cuentas activas.</InfoTip>}>
        <Sparkline values={SPARK} width={280} height={56} label="Saldo de los últimos días" onForest />
      </HeroAmount>
      <Sums />
      <Days />
      <SumBands drawing={<Sparkline values={SPARK} width={600} height={56} label="Lo que se espera" />}>
        <SumBand label="Por cobrar" way="in" minor={9_049_800} currency={DOP} parts={[{ id: 'late', label: 'Vencidas', minor: 4_849_800, tone: 'late', pieces: [] }, { id: 'plan', label: 'Cuotas siguientes', minor: 4_200_000, tone: 'plan', pieces: [] }]} />
        <SumBand label="Cobradas en un año" minor={12_686_000} currency={DOP} parts={[]} note="Suelen tardar 24 días" />
      </SumBands>
      <Agenda label="Lo que viene" items={WAITING} />
      <Week />
      <YearStrip year={2026} months={YEAR} note="Cerrado hasta el 30 sept" />
      <CountHead n={3} label="por contestar" name="Preguntas sin contestar" />
      <CountHead n={12} label="por revisar" name="Señales por revisar">
        <Row>
          <Chip selected onClick={noop}>Todas</Chip>
          <Chip value="2" onClick={noop}>Dos iguales</Chip>
        </Row>
      </CountHead>
      <Try />
      <InOut currency={DOP} inMinor={100247000} outMinor={83961000} inMeta="1.7 % más que noviembre" outMeta="27 % menos que noviembre" onOpenIn={noop} onOpenOut={noop} />
      <InOut currency={DOP} inLabel="Te deben" outLabel="Debes" inMinor={1829000} outMinor={640000} inMeta="RD$4,350.00 vencido" pressed="in" onOpenIn={noop} onOpenOut={noop} />
      <Row>
        <Button size="sm" onClick={() => setN((v) => (v === 34653000 ? 1289047525 : v === 1289047525 ? 90000 : 34653000))}>
          Cambiar la cifra
        </Button>
        <AmountText currency={DOP} minor={-435000} size="l" />
        <AmountText currency={DOP} minor={185000} kind="expense" />
        <AmountText currency={DOP} minor={520000} kind="income" />
        <AmountText currency={DOP} minor={300000} kind="transfer" />
        <AmountText currency={DOP} minor={935000} kind="expense" voided />
        <AmountText currency={DOP} minor={-435000} notation="parens" size="table" />
      </Row>
      <Card>
        <Total currency={DOP} label="Subtotal" minor={1240000} variant="single" />
        <Total currency={DOP} label="Total general" minor={31240000} />
      </Card>
    </>
  );
}

function Marks() {
  const [k, setK] = useState(0);
  return (
    <>
      <Row>
        <Stamp key={k} play size="4rem" />
        <StampSlot key={`slot-${k}`} state="play" size="4rem" />
        <DoneMark key={`done-${k}`} play size="4rem" />
        <Stamp variant="anulado" />
        <span style={{ font: 'var(--type-headline-lg)' }}>
          <Wordmark key={k} stamp />
        </span>
        {['Colmado', 'Mis finanzas', 'Iglesia'].map((name, i) => (
          <SpaceMark key={name} id={name} name={name} color={`tint-${i * 2 + 1}`} />
        ))}
        <span className="gal-rule">
          <DoubleRule animate animateKey={k} />
        </span>
        <Button size="sm" onClick={() => setK(k + 1)}>
          Repetir
        </Button>
      </Row>
      <Row>
        {CATEGORIES.map((c) => (
          <span key={c.label} className="gal-cat">
            <CategoryMark category={c} size="lg" />
            <CategoryMark category={c} solid />
            <CategoryMark category={c} size="sm" />
            <span className="t-meta">{c.label}</span>
          </span>
        ))}
      </Row>
      <Row>
        {(['income', 'expense', 'transfer', 'opening'] as TxKind[]).map((kind) => (
          <KindBadge key={kind} kind={kind} size="mark" iconOnly />
        ))}
        <KindBadge kind="income" />
        <KindBadge kind="expense" size="lg" />
      </Row>
      <Row>
        <AccountChip currency={DOP} variant="card" name="Caja" accountType="cash" balanceMinor={1240000} extra={<Sparkline values={SPARK} label="Saldo de Caja" />} aria-pressed />
        <AccountChip currency={DOP} variant="card" name="Banco Popular" accountType="bank" balanceMinor={3100000000} />
        <AccountChip currency={DOP} name="Caja" accountType="cash" balanceMinor={1240000} />
      </Row>
    </>
  );
}

function Filters() {
  const [filters, setFilters] = useState(['Categoría', 'Cuenta']);
  const [range, setRange] = useState<DateRange>({ preset: 'this_month' });
  return (
    <>
      <PeriodPicker value={range} onChange={setRange} today={TODAY} />
      <FilterChips
        onAdd={() => setFilters(['Categoría', 'Cuenta'])}
        onClear={() => setFilters([])}
        filters={filters.map((f) => ({ id: f, label: f, value: f === 'Cuenta' ? 'Caja' : 'Materiales', onOpen: noop, onRemove: () => setFilters(filters.filter((x) => x !== f)) }))}
      />
    </>
  );
}

function Overlays() {
  const toast = useToast();
  const [sheet, setSheet] = useState<null | 'plain' | 'dirty'>(null);
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <Row>
        <Button onClick={() => setSheet('plain')}>Hoja</Button>
        <Button onClick={() => setSheet('dirty')}>Hoja con cambios</Button>
        <Button variant="danger" onClick={() => setDialog(true)}>
          Diálogo
        </Button>
        <Menu label="Más acciones de Compra de cemento" items={MENU} />
        <InfoTip>Las transferencias no cuentan como entrada ni salida.</InfoTip>
      </Row>
      <Row>
        <Button size="sm" onClick={() => toast.show({ message: 'Anotado en Caja', action: { onAction: noop } })}>
          Aviso con deshacer
        </Button>
        <Button size="sm" onClick={() => toast.show({ message: 'Sin espacio para la copia', tone: 'warn' })}>
          Aviso de cuidado
        </Button>
      </Row>
      <Sheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        title="Compra de cemento"
        dirty={sheet === 'dirty'}
        footer={
          <>
            <Button variant="danger">Anular</Button>
            <Button variant="filled">Editar</Button>
          </>
        }
      >
        <div className="gal-column">
          <AmountText currency={DOP} minor={185000} kind="expense" size="l" />
          <List>
            <ListItem title="Materiales" meta="Categoría" />
            <ListItem title="Distribuidora Norte (ejemplo)" meta="Contacto" />
          </List>
        </div>
      </Sheet>
      <Dialog open={dialog} onClose={() => setDialog(false)} variant="destructive" title="¿Anular este movimiento?" description="Deja de contar en el saldo, pero sigue en el libro." confirmLabel="Anular" onConfirm={() => setDialog(false)} />
    </>
  );
}

const STARTS: StartTile[] = [
  { id: 'casa', label: 'Alquiler', icon: House, tint: 7, href: '#/galeria', onOpen: noop },
  { id: 'agua', label: 'Agua', icon: Droplets, tint: 3, href: '#/galeria', onOpen: noop },
  { id: 'tel', label: 'Teléfono', icon: Smartphone, tint: 2, href: '#/galeria', onOpen: noop },
  { id: 'letra', label: 'Con una letra', children: 'C', tint: 5, href: '#/galeria', onOpen: noop },
];

function States() {
  return (
    <>
      <Banner>Hay una versión nueva.</Banner>
      <Banner tone="warn" title="Último respaldo hace 41 días" action={<Button size="sm">Respaldar</Button>} />
      <Banner tone="error" title="No se pudo leer el archivo">
        La hoja «Ventas» no tiene fecha.
      </Banner>
      <EmptyState kind="start" ask="¿Qué pagas todos los meses?" items={STARTS} lead={<StartLead label="Alquiler" icon={House} tint={7} href="#/galeria" onOpen={noop}><Skeleton delay={0} rows={2} /></StartLead>} />
      <EmptyState kind="start" more ask="¿Qué más pagas?" items={STARTS} />
      <EmptyState message="Nada coincide con estos filtros." action={<Button variant="ghost">Quitar filtros</Button>} />
      <EmptyState kind="clear" message="Todo al día" />
      <Pieces label="Lo poco que hay">
        <Piece tint={7} mark={<TintMark tint={7} icon={House} />} name="Alquiler" href="#/galeria" onOpen={noop} amount={<AmountText minor={1850000} currency={DEFAULT_CURRENCY} size="m" neutral />} of="Cada día 5" facts={[{ id: 'from', label: 'Sale de', value: 'Efectivo' }]} actions={<Button size="sm" variant="secondary">Pagar</Button>} />
        <Piece tint={1} mark={<TintMark tint={1} icon={House} />} name="Efectivo" href="#/galeria" onOpen={noop} amount={<Hole symbol="RD$" label="Poner cuánto hay en Efectivo" onOpen={noop} />} />
      </Pieces>
      <Skeleton delay={0} />
      <Row>
        <LoadingIndicator label="Cargando" />
        <LoadingIndicator label="Cargando" contained />
      </Row>
      <Progress label="Importando" value={0.42} detail="143 de 340" />
      <Progress label="Listo" value={1} />
      <Meter label="Comida" value={0.45} pending={0.2} />
      <Meter label="Luz" value={0.7} pending={0.4} tone="warn" />
      <Meter label="Salidas" value={1.2} tone="over" />
      <Meter label="Límite para fiarle" value={0.72} detail="RD$1,440.00 de RD$2,000.00" />
    </>
  );
}

const LONG = 'Botellones de agua, hielo y vasos para la actividad de fin de año';

/** Lo que alguien propone y todavía no está en el libro. */
function Drafts() {
  const [state, setState] = useState<PencilState>('draft');
  const water = <CategoryMark category={{ label: 'Agua' }} />;
  const cash = (minor: number, size: 'm' | 'l' = 'l') => <AmountText currency={DOP} minor={minor} kind="expense" size={size} />;
  const doIt = <Button variant="filled" size="lg" onClick={() => setState('ink')}>Anotar RD$1,250.00</Button>;
  const leave = <Button variant="ghost" size="lg" onClick={() => setState('undone')}>Descartar</Button>;
  return (
    <>
      <PencilCard
        label="Botellones de agua"
        state={state}
        play={state === 'ink'}
        {...(state === 'draft' ? { action: doIt, quiet: leave } : { quiet: <Button variant="ghost" onClick={() => setState(state === 'ink' ? 'undone' : 'draft')}>{state === 'ink' ? 'Deshacer' : 'Otra vez'}</Button> })}
      >
        <PencilEntry mark={water} title="Botellones de agua" meta="Agua · Caja · Hoy" figure={cash(125_000)} struck={state === 'undone'} open={state === 'draft' ? <PencilOpen href="#/_ui" label="Cambiar Botellones de agua" onOpen={noop} /> : undefined} />
      </PencilCard>
      <PencilCard label={LONG} notices={['Caja quedará en −RD$4,320.00']} action={<Button variant="filled" size="lg">Corregir a RD$987,654,321.00</Button>} quiet={<Button variant="ghost" size="lg">Descartar</Button>}>
        <PencilEntry
          mark={water} title={LONG} meta="Banco · 12 dic" figure={cash(98_765_432_100)} figureWas={<AmountText currency={DOP} minor={98_765_400_000} kind="expense" size="m" voided />}
          changes={[{ key: 'cat', label: 'Categoría', old: 'Suministros', now: 'Agua' }, { key: 'nota', label: 'Nota', old: 'Pagado a medias', now: null }]} quote="El recibo dice otra cosa"
        />
      </PencilCard>
      <PencilCard label="Electricidad" action={<Button variant="danger" size="lg">Anular RD$4,300.00</Button>} quiet={<Button variant="ghost" size="lg">Descartar</Button>}>
        <PencilEntry mark={water} title="Electricidad" struck meta="Banco · 3 dic" figure={<AmountText currency={DOP} minor={430_000} kind="expense" size="l" voided />} />
      </PencilCard>
      <PencilCard label="2 cambios" action={<Button variant="filled" size="lg">Anotar los 2</Button>} quiet={<Button variant="ghost" size="lg">Descartar</Button>}>
        <PencilRows title="2 cambios" open={<PencilOpen href="#/_ui" label="Cambiar los 2" onOpen={noop} />}>
          <PencilRow mark={water} title="Hielo" meta="Caja" amount={cash(45_000, 'm')} />
          <PencilRow mark={water} title="Pasaje" meta="Caja" amount={cash(30_000, 'm')} />
        </PencilRows>
      </PencilCard>
    </>
  );
}

function Keypad() {
  const [kind, setKind] = useState<TxKind>('expense');
  const tint = { background: `color-mix(in oklab, var(--c-${kind === 'expense' ? 'out' : 'in'}-container) 55%, var(--c-surface-container-low))` };
  return (
    <>
      <div className="gal-keypad" style={tint}>
        <ButtonGroup
          fullWidth
          label="Tipo"
          value={kind}
          onChange={setKind}
          options={[{ value: 'income', label: 'Entrada', tone: KIND_TONE.income }, { value: 'expense', label: 'Salida', tone: KIND_TONE.expense }]}
        />
        <AmountKeypad currency={DOP} kind={kind} onSubmit={noop} onAnother={noop} />
      </div>
      <div className="gal-keypad" style={tint}>
        <h3 className="t-title-sm">Solo suma una fila más (sin lima)</h3>
        <AmountKeypad currency={DOP} kind={kind} onSubmit={noop} adding submitLabel="Añadir" />
      </div>
    </>
  );
}

function LedgerTable() {
  const [selected, setSelected] = useState<string | null>('t2');
  const [sort, setSort] = useState<TableSort | null>(null);
  const columns: TableColumn<(typeof ROWS)[number]>[] = [
    { key: 'date', header: 'Fecha', sortBy: (r) => r.date, render: (r) => `${r.date.slice(8)} nov`, footer: 'Total' },
    { key: 'title', header: 'Concepto', grow: true, sortBy: (r) => r.title, render: (r) => r.title },
    { key: 'in', header: 'Entra', align: 'end', numeric: true, sortBy: (r) => (r.kind === 'income' ? r.minor : null), render: (r) => (r.kind === 'income' ? <AmountText currency={DOP} minor={r.minor} size="table" notation="columns" kind="income" symbol={false} /> : null), footer: <AmountText currency={DOP} minor={5340050} size="table" symbol={false} /> },
    { key: 'out', header: 'Sale', align: 'end', numeric: true, sortBy: (r) => (r.kind === 'expense' ? r.minor : null), render: (r) => (r.kind === 'expense' ? <AmountText currency={DOP} minor={r.minor} size="table" notation="columns" kind="expense" symbol={false} voided={r.voided === true} /> : null), footer: <AmountText currency={DOP} minor={185000} size="table" symbol={false} /> },
  ];
  return (
    <Table
      caption="Movimientos de noviembre"
      rows={sortRows(ROWS, columns, sort)}
      sort={sort}
      onSort={setSort}
      columns={columns}
      rowKey={(r) => r.id}
      selectedKey={selected}
      onRowClick={(r) => setSelected(r.id)}
      isVoided={(r) => r.voided === true}
      footer
    />
  );
}

const SECTIONS: ReadonlyArray<readonly [title: string, render: () => ReactNode]> = [
  ['Cifras', () => <Amounts />],
  ['Botones', () => <Buttons />],
  ['Elegir', () => <Choices />],
  ['Listas', () => <Lists />],
  ['Marcar', () => <Marking />],
  ['A lápiz', () => <Drafts />],
  ['Ficha', () => <><Sheets /><FaceSheet /><PathSheet /></>],
  ['Tarea con pasos', () => <Tasks />],
  ['Teclado de montos', () => <Keypad />],
  ['Campos', () => <Fields />],
  ['Buscar o crear', () => <Finders />],
  ['Encima de la pantalla', () => <Overlays />],
  ['Avisos, vacío y espera', () => <States />],
  ['Sello, tipo y cuenta', () => <Marks />],
  ['Filtros', () => <Filters />],
  ['Tabla', () => <LedgerTable />],
  ['Una cifra por dentro', () => <Inside />],
  ['Gráficas', () => (
    <>
      <Card>
        <Ladder currency={DOP} title="Flujo de noviembre" days={FLOWS} openingMinor={2500000} />
      </Card>
      <Card>
        <Bars currency={DOP} title="Salidas por categoría" data={BARS} />
      </Card>
      <Card>
        <Line currency={DOP} title="Saldo por mes" points={LINE} step />
      </Card>
      <Card style={{ display: 'grid', blockSize: '14rem' }}>
        <MonthBars glance currency={DOP} title="Luz, las últimas veces" months={LINE.map((p) => ({ id: p.label, label: p.label, tick: p.label, minor: p.minor }))} tone="out" />
      </Card>
      <Card style={{ display: 'grid', blockSize: '14rem' }}>
        <Trend currency={DOP} title="Lo que falta por pagar" points={LINE.map((p, i) => ({ label: p.label, minor: p.minor, at: i / LINE.length }))} step start={LINE[0]!.label} end="hoy" />
      </Card>
      <Card>
        <Projection currency={DOP} title="Saldo hasta el 24 dic" points={AHEAD} before={AHEAD.map((p) => ({ ...p, balanceMinor: p.balanceMinor + 400_000 }))} lowest={LOWEST} floorMinor={300_000} />
      </Card>
      <HeroAmount currency={DOP} label="Lo más bajo" minor={LOWEST.balanceMinor}>
        <Projection
          currency={DOP} title="Saldo hasta el 24 dic, en la losa" tone="forest" points={AHEAD} lowest={LOWEST}
          marks={[{ date: AHEAD[6]!.date, weight: 2, mark: <CategoryMark category={{ label: 'Sueldo' }} /> }, { date: AHEAD[14]!.date, weight: 1, mark: <CategoryMark category={{ label: 'Alquiler' }} /> }]}
        />
      </HeroAmount>
    </>
  )],
  ['Color', () => <Colors />],
  ['Tipografía', () => <Typography />],
  ['Forma', () => <Shapes />],
];

type View = 'both' | 'light' | 'dark';

export function Component() {
  const t = useT('ui.gallery');
  const [view, setView] = useState<View>(() => (window.matchMedia('(width >= 1024px)').matches ? 'both' : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  // `?ver=Campos` enseña solo esa sección: para mirarla, o capturarla, sin las demás.
  const only = useSearchParams()[0].get('ver');
  const themes = view === 'both' ? (['light', 'dark'] as const) : ([view] as const);
  return (
    <ToastProvider>
      <main className="gal">
        <PageHeader
          title={t('title')}
          lead={<IconButton label={t('back')} icon={ArrowLeft} onClick={() => window.history.back()} />}
          actions={<ButtonGroup label={t('theme')} value={view} onChange={setView} options={[{ value: 'light', label: t('theme.light') }, { value: 'dark', label: t('theme.dark') }, { value: 'both', label: t('theme.both') }]} />}
        />
        {SECTIONS.filter(([title]) => only === null || only === title).map(([title, render]) => (
          <section key={title} className="gal-section" aria-label={title}>
            <h2>{title}</h2>
            <div className="gal-panes">
              {themes.map((theme) => (
                <div key={theme} data-theme={theme} className="gal-pane">
                  {render()}
                </div>
              ))}
            </div>
          </section>
        ))}
      </main>
    </ToastProvider>
  );
}
