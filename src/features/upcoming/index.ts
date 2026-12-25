// Feature `upcoming`: lo que viene. Agenda, fijos (y suscripciones, que también lo son), proyección, presupuesto y apartados.
import { CalendarClock, ChartPie, PiggyBank, Repeat, Repeat2, TrendingUp } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';

export const feature: FeatureModule = {
  id: 'upcoming',
  routes: [
    { path: 'por-venir', scope: 'workspace', titleKey: 'upcoming.agenda', lazy: () => import('./routes/Agenda') },
    { path: 'por-venir/fijos', scope: 'workspace', titleKey: 'upcoming.fixed', lazy: () => import('./routes/Fixed') },
    { path: 'por-venir/fijos/nuevo', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', titleKey: 'upcoming.newFixed', lazy: () => import('./routes/NewFixed') },
    { path: 'fijos/:scheduleId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', behind: 'por-venir/fijos', titleKey: 'upcoming.one', lazy: () => import('./routes/FixedDetail') },
    { path: 'fijos/:scheduleId/editar', scope: 'workspace', presentation: 'sheet', sheetHeight: 'full', behind: 'por-venir/fijos', titleKey: 'upcoming.editFixed', lazy: () => import('./routes/EditFixed') },
    { path: 'por-venir/proyeccion', scope: 'workspace', titleKey: 'upcoming.projection', lazy: () => import('./routes/Projection') },
    { path: 'por-venir/presupuesto', scope: 'workspace', titleKey: 'upcoming.budget', lazy: () => import('./routes/Budget') },
    { path: 'por-venir/apartados', scope: 'workspace', titleKey: 'upcoming.goals', lazy: () => import('./routes/Goals') },
    { path: 'por-venir/apartados/nuevo', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'upcoming.goal.newOne', lazy: () => import('./routes/NewGoal') },
    { path: 'apartados/:goalId', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', behind: 'por-venir/apartados', titleKey: 'upcoming.goal.one', lazy: () => import('./routes/GoalDetail') },
    { path: 'por-venir/repartir', scope: 'workspace', presentation: 'sheet', sheetHeight: 'tall', titleKey: 'upcoming.share', lazy: () => import('./routes/Share') },
    { path: 'por-venir/suscripciones', scope: 'workspace', titleKey: 'subscriptions.title', lazy: () => import('./routes/Subscriptions') },
  ],
  nav: [
    { id: 'agenda', destination: 'upcoming', to: 'por-venir', labelKey: 'upcoming.agenda', icon: CalendarClock, order: 10, goKey: 'v' },
    { id: 'fixed', destination: 'upcoming', to: 'por-venir/fijos', labelKey: 'upcoming.fixed', icon: Repeat, order: 20 },
    { id: 'projection', destination: 'upcoming', to: 'por-venir/proyeccion', labelKey: 'upcoming.projection', icon: TrendingUp, order: 30 },
    { id: 'budget', destination: 'upcoming', to: 'por-venir/presupuesto', labelKey: 'upcoming.budget', icon: ChartPie, order: 40, flag: 'budget' },
    { id: 'goals', destination: 'upcoming', to: 'por-venir/apartados', labelKey: 'upcoming.goals', icon: PiggyBank, order: 50, flag: 'goals' },
    { id: 'subscriptions', destination: 'upcoming', to: 'por-venir/suscripciones', labelKey: 'subscriptions.title', icon: Repeat2, order: 60, flag: 'subscriptions', within: 'fixed' },
  ],
  homeCards: [
    { id: 'upcoming', titleKey: 'upcoming.card', order: 30, size: 'full', defaultVisible: true, lazy: () => import('./cards/Upcoming') },
    { id: 'budget', titleKey: 'upcoming.budget', order: 40, size: 'half', defaultVisible: true, flag: 'budget', lazy: () => import('./cards/Budget') },
    { id: 'goals', titleKey: 'upcoming.goals', order: 45, size: 'half', defaultVisible: true, flag: 'goals', lazy: () => import('./cards/Goals') },
  ],
};
