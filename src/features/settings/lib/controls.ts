// Los controles sueltos de Ajustes: `[valor, guardar]`. Los pintan su pantalla y el buscador, que es el mismo control.
import type { SettingControl } from '../../../app/registry/types';
import { useInstallSetting } from '../../../app/settings/space';
import type { DevicePrefs } from '../../../app/state/prefs';
import { useUiStore, type ThemeChoice } from '../../../app/state/uiStore';
import { setLocale } from '../../../i18n/format';

type KeysOf<V> = { [K in keyof DevicePrefs]: DevicePrefs[K] extends V ? K : never }[keyof DevicePrefs];

/** Encender o apagar algo de este aparato. */
export const deviceSwitch = (key: KeysOf<boolean>): SettingControl => ({
  kind: 'switch',
  use: () => [useUiStore((s) => s.prefs[key]), (on) => useUiStore.getState().setPref(key, on)],
});

/** Elegir una entre pocas, de este aparato. El nombre de cada opción es `settings.<ajuste>.<valor>`. */
export const deviceChoice = <K extends KeysOf<string>>(key: K, values: readonly (DevicePrefs[K] & string)[]): SettingControl => ({
  kind: 'choice',
  options: values.map((value) => ({ value, labelKey: `settings.${key}.${value}` })),
  use: () => [useUiStore((s) => s.prefs[key]), (value) => useUiStore.getState().setPref(key, value as DevicePrefs[K])],
});

export const useThemeChoice = () => [useUiStore((s) => s.theme), (v: string) => useUiStore.getState().setTheme(v as ThemeChoice)] as const;
export const useSingleKeys = () => [useUiStore((s) => s.singleKeyShortcuts), useUiStore((s) => s.setSingleKeyShortcuts)] as const;

export const useSystemKeypad = () => useInstallSetting('capture.systemKeyboard');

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
