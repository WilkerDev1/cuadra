// Los controles sueltos de Ajustes: `[valor, guardar]`. Los pintan su pantalla y el buscador, que es el mismo control.
import type { ComponentType } from 'react';
import { allFeatures } from '../../../app/registry/hooks';
import { usedModules } from '../../../app/registry/modules';
import type { SettingControl } from '../../../app/registry/types';
import { useInstallSetting, useSpaceSetting } from '../../../app/settings/space';
import type { Id, WorkspaceSettingsMap } from '../../../core';
import type { DevicePrefs } from '../../../app/state/prefs';
import { currentBreakpoint } from '../../../app/state/breakpoint';
import { useUiStore, type ThemeChoice } from '../../../app/state/uiStore';
import { setLocale } from '../../../i18n/format';

type KeysOf<V> = { [K in keyof DevicePrefs]: DevicePrefs[K] extends V ? K : never }[keyof DevicePrefs];

/** Encender o apagar algo de este aparato. */
export const deviceSwitch = (key: KeysOf<boolean>): SettingControl => ({
  kind: 'switch',
  use: () => [useUiStore((s) => s.prefs[key]), (on) => useUiStore.getState().setPref(key, on)],
});

/** Elegir una entre pocas, de este aparato. El nombre de cada opción es `settings.<ajuste>.<valor>`. */
export const deviceChoice = <K extends KeysOf<string>>(key: K, values: readonly (DevicePrefs[K] & string)[], pictures?: Partial<Record<DevicePrefs[K] & string, ComponentType>>): SettingControl => ({
  kind: 'choice',
  options: values.map((value) => ({ value, labelKey: `settings.${key}.${value}`, ...(pictures?.[value] === undefined ? {} : { picture: pictures[value] }) })),
  use: () => [useUiStore((s) => s.prefs[key]), (value) => useUiStore.getState().setPref(key, value as DevicePrefs[K])],
});

export const useThemeChoice = () => [useUiStore((s) => s.theme), (v: string) => useUiStore.getState().setTheme(v as ThemeChoice)] as const;
export const useSingleKeys = () => [useUiStore((s) => s.singleKeyShortcuts), useUiStore((s) => s.setSingleKeyShortcuts)] as const;

export const useSystemKeypad = () => useInstallSetting('capture.systemKeyboard');
export function useCaptureKind(wsId: Id | undefined): readonly [string | undefined, (value: string) => void] {
  const [value, save] = useSpaceSetting(wsId, 'capture.kind');
  return [value, (v) => void save(v as WorkspaceSettingsMap['capture.kind'])];
}

export function usePeriodUnit(wsId: Id | undefined): readonly [string | undefined, (value: string) => void] {
  const [value, save] = useSpaceSetting(wsId, 'period.unit');
  return [value, (v) => void save(v as WorkspaceSettingsMap['period.unit'])];
}
export function useWeekStart(wsId: Id | undefined): readonly [string | undefined, (value: string) => void] {
  const [value, save] = useSpaceSetting(wsId, 'period.weekStart');
  return [value === undefined ? undefined : String(value), (v) => void save(v === '7' ? 7 : 1)];
}

/** `1,234.50` o `1.234,50`. Por debajo es la región que ya guardaba la app: solo cambia los separadores. */
export function useAmountStyle(): readonly [string | undefined, (value: string) => void] {
  const [locale, set] = useInstallSetting('locale');
  return [
    locale === undefined ? undefined : amountStyleOf(locale),
    (value) => {
      const next = value === 'dot' ? 'es-CO' : 'es-DO';
      setLocale(next);
      set(next);
    },
  ];
}
export const amountStyleOf = (locale: string): 'comma' | 'dot' => (new Intl.NumberFormat(locale, { minimumFractionDigits: 1 }).format(1.5).includes(',') ? 'dot' : 'comma');

/** ¿Hay un teclado de verdad, o al menos un ratón? En un teléfono los atajos no sirven de nada. */
export const hasKeyboard = (): boolean => typeof matchMedia !== 'function' || matchMedia('(any-pointer: fine)').matches;

/** ¿Se toca la pantalla? El teclado de montos propio solo sale entonces. */
export const hasTouch = (): boolean => typeof matchMedia !== 'function' || matchMedia('(any-pointer: coarse)').matches || matchMedia('(width < 600px)').matches;

/** La barra de abajo solo existe con la ventana de un teléfono: en las demás no se ofrece cambiarla. */
export const hasPhoneBar = (): boolean => currentBreakpoint() === 'compact';

/** ¿Trae esta versión algún módulo que poner o quitar? */
export const hasModules = (): boolean => usedModules(allFeatures()).length > 0;
