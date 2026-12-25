// Sistema de diseño de Cuadra: Material 3 Expressive con voz propia (docs/DESIGN.md). Única entrada para features y shell.
// Importar este módulo carga los estilos (tokens, base y componentes).
import './styles.css';

// Utilidades
export { cx, cssColor, tintOf, supports, closeTopLayer, enterFocus, ctrlEnterSaves, enterSaves, focusFirstInvalid, prefersReducedMotion, useLongPress, useScrollingDown } from './lib';
export { canVibrate, haptic, setHapticEngine } from './haptics';
export type { HapticKind } from './haptics';
export { holdStill, isSkippedTransition, morphFrom, morphTo, setNavDirection, startMorph, withTransition } from './motion';

// Botones y acciones
export { Button, IconButton } from './primitives/Button';
export type { ButtonProps, ButtonVariant, ButtonSize, IconButtonProps } from './primitives/Button';
export { SplitButton } from './primitives/SplitButton';
export type { SplitButtonProps } from './primitives/SplitButton';
export { Fab, Toolbar } from './primitives/Fab';
export type { FabProps, FabHandle, FabMenuItem, ToolbarProps } from './primitives/Fab';

// Estructura
export { PageActionsSlot, PageHeader, Stack, Card, Banner, Skeleton } from './primitives/Layout';
export type { PageHeaderProps, StackProps, CardProps, BannerProps, SkeletonProps } from './primitives/Layout';
export { useInBarMenu } from './primitives/barItems';
export { LinkTile, LinkTiles } from './primitives/LinkTiles';
export type { LinkTileProps } from './primitives/LinkTiles';
export { PageCreateButton } from './primitives/PageCreate';
export type { PageCreate } from './primitives/PageCreate';
export { List, ListItem, ListGroup, ListRow, LedgerList, LedgerDay } from './primitives/List';
export type { ListProps, ListItemProps, ListGroupProps, RowAction } from './primitives/List';
export { LongList } from './primitives/LongList';
export type { LongListHandle, LongListProps } from './primitives/LongList';
export { RowMark } from './primitives/RowMark';
export type { RowMarkProps, RowMarkState } from './primitives/RowMark';
export { Table, sortRows } from './primitives/Table';
export type { TableProps, TableColumn, TableSort } from './primitives/Table';

// Elegir y escribir
export { Chip, ToggleGrid, ButtonGroup, Segmented, Switch, Checkbox, Radio } from './primitives/Choice';
export type { ChipProps, ToggleGridProps, ButtonGroupProps, GroupOption, GroupOption as SegmentedOption, SwitchProps, CheckboxProps, RadioProps } from './primitives/Choice';
export { Field, FieldAction, FieldGroup, FieldNote, Input, Textarea, useFieldControl } from './primitives/Form';
export { Select } from './primitives/Select';
export { DateField, DateRulesProvider, DayShelf } from './primitives/DateField';
export { cleanList, TextList } from './primitives/TextList';
export { EditableRows } from './primitives/EditableRows';
export { SortGrip, useSortable } from './primitives/Sortable';
export { mergeOrder } from './primitives/order';
export { Combobox } from './primitives/Combobox';
export { EditableValue } from './primitives/EditableValue';
export type { EditableValueProps } from './primitives/EditableValue';
export { normalizeForSearch } from './primitives/text';
export type { ComboboxProps, ComboOption } from './primitives/Combobox';
export type { FieldProps, FieldGroupProps, InputProps, TextareaProps } from './primitives/Form';
export type { SelectProps } from './primitives/Select';
export type { SelectOption } from './primitives/options';
export type { DateFieldProps, DateRules, DayShelfProps } from './primitives/DateField';
export type { TextListProps } from './primitives/TextList';
export type { EditableRowsProps } from './primitives/EditableRows';
export type { SortItem } from './primitives/Sortable';
export { Shelf } from './primitives/Shelf';
export type { ShelfItem, ShelfProps } from './primitives/Shelf';
export { ChoiceTiles } from './primitives/ChoiceTiles';
export { EmptyState, StartLead, tap } from './primitives/Empty';
export type { EmptyStateProps, StartTile } from './primitives/Empty';
export { LeafRows } from './primitives/Leaf';
export type { LeafRow } from './primitives/Leaf';
export { FEW, Hole, Piece, Pieces } from './primitives/Piece';
export type { PieceProps } from './primitives/Piece';
export { TintMark, tintVars } from './primitives/Tint';
export type { Tint, TintMarkProps } from './primitives/Tint';
export type { ChoiceTilesProps, TileOption } from './primitives/ChoiceTiles';

// Encima de la pantalla
export { Sheet, SheetSave, Dialog, InfoTip, Menu } from './primitives/Overlay';
export type { SheetProps, DialogProps, InfoTipProps, MenuProps, MenuItem } from './primitives/Overlay';
export { announce, ToastRegion, ToastProvider, useToast } from './primitives/Toast';
export type { ToastItem, ToastRegionProps } from './primitives/Toast';
export { LoadingIndicator, Progress } from './primitives/Progress';
export { Disclosure } from './primitives/Disclosure';
export type { DisclosureProps } from './primitives/Disclosure';
export { Meter } from './primitives/Meter';
export { Slider, type SliderProps } from './primitives/Slider';
export type { MeterProps } from './primitives/Meter';
export type { LoadingIndicatorProps, ProgressProps } from './primitives/Progress';

// Dominio
export { AmountText, DEFAULT_CURRENCY } from './domain/AmountText';
export type { AmountTextProps, AmountSize } from './domain/AmountText';
export { maskedAmount, useAmountsHidden, useAmountString } from './domain/hidden';
export { CountHead, type CountHeadProps } from './domain/CountHead';
export { HeroAmount, InOut } from './domain/HeroAmount';
export type { HeroAmountProps, InOutProps } from './domain/HeroAmount';
export { Agenda } from './domain/Agenda';
export type { AgendaItem } from './domain/Agenda';
export { DayStrip } from './domain/DayStrip';
export { YearStrip } from './domain/YearStrip';
export type { YearStripProps, YearMonth, YearState } from './domain/YearStrip';
export type { DayStripProps, StripDay } from './domain/DayStrip';
export { RhythmBars } from './domain/RhythmBars';
export type { RhythmBarsProps, RhythmColumn, RhythmRange } from './domain/RhythmBars';
export { PencilCard, PencilEntry, PencilOpen, PencilRow, PencilRows } from './domain/Pencil';
export type { PencilCardProps, PencilChange, PencilEntryProps, PencilOpenProps, PencilRowProps, PencilState } from './domain/Pencil';
export { SumBand, SumBands } from './domain/SumBand';
export type { SumBandProps, SumPart, SumPiece, SumTone } from './domain/SumBand';
export { WideRow } from './domain/WideRow';
export type { RowCell, WideRowProps } from './domain/WideRow';
export { MovementRow } from './domain/MovementRow';
export type { MovementRowProps } from './domain/MovementRow';
export { SelectionBar } from './domain/SelectionBar';
export type { SelectionAction, SelectionBarProps } from './domain/SelectionBar';
export { Detail, DetailData, DetailHistory, DetailSection } from './domain/Detail';
export { MoneyPath } from './domain/MoneyPath';
export type { PathEnd } from './domain/MoneyPath';
export type { DetailAction, DetailProps, DetailRow } from './domain/Detail';
export { MoneyNotes } from './domain/MoneyNotes';
export type { MoneyNotesProps } from './domain/MoneyNotes';
export { MonthStepper } from './domain/MonthStepper';
export type { MonthStepperProps } from './domain/MonthStepper';
export { BootScreen } from './domain/BootScreen';
export { Wordmark } from './domain/Wordmark';
export { SpaceMark } from './domain/SpaceMark';
export type { SpaceMarkProps } from './domain/SpaceMark';
export { PersonMark, personTint } from './domain/PersonMark';
export { CategoryMark } from './domain/CategoryMark';
export type { CategoryMarkProps } from './domain/CategoryMark';
export { categoryLook } from './domain/categoryLook';
export type { CategoryLike, CategoryLook } from './domain/categoryLook';
export { personInitials } from './domain/personInitials';
export { spaceInitial, spaceTint } from './domain/spaceTint';
export { AmountKeypad } from './domain/AmountKeypad';
export type { AmountKeypadProps, AmountKeypadHandle } from './domain/AmountKeypad';
export { Stamp, StampSlot, DoneMark, DoubleRule, Total, KindBadge, AccountChip, AccountMark, KIND_ICON, KIND_TONE, ACCOUNT_ICON } from './domain/Marks';
export type { StampProps, StampSlotProps, DoubleRuleProps, TotalProps, KindBadgeProps, AccountChipProps } from './domain/Marks';
export { FieldInput, FilterChips, PeriodPicker, FIELD_TYPE_ICON } from './domain/Filters';
export type { FieldInputProps, FilterChipsProps, ActiveFilter, PeriodPickerProps } from './domain/Filters';
export {
  amountParts,
  appendKey,
  evaluateExpression,
  formatExpression,
  sanitizePastedAmount,
  localeSeparators,
  MINUS,
} from './domain/amountLogic';
export type { AmountParts, AmountPartsOptions, AmountNotation, KeypadKey, EvalResult } from './domain/amountLogic';
export { numberToSpanishWords, spokenMoney } from './domain/spoken';

// Gráficas
export { Bars, Ladder, Line, Sparkline, MonthBars } from './charts/Charts';
export { Trend } from './charts/Glance';
export type { TrendPoint, TrendProps } from './charts/Glance';
export { Projection } from './charts/Projection';
export { River, Road, Steps, Strata } from './charts/Strata';
export { TwoSides, type SidePart, type TwoSidesProps } from './charts/TwoSides';
export type { Layer, RiverProps, RiverSource, RoadProps, StepColumn, StepsProps, StrataColumn, StrataProps } from './charts/Strata';
export type { ProjectionMark, ProjectionPoint, ProjectionProps } from './charts/Projection';
export type { BarsProps, BarDatum, LadderProps, LineProps, LinePoint, SparklineProps } from './charts/Charts';
export { ladderSeries, niceCeil } from './charts/chartMath';
export type { DayFlow, LadderDay } from './charts/chartMath';
