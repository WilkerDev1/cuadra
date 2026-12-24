// Un dibujo por respuesta, los mismos en la pregunta y en el renglón que escribe en la libreta.
import {
  Armchair, Banknote, Blend, Calculator, Car, Coins, CreditCard, Droplets, GraduationCap, Hammer, HandCoins, HeartHandshake, KeyRound, Lightbulb, NotebookPen, Package, Percent, Pill, Plane,
  ReceiptText, Repeat2, ShoppingBasket, Shuffle, Smartphone, Store, Truck, User, Users, UtensilsCrossed, Wallet, Wifi, Wrench, type LucideIcon,
} from 'lucide-react';
import type { Tint } from '../../ui';
import type { BusinessSells, BusinessTask, FixedSuggestion, IncomeSource, Purpose, SpendingArea } from '../../core';

export const PURPOSE_ICON: Record<Purpose, LucideIcon> = { personal: Wallet, business: Store, both: Blend, accountant: Calculator };
export const INCOME_ICON: Record<IncomeSource, LucideIcon> = {
  salary: Banknote, freelance: Hammer, remittance: Plane, tips: Coins, pension: Armchair, business: Store, varies: Shuffle,
};
export const SPENDING_ICON: Record<SpendingArea, LucideIcon> = {
  housing: KeyRound, power_water: Droplets, internet_phone: Wifi, subscriptions: Repeat2, food: ShoppingBasket, vehicle: Car, school: GraduationCap, debt: CreditCard, san: HandCoins,
  family: HeartHandshake, health: Pill, going_out: UtensilsCrossed,
};
export const SELLS_ICON: Record<BusinessSells, LucideIcon> = { goods: Package, services: Wrench, both: Blend };
export const TASK_ICON: Record<BusinessTask, LucideIcon> = { credit: NotebookPen, invoices: ReceiptText, tax_id: Percent, suppliers: Truck, payroll: Banknote };
export const ALONE_ICON = User;
export const HELPERS_ICON = Users;
export const FIXED_ICON: Record<FixedSuggestion['key'], LucideIcon> = {
  salary: Banknote, pension: Armchair, housing: KeyRound, power: Lightbulb, water: Droplets, internet: Wifi, phone: Smartphone, school: GraduationCap, payroll: Banknote,
};
/** Los mismos colores que en Fijos. */
export const FIXED_TINT: Record<FixedSuggestion['key'], Tint> = { salary: 1, pension: 1, housing: 7, power: 6, water: 3, internet: 4, phone: 2, school: 5, payroll: 1 };
