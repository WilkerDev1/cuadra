// Feature `people`: Personas, Deudas y Facturas. Lo que te deben, lo que debes y el papel que se entrega.
import { FileText, HandCoins, Handshake, UsersRound, Wallet } from 'lucide-react';
import type { FeatureModule } from '../../app/registry/types';
import { useDocumentsValue } from './settings';

const sheet = { scope: 'workspace', presentation: 'sheet' } as const;
const task = { scope: 'workspace', presentation: 'task' } as const;

export const feature: FeatureModule = {
  id: 'people',
  routes: [
    { path: 'personas', scope: 'workspace', titleKey: 'contacts.title', lazy: () => import('./routes/People') },
    { path: 'personas/nueva', ...sheet, sheetHeight: 'tall', titleKey: 'contacts.new', lazy: () => import('./routes/ContactNew') },
    { path: 'personas/fiar', ...sheet, sheetHeight: 'full', titleKey: 'contacts.charge.title', lazy: () => import('./routes/Charge') },
    { path: 'personas/cobrar', ...sheet, sheetHeight: 'full', titleKey: 'contacts.collect.title', lazy: () => import('./routes/Collect') },
    { path: 'personas/:contactId', ...sheet, sheetHeight: 'full', behind: 'personas', titleKey: 'contacts.one', lazy: () => import('./routes/Contact') },
    { path: 'personas/:contactId/estado', ...sheet, sheetHeight: 'full', titleKey: 'contacts.share', lazy: () => import('./routes/Statement') },
    { path: 'deudas', scope: 'workspace', titleKey: 'debts.title', lazy: () => import('./routes/Debts') },
    { path: 'deudas/nueva', ...sheet, sheetHeight: 'full', titleKey: 'debts.new.title', lazy: () => import('./routes/DebtNew') },
    { path: 'deudas/:debtId', ...sheet, sheetHeight: 'full', behind: 'deudas', titleKey: 'debts.one', lazy: () => import('./routes/Debt') },
    { path: 'deudas/:debtId/plazos', ...sheet, sheetHeight: 'full', titleKey: 'debts.plan', lazy: () => import('./routes/Plan') },
    { path: 'facturas', scope: 'workspace', titleKey: 'invoices.title', lazy: () => import('./routes/Invoices') },
    { path: 'facturas/nueva', ...task, titleKey: 'invoices.new', lazy: () => import('./routes/InvoiceEdit') },
    { path: 'facturas/:invoiceId', ...sheet, sheetHeight: 'full', behind: 'facturas', titleKey: 'invoices.one', lazy: () => import('./routes/Invoice') },
    { path: 'facturas/:invoiceId/papel', scope: 'workspace', fab: false, titleKey: 'invoices.one', lazy: () => import('./routes/InvoicePaper') },
    { path: 'facturas/:invoiceId/editar', ...task, titleKey: 'invoices.kind.invoice', lazy: () => import('./routes/InvoiceEdit') },
    { path: 'facturas/:invoiceId/anular', ...sheet, sheetHeight: 'half', titleKey: 'invoices.void', lazy: () => import('./routes/InvoiceVoid') },
    { path: 'ajustes/documentos', scope: 'workspace', titleKey: 'invoices.settings.title', lazy: () => import('./routes/Documents') },
  ],
  nav: [
    { id: 'people', destination: 'people', to: 'personas', labelKey: 'contacts.title', icon: UsersRound, order: 10, goKey: 'd' },
    { id: 'debts', destination: 'people', to: 'deudas', labelKey: 'debts.title', icon: Handshake, order: 20 },
    { id: 'invoices', destination: 'people', to: 'facturas', labelKey: 'invoices.title', icon: FileText, order: 30, goKey: 'f', flag: 'invoices' },
  ],
  quickActions: [
    { id: 'charge', labelKey: 'contacts.charge', icon: HandCoins, to: 'personas/fiar', order: 6, shortcut: 'f', tone: 'neutral' },
    { id: 'collect', labelKey: 'contacts.collect', icon: Wallet, to: 'personas/cobrar', order: 7, shortcut: 'c', tone: 'neutral' },
    { id: 'invoice', labelKey: 'invoices.new', icon: FileText, to: 'facturas/nueva', order: 8, tone: 'neutral', flag: 'invoices' },
  ],
  homeCards: [{ id: 'people', titleKey: 'contacts.title', order: 45, size: 'half', defaultVisible: true, lazy: () => import('./components/HomeCard') }],
  settingsSections: [{ id: 'documents', scope: 'workspace', labelKey: 'invoices.settings.title', wordsKey: 'invoices.settings.words', icon: FileText, to: 'ajustes/documentos', order: 80, flag: 'invoices', useValue: useDocumentsValue }],
};
