// Ajustes compartido por las features: el marco, las filas y el índice con su buscador. Mismas reglas que el registro.
export { SettingsHome, SettingsPage } from './SettingsPage';
export { useSettingsGroup } from './SettingsList';
export type { SettingsPageProps } from './SettingsPage';
export { ChoiceRow, ControlRow, SettingGroup, SettingRow, SwitchRow } from './rows';
export { sectionPath, settingsHome, useInstallSetting, useSettingsSpace, useSpaceSetting, useSpaceSettingParts } from './space';
export { ShortcutList } from './ShortcutList';
export { AutoText, useAutoText } from './AutoText';
export type { AutoTextProps } from './AutoText';
export { FoldRow } from './FoldRow';
export type { FoldRowProps } from './FoldRow';
export { PurgeDialog } from './PurgeDialog';
export { CardMini } from './HomePreview';
export { mergeOrder, SortGrip, useSortable } from '../../ui';
export type { SortItem } from '../../ui';
export { BarItem, TabsMini } from './NavMini';
