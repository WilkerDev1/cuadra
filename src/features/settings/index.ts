// Ajustes: el mapa entero menos lo que ponen `backup` (respaldo, plantillas), `import` y `auth`. Liviano: descriptores,
// los valores de la lista y los controles sueltos, que también usa el buscador.
import { Blocks, Bookmark, CalendarRange, Gavel, House, Info, Keyboard, Monitor, Moon, Palette, PanelBottom, Settings, SquarePen, IdCard, Sun, Tags, Type } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
import { canVibrate } from '../../ui';
import { BarCenter, BarPill } from '../../app/settings/PhoneBarPicture';
import { deviceChoice, deviceSwitch, hasKeyboard, hasModules, hasPhoneBar, hasTouch, useAmountStyle, useCaptureKind, usePeriodUnit, useSingleKeys, useSystemKeypad, useThemeChoice, useWeekStart } from './lib/controls';
import { useBarValue, useCaptureValue, useCurrencyValue, useFieldsValue, useFormatsValue, useHomeValue, useModulesValue, usePeriodsValue, useRulesValue, useThemeValue, useVersionValue } from './lib/values';

export const feature: FeatureModule = {
  id: 'settings',
  routes: [
    { path: 'ajustes', scope: 'workspace', titleKey: 'settings.title', lazy: () => import('./routes/Index') },
    { path: 'ajustes', scope: 'root', titleKey: 'settings.title', lazy: () => import('./routes/RootIndex') },
    { path: 'ajustes/espacio', scope: 'workspace', titleKey: 'settings.sec.space', lazy: () => import('./routes/Workspace') },
    { path: 'ajustes/modulos', scope: 'workspace', titleKey: 'common.settings.modules', lazy: () => import('./routes/Modules') },
    { path: 'ajustes/inicio', scope: 'workspace', titleKey: 'settings.sec.home', lazy: () => import('./routes/HomeCards') },
    { path: 'ajustes/barra', scope: 'workspace', titleKey: 'settings.sec.bar', lazy: () => import('./routes/Bar') },
    { path: 'ajustes/anotar', scope: 'workspace', titleKey: 'settings.sec.capture', lazy: () => import('./routes/Capture') },
    { path: 'ajustes/periodos', scope: 'workspace', titleKey: 'settings.sec.periods', lazy: () => import('./routes/Periods') },
    { path: 'ajustes/reglas', scope: 'workspace', titleKey: 'settings.sec.rules', lazy: () => import('./routes/Rules') },
    { path: 'ajustes/campos', scope: 'workspace', titleKey: 'settings.sec.fields', lazy: () => import('./routes/Fields') },
    { path: 'ajustes/campos/:fieldId', scope: 'workspace', titleKey: 'settings.sec.fields', lazy: () => import('./routes/FieldDetail') },
    { path: 'ajustes/vistas', scope: 'workspace', titleKey: 'settings.sec.views', lazy: () => import('./routes/Views') },
    { path: 'ajustes/apariencia', scope: 'root', titleKey: 'settings.sec.appearance', lazy: () => import('./routes/Appearance') },
    { path: 'ajustes/formatos', scope: 'root', titleKey: 'settings.sec.formats', lazy: () => import('./routes/Formats') },
    { path: 'ajustes/atajos', scope: 'root', titleKey: 'settings.sec.shortcuts', lazy: () => import('./routes/Shortcuts') },
    { path: 'ajustes/acerca', scope: 'root', titleKey: 'settings.sec.about', lazy: () => import('./routes/About') },
  ],
  nav: [{ id: 'settings', destination: 'settings', to: 'ajustes', labelKey: 'settings.title', icon: Settings, order: 10 }],
  settingsSections: [
    { id: 'space', scope: 'workspace', labelKey: 'settings.sec.space', wordsKey: 'settings.sec.space.words', icon: IdCard, to: 'ajustes/espacio', order: 10, useValue: useCurrencyValue },
    { id: 'modules', scope: 'workspace', labelKey: 'common.settings.modules', wordsKey: 'settings.sec.modules.words', icon: Blocks, to: 'ajustes/modulos', order: 20, useValue: useModulesValue, available: hasModules },
    { id: 'home', scope: 'workspace', labelKey: 'settings.sec.home', wordsKey: 'settings.sec.home.words', icon: House, to: 'ajustes/inicio', order: 30, useValue: useHomeValue },
    { id: 'bar', scope: 'workspace', labelKey: 'settings.sec.bar', wordsKey: 'settings.sec.bar.words', icon: PanelBottom, to: 'ajustes/barra', order: 40, useValue: useBarValue },
    { id: 'capture', scope: 'workspace', labelKey: 'settings.sec.capture', wordsKey: 'settings.sec.capture.words', icon: SquarePen, to: 'ajustes/anotar', order: 50, useValue: useCaptureValue },
    { id: 'fields', scope: 'workspace', labelKey: 'settings.sec.fields', wordsKey: 'settings.sec.fields.words', icon: Tags, to: 'ajustes/campos', order: 60, useValue: useFieldsValue },
    { id: 'periods', scope: 'workspace', labelKey: 'settings.sec.periods', wordsKey: 'settings.sec.periods.words', icon: CalendarRange, to: 'ajustes/periodos', order: 70, useValue: usePeriodsValue },
    { id: 'rules', scope: 'workspace', labelKey: 'settings.sec.rules', wordsKey: 'settings.sec.rules.words', icon: Gavel, to: 'ajustes/reglas', order: 85, useValue: useRulesValue },
    // Las vistas viven donde se usan: aquí se llega buscándolas.
    { id: 'views', scope: 'workspace', labelKey: 'settings.sec.views', wordsKey: 'settings.sec.views.words', icon: Bookmark, to: 'ajustes/vistas', order: 120, unlisted: true },

    { id: 'appearance', scope: 'root', labelKey: 'settings.sec.appearance', wordsKey: 'settings.sec.appearance.words', icon: Palette, to: 'ajustes/apariencia', order: 10, useValue: useThemeValue },
    { id: 'formats', scope: 'root', labelKey: 'settings.sec.formats', wordsKey: 'settings.sec.formats.words', icon: Type, to: 'ajustes/formatos', order: 40, useValue: useFormatsValue },
    { id: 'shortcuts', scope: 'root', labelKey: 'settings.sec.shortcuts', wordsKey: 'settings.sec.shortcuts.words', icon: Keyboard, to: 'ajustes/atajos', order: 50, available: hasKeyboard },
    { id: 'about', scope: 'root', labelKey: 'settings.sec.about', wordsKey: 'settings.sec.about.words', icon: Info, to: 'ajustes/acerca', order: 60, useValue: useVersionValue },
  ],
  settings: [
    { id: 'space.name', section: 'space', labelKey: 'settings.space.name', wordsKey: 'settings.space.name.words' },
    { id: 'space.owner', section: 'space', labelKey: 'settings.space.owner', wordsKey: 'settings.space.owner.words' },
    { id: 'space.color', section: 'space', labelKey: 'settings.space.color', wordsKey: 'settings.space.color.words' },
    { id: 'space.currency', section: 'space', labelKey: 'settings.space.currency', wordsKey: 'settings.space.currency.words' },
    { id: 'space.archive', section: 'space', labelKey: 'settings.space.archive', wordsKey: 'settings.space.archive.words' },

    {
      id: 'capture.kind', section: 'capture', labelKey: 'settings.capture.kind', wordsKey: 'settings.capture.kind.words',
      control: { kind: 'choice', use: useCaptureKind, options: [{ value: 'last', labelKey: 'settings.capture.kind.last' }, { value: 'expense', labelKey: 'ui.kind.expense' }, { value: 'income', labelKey: 'ui.kind.income' }] },
    },
    { id: 'capture.account', section: 'capture', labelKey: 'settings.capture.account', wordsKey: 'settings.capture.account.words' },
    { id: 'capture.fields', section: 'capture', labelKey: 'settings.capture.fields', wordsKey: 'settings.capture.fields.words' },
    { id: 'capture.keypad', section: 'capture', labelKey: 'settings.capture.keypad', wordsKey: 'settings.capture.keypad.words', control: { kind: 'switch', use: useSystemKeypad }, available: hasTouch },

    {
      id: 'periods.unit', section: 'periods', labelKey: 'settings.periods.unit', wordsKey: 'settings.periods.unit.words',
      control: { kind: 'choice', use: usePeriodUnit, options: (['month', 'half_month', 'week'] as const).map((value) => ({ value, labelKey: `settings.periods.unit.${value}` })) },
    },
    { id: 'periods.start', section: 'periods', labelKey: 'settings.periods.start', wordsKey: 'settings.periods.start.words' },
    { id: 'periods.week', section: 'periods', labelKey: 'settings.periods.week', wordsKey: 'settings.periods.week.words', control: { kind: 'choice', use: useWeekStart, options: [{ value: '1', labelKey: 'settings.periods.week.1' }, { value: '7', labelKey: 'settings.periods.week.7' }] } },
    { id: 'periods.fiscal', section: 'periods', labelKey: 'settings.periods.fiscal', wordsKey: 'settings.periods.fiscal.words', flag: 'books' },

    { id: 'rules.closing', section: 'rules', labelKey: 'closing.title', wordsKey: 'settings.rules.closing.words' },
    { id: 'rules.signals', section: 'rules', labelKey: 'settings.rules.signals.label', wordsKey: 'settings.rules.signals.words' },

    {
      id: 'appearance.theme', section: 'appearance', labelKey: 'settings.theme', wordsKey: 'settings.theme.words',
      control: {
        kind: 'choice', use: useThemeChoice,
        options: [
          { value: 'system', labelKey: 'common.theme.system', icon: Monitor },
          { value: 'light', labelKey: 'common.theme.light', icon: Sun },
          { value: 'dark', labelKey: 'common.theme.dark', icon: Moon },
        ],
      },
    },
    { id: 'appearance.accent', section: 'appearance', labelKey: 'settings.accent', wordsKey: 'settings.accent.words', control: deviceChoice('accent', ['cuadra', 'space']) },
    { id: 'appearance.phoneBar', section: 'appearance', labelKey: 'settings.phoneBar', wordsKey: 'settings.phoneBar.words', control: deviceChoice('phoneBar', ['center', 'pill'], { center: BarCenter, pill: BarPill }), available: hasPhoneBar },
    { id: 'appearance.text', section: 'appearance', labelKey: 'settings.textSize', wordsKey: 'settings.textSize.words', control: deviceChoice('textSize', ['normal', 'large', 'larger']) },
    { id: 'appearance.density', section: 'appearance', labelKey: 'settings.tableDensity', wordsKey: 'settings.tableDensity.words', control: deviceChoice('tableDensity', ['auto', 'compact', 'roomy']) },
    { id: 'appearance.motion', section: 'appearance', labelKey: 'settings.lessMotion', wordsKey: 'settings.lessMotion.words', control: deviceSwitch('lessMotion') },
    { id: 'appearance.haptics', section: 'appearance', labelKey: 'settings.haptics', wordsKey: 'settings.haptics.words', control: deviceSwitch('haptics'), available: canVibrate },

    { id: 'formats.amount', section: 'formats', labelKey: 'settings.amountStyle', wordsKey: 'settings.amountStyle.words', control: { kind: 'choice', use: useAmountStyle, options: [{ value: 'comma', labelKey: 'settings.amountStyle.comma' }, { value: 'dot', labelKey: 'settings.amountStyle.dot' }] } },
    { id: 'formats.date', section: 'formats', labelKey: 'settings.dateStyle', wordsKey: 'settings.dateStyle.search', control: deviceChoice('dateStyle', ['words', 'numbers', 'iso']) },

    { id: 'shortcuts.singleKey', section: 'shortcuts', labelKey: 'common.shortcuts.singleKey', hintKey: 'common.shortcuts.singleKeyHint', wordsKey: 'settings.singleKey.words', control: { kind: 'switch', use: useSingleKeys }, available: hasKeyboard },

    { id: 'about.licences', section: 'about', labelKey: 'settings.about.licences', wordsKey: 'settings.about.licences.words' },
    { id: 'about.report', section: 'about', labelKey: 'settings.about.report', wordsKey: 'settings.about.report.words' },
  ],
};
