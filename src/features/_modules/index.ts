// Muestra de módulos (solo en desarrollo): pone un sitio de mentira a cada módulo para poder mirar «Qué lleva», su
// buscador y el efecto de los perfiles antes de que existan sus pantallas. Se enciende desde la consola con
// `localStorage['cuadra.modules-sample'] = '1'` y recargando. Lo que ya tenga su feature de verdad no se repite aquí.
import { ChartPie, Coffee, HandCoins, LibraryBig, Percent, PiggyBank, ReceiptText, Repeat2 } from 'lucide-react';
import type { FeatureModule, HomeCardDef, NavEntry } from '../../app/registry/types';

const on = typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' && localStorage.getItem('cuadra.modules-sample') === '1';
const lazy = () => import('./routes/Sample');
const nav = (id: string, destination: NavEntry['destination'], labelKey: string, icon: NavEntry['icon'], flag: NonNullable<NavEntry['flag']>, order: number): NavEntry => ({ id: `_${id}`, destination, to: `_${id}`, labelKey, icon, order, flag });
const card = (id: string, titleKey: string, flag: NonNullable<HomeCardDef['flag']>, order: number): HomeCardDef => ({ id, titleKey, order, size: 'half', defaultVisible: true, flag, lazy: () => import('./routes/SampleCard') });

const entries: NavEntry[] = [
  nav('invoices', 'people', 'common.module.invoices', ReceiptText, 'invoices', 50),
  nav('taxes', 'control', 'common.module.taxes', Percent, 'taxes', 70),
  nav('books', 'control', 'common.module.books', LibraryBig, 'books', 80),
  nav('budget', 'analysis', 'common.module.budget', ChartPie, 'budget', 70),
  nav('goals', 'accounts', 'common.module.goals', PiggyBank, 'goals', 70),
  nav('subscriptions', 'upcoming', 'common.module.subscriptions', Repeat2, 'subscriptions', 70),
  nav('small', 'analysis', 'common.module.small_spend', Coffee, 'small_spend', 80),
  nav('san', 'people', 'common.module.san', HandCoins, 'san', 90),
];

export const feature: FeatureModule = !on
  ? { id: '_modules' }
  : {
      id: '_modules',
      nav: entries,
      routes: entries.map((e) => ({ path: e.to, scope: 'workspace', titleKey: e.labelKey, lazy })),
      quickActions: [{ id: '_invoice', labelKey: 'common.module.invoices', icon: ReceiptText, tone: 'neutral', to: '_invoices', order: 90, flag: 'invoices' }],
      homeCards: [card('_budget', 'common.module.budget', 'budget', 90), card('_goals', 'common.module.goals', 'goals', 91)],
      uses: [{ module: 'taxes', labelKey: 'common.module.taxes' }],
    };
